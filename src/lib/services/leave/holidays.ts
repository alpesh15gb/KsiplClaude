// State-wise holiday calendars (spec §6): templates, editing, publishing and
// optional-holiday picks. Publishing (or changing a published calendar) gives
// back leave days that now fall on a holiday and queues attendance recomputes.
import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { audit } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ACTIVE_STATUSES, NO_ACCESS, fail, ok, parse, type Result } from "@/lib/services/org-common";
import { STATE_BY_CODE, stateName } from "@/lib/constants/india";
import { enqueueRecompute } from "@/lib/attendance/recompute";
import { addDays, fmtDate, fmtDays, fromISO, isISODate, toISO, weekdayShort, type ISODate } from "./engine/dates";
import { isWeeklyOff } from "./engine/weekoff";
import { holidayTemplate, NATIONAL_FIXED, TEMPLATE_YEARS } from "./engine/holiday-templates";
import { pickPolicy } from "./engine/assignment";
import type { Category } from "./engine/types";
import {
  calendarsForBranch, canViewLeaveOf, dayCalendar, employeeFacts, employeesFacts, isHr, leaveSetting, loadAssignmentRules,
  num, policyFor, today, type Db,
} from "./common";
import { postLedger, rebuildFor } from "./balances";
import { applyLeaveDecision, chargesLedger } from "./effects";
import { applyLeave, cancelLeave, withdrawLeave } from "./requests";

const iso = z.string().refine(isISODate, "Use a date like 2027-01-26.");
const yearZ = z.coerce.number().int().min(2000, "Pick a year from 2000 on.").max(2100, "Pick a year before 2100.");
const holidayTypeZ = z.enum(["NATIONAL", "STATE", "FESTIVAL", "COMPANY", "OPTIONAL"]);
const substituteZ = z.enum(["NONE", "COMP_OFF", "NEXT_WORKING_DAY"]);
const TX = { timeout: 120_000, maxWait: 10_000 };
const BULK_RECOMPUTE_LIMIT = 3000;

function canReadAll(ctx: AppContext) {
  return can(ctx.roles, "leave.manage") || can(ctx.roles, "leave.all");
}

// ─── Refund / recompute when holidays change on a published calendar ───────

export type HolidayEffect = { refundedDays: number; refundedRequests: number; cancelledPicks: number; employees: number; recomputeQueued: number };

type CalLite = { id: string; year: number; stateCode: string; status: string };

/** Branches whose people follow this calendar (linked, or same state with no linked published calendar). */
async function followingBranchIds(tx: Db, tenantId: string, cal: CalLite): Promise<string[]> {
  const links = await tx.holidayCalendarBranch.findMany({ where: { tenantId, calendarId: cal.id }, select: { branchId: true } });
  const candidates = await tx.branch.findMany({
    where: { tenantId, OR: [{ id: { in: links.map((l) => l.branchId) } }, { stateCode: cal.stateCode }] },
    select: { id: true, stateCode: true },
  });
  const out: string[] = [];
  for (const b of candidates) {
    const ids = await calendarsForBranch(tenantId, b.id, b.stateCode, [cal.year], tx);
    if (ids.includes(cal.id)) out.push(b.id);
  }
  return out;
}

/** Give comp-off days back to the latest-expiring used credits (mirrors effects.ts). */
async function giveBackCompOff(tx: Db, tenantId: string, employeeId: string, days: number) {
  let give = days;
  const used = await tx.compOffCredit.findMany({ where: { tenantId, employeeId, usedDays: { gt: 0 } }, orderBy: { expiresOn: "desc" } });
  for (const c of used) {
    if (give <= 0) break;
    const back = Math.min(give, num(c.usedDays));
    const left = num(c.usedDays) - back;
    await tx.compOffCredit.update({ where: { id: c.id }, data: { usedDays: left, status: left === 0 ? "CREDITED" : "PARTLY_USED" } });
    give -= back;
  }
}

/**
 * Inside a transaction: for every employee who follows this (published) calendar, leave days on
 * `refundDates` in a type where off days don't count are given back (countedDays 0, isOff, REVERSAL
 * for approved charged days, balances rebuilt, attendance queued). Optional-holiday picks on a date
 * that became a full holiday are cancelled instead (the pick is no longer needed).
 * Returns the effect plus the follower ids so the caller can queue bulk recomputes after commit.
 */
async function applyHolidayDates(tx: Db, tenantId: string, cal: CalLite, refundDates: ISODate[], recomputeDates: ISODate[], byUserId: string) {
  const effect: HolidayEffect = { refundedDays: 0, refundedRequests: 0, cancelledPicks: 0, employees: 0, recomputeQueued: 0 };
  if (cal.status !== "PUBLISHED") return { effect, followerIds: [] as string[], dates: [] as ISODate[] };
  const branchIds = await followingBranchIds(tx, tenantId, cal);
  const followers = branchIds.length
    ? await tx.employee.findMany({ where: { tenantId, branchId: { in: branchIds }, status: { in: ACTIVE_STATUSES } }, select: { id: true } })
    : [];
  const followerIds = followers.map((f) => f.id);
  effect.employees = followerIds.length;
  const allDates = [...new Set([...refundDates, ...recomputeDates])].sort();
  if (!followerIds.length || !refundDates.length) return { effect, followerIds, dates: allDates };

  const hits = await tx.leaveRequestDay.findMany({
    where: {
      tenantId, employeeId: { in: followerIds }, date: { in: refundDates.map(fromISO) }, status: "ACTIVE", countedDays: { gt: 0 },
      request: { kind: "APPLY", status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] } },
    },
    include: { request: { select: { id: true, holidayId: true, leaveType: { select: { category: true } } } } },
  });
  if (!hits.length) return { effect, followerIds, dates: allDates };

  // Which hit days are in a type that counts off days (maternity runs in calendar weeks): those stay.
  const hitEmpIds = [...new Set(hits.map((h) => h.employeeId))];
  const [facts, rules] = await Promise.all([employeesFacts(tenantId, hitEmpIds, tx), loadAssignmentRules(tenantId, tx)]);
  const policyOf = new Map<string, string | null>();
  for (const id of hitEmpIds) {
    const f = facts.get(id);
    policyOf.set(id, f ? pickPolicy(rules, f, today())?.policyId ?? null : null);
  }
  const policyIds = [...new Set([...policyOf.values()].filter(Boolean) as string[])];
  const items = policyIds.length
    ? await tx.leavePolicyItem.findMany({ where: { tenantId, policyId: { in: policyIds } }, select: { policyId: true, leaveTypeId: true, countsOffDays: true } })
    : [];
  const countsOff = new Set(items.filter((i) => i.countsOffDays).map((i) => `${i.policyId}:${i.leaveTypeId}`));

  const touchedRequests = new Set<string>();
  const rebuild = new Map<string, { leaveTypeId: string; leaveYear: number }[]>();
  const refundedEmployees = new Set<string>();
  for (const d of hits) {
    const pol = policyOf.get(d.employeeId);
    if (pol && countsOff.has(`${pol}:${d.leaveTypeId}`)) continue;
    const cat = d.request.leaveType.category as Category;
    const counted = num(d.countedDays);
    if (cat === "OPTIONAL_HOLIDAY") {
      await tx.leaveRequestDay.update({ where: { id: d.id }, data: { status: "CANCELLED" } });
      await tx.leaveRequest.update({ where: { id: d.request.id }, data: { status: "CANCELLED", decidedAt: new Date(), decisionComment: "This day became a holiday for everyone, so the optional holiday pick was cancelled." } });
      if (d.request.holidayId) await tx.optionalHolidayChoice.updateMany({ where: { tenantId, employeeId: d.employeeId, holidayId: d.request.holidayId }, data: { status: "CANCELLED" } });
      effect.cancelledPicks++;
    } else {
      await tx.leaveRequestDay.update({ where: { id: d.id }, data: { countedDays: 0, isOff: true } });
      if (d.approved && chargesLedger(cat)) {
        await postLedger(tx, {
          tenantId, employeeId: d.employeeId, leaveTypeId: d.leaveTypeId, leaveYear: d.leaveYear, entryType: "REVERSAL", days: counted,
          effectiveDate: toISO(d.date), sourceType: "HOLIDAY_REFUND", sourceId: d.request.id,
          reason: `${fmtDate(toISO(d.date))} is now a holiday, so this day is given back`, dedupeKey: `HOLREF:${d.id}`, createdById: byUserId,
        });
      }
      if (d.approved && cat === "COMP_OFF") await giveBackCompOff(tx, tenantId, d.employeeId, counted);
      effect.refundedDays += counted;
    }
    touchedRequests.add(d.request.id);
    refundedEmployees.add(d.employeeId);
    const list = rebuild.get(d.employeeId) ?? [];
    list.push({ leaveTypeId: d.leaveTypeId, leaveYear: d.leaveYear });
    rebuild.set(d.employeeId, list);
  }
  for (const reqId of touchedRequests) {
    const s = await tx.leaveRequestDay.aggregate({ where: { tenantId, leaveRequestId: reqId, status: "ACTIVE" }, _sum: { countedDays: true } });
    await tx.leaveRequest.update({ where: { id: reqId }, data: { days: num(s._sum.countedDays) } });
  }
  for (const [empId, pairs] of rebuild) await rebuildFor(tx, tenantId, empId, pairs);
  for (const empId of refundedEmployees) effect.recomputeQueued += await enqueueRecompute(tenantId, empId, allDates, "HOLIDAY", tx);
  effect.refundedRequests = touchedRequests.size;
  effect.refundedDays = Math.round(effect.refundedDays * 10) / 10;
  return { effect, followerIds: followerIds.filter((id) => !refundedEmployees.has(id)), dates: allDates };
}

/**
 * After commit: queue attendance recomputes for everyone else who follows the calendar, for dates
 * up to today (future days have no attendance yet; the engine reads holidays when it builds them).
 * Skipped above 3000 people, where only the refunded employees (queued in the transaction) are done.
 */
async function queueFollowers(tenantId: string, followerIds: string[], dates: ISODate[]): Promise<number> {
  const t0 = today();
  const past = dates.filter((d) => d <= t0);
  if (!past.length || !followerIds.length || followerIds.length > BULK_RECOMPUTE_LIMIT) return 0;
  let n = 0;
  for (let i = 0; i < followerIds.length; i += 20) {
    const chunk = followerIds.slice(i, i + 20);
    const counts = await Promise.all(chunk.map((id) => enqueueRecompute(tenantId, id, past, "HOLIDAY")));
    n += counts.reduce((a, b) => a + b, 0);
  }
  return n;
}

function effectWords(e: HolidayEffect): string {
  const parts: string[] = [];
  if (e.refundedDays > 0) parts.push(`${fmtDays(e.refundedDays)} of leave given back`);
  if (e.cancelledPicks > 0) parts.push(`${e.cancelledPicks} optional holiday ${e.cancelledPicks === 1 ? "pick" : "picks"} cancelled`);
  return parts.length ? ` ${parts.join(", ")}.` : "";
}

async function loadCalendar(tenantId: string, id: string, db: Db = prisma) {
  return db.holidayCalendar.findFirst({ where: { tenantId, id } });
}

// ─── Read ───────────────────────────────────────────────────────────────────

export type CalendarListItem = {
  id: string; name: string; year: number; stateCode: string; stateName: string; status: string; publishedAt: string | null;
  holidayCount: number; optionalCount: number; toConfirmCount: number; optionalQuota: number;
  branches: { id: string; name: string }[];
};

export type CalendarGaps = {
  branchesWithoutCalendar: { id: string; name: string; stateCode: string; stateName: string; employees: number }[];
  branchesOnDraftOnly: { id: string; name: string; stateCode: string }[];
  statesWithoutCalendar: { stateCode: string; stateName: string; branches: number; employees: number }[];
};

export async function listCalendars(ctx: AppContext, input: { year?: number } = {}): Promise<Result<{ year: number; calendars: CalendarListItem[]; gaps: CalendarGaps }>> {
  if (!canReadAll(ctx)) return fail(403, "Only HR can see every holiday calendar. Your own holidays are under My holidays.");
  const p = parse(z.object({ year: yearZ.optional() }), input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const year = p.data.year ?? Number(today().slice(0, 4));
  const [cals, branches, heads] = await Promise.all([
    prisma.holidayCalendar.findMany({
      where: { tenantId: T, year }, orderBy: [{ stateCode: "asc" }, { name: "asc" }],
      include: { branches: { select: { branchId: true } }, holidays: { select: { type: true, dateToConfirm: true } } },
    }),
    prisma.branch.findMany({ where: { tenantId: T, isActive: true }, select: { id: true, name: true, stateCode: true }, orderBy: { name: "asc" } }),
    prisma.employee.groupBy({ by: ["branchId"], where: { tenantId: T, status: { in: ACTIVE_STATUSES } }, _count: { _all: true } }),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const headcount = new Map(heads.map((h) => [h.branchId ?? "", h._count._all]));
  const calendars: CalendarListItem[] = cals.map((c) => ({
    id: c.id, name: c.name, year: c.year, stateCode: c.stateCode, stateName: stateName(c.stateCode), status: c.status,
    publishedAt: c.publishedAt?.toISOString() ?? null,
    holidayCount: c.holidays.filter((h) => h.type !== "OPTIONAL").length,
    optionalCount: c.holidays.filter((h) => h.type === "OPTIONAL").length,
    toConfirmCount: c.holidays.filter((h) => h.dateToConfirm).length,
    optionalQuota: c.optionalQuota,
    branches: c.branches.map((b) => ({ id: b.branchId, name: branchName.get(b.branchId) ?? "Inactive branch" })),
  }));
  // Coverage: linked calendar first, else any calendar of the branch's state.
  const linkedBy = new Map<string, { status: string }[]>();
  for (const c of cals) for (const b of c.branches) linkedBy.set(b.branchId, [...(linkedBy.get(b.branchId) ?? []), { status: c.status }]);
  const byState = new Map<string, { status: string }[]>();
  for (const c of cals) byState.set(c.stateCode, [...(byState.get(c.stateCode) ?? []), { status: c.status }]);
  const gaps: CalendarGaps = { branchesWithoutCalendar: [], branchesOnDraftOnly: [], statesWithoutCalendar: [] };
  const missingStates = new Map<string, { branches: number; employees: number }>();
  for (const b of branches) {
    const covering = linkedBy.get(b.id) ?? byState.get(b.stateCode) ?? [];
    if (!covering.length) {
      gaps.branchesWithoutCalendar.push({ id: b.id, name: b.name, stateCode: b.stateCode, stateName: stateName(b.stateCode), employees: headcount.get(b.id) ?? 0 });
      if (!byState.has(b.stateCode)) {
        const s = missingStates.get(b.stateCode) ?? { branches: 0, employees: 0 };
        s.branches++;
        s.employees += headcount.get(b.id) ?? 0;
        missingStates.set(b.stateCode, s);
      }
    } else if (!covering.some((c) => c.status === "PUBLISHED")) {
      gaps.branchesOnDraftOnly.push({ id: b.id, name: b.name, stateCode: b.stateCode });
    }
  }
  gaps.statesWithoutCalendar = [...missingStates.entries()].map(([code, s]) => ({ stateCode: code, stateName: stateName(code), ...s })).sort((a, b) => a.stateName.localeCompare(b.stateName));
  return ok({ year, calendars, gaps });
}

export type CalendarDetail = {
  id: string; name: string; year: number; stateCode: string; stateName: string; status: string; optionalQuota: number; copiedFromId: string | null;
  branches: { id: string; name: string }[];
  holidays: { id: string; date: ISODate; weekday: string; name: string; type: string; dateToConfirm: boolean; substituteRule: string; movedReason: string | null; picks: number }[];
};

export async function getCalendar(ctx: AppContext, input: { calendarId: string }): Promise<Result<CalendarDetail>> {
  if (!canReadAll(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const c = await prisma.holidayCalendar.findFirst({
    where: { tenantId: T, id: input.calendarId },
    include: { branches: true, holidays: { orderBy: { date: "asc" }, include: { _count: { select: { choices: { where: { status: "PICKED" } } } } } } },
  });
  if (!c) return fail(404, "We couldn't find that holiday calendar.");
  const branches = await prisma.branch.findMany({ where: { tenantId: T, id: { in: c.branches.map((b) => b.branchId) } }, select: { id: true, name: true } });
  return ok({
    id: c.id, name: c.name, year: c.year, stateCode: c.stateCode, stateName: stateName(c.stateCode), status: c.status, optionalQuota: c.optionalQuota, copiedFromId: c.copiedFromId,
    branches,
    holidays: c.holidays.map((h) => ({ id: h.id, date: toISO(h.date), weekday: weekdayShort(toISO(h.date)), name: h.name, type: h.type, dateToConfirm: h.dateToConfirm, substituteRule: h.substituteRule, movedReason: h.movedReason, picks: h._count.choices })),
  });
}

export type MyHoliday = {
  id: string; date: ISODate; weekday: string; name: string; type: string; isPast: boolean; onWeeklyOff: boolean;
  optional: boolean; picked: boolean; pickStatus: "PENDING" | "APPROVED" | null; pickOpen: boolean; leaveRequestId: string | null;
};

export async function getMyHolidays(ctx: AppContext, input: { year?: number; employeeId?: string } = {}): Promise<Result<{
  year: number; employee: { id: string; name: string; branchName: string | null; stateCode: string | null };
  calendar: { id: string; name: string; stateCode: string; stateName: string } | null;
  holidays: MyHoliday[]; optional: { quota: number; picked: number; left: number; leaveTypeId: string | null };
}>> {
  const p = parse(z.object({ year: yearZ.optional(), employeeId: z.string().optional() }), input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const employeeId = p.data.employeeId ?? ctx.actor.employeeId;
  if (!employeeId) return fail(403, "Your login isn't linked to an employee record, so there's no holiday list to show.");
  if (!canViewLeaveOf(ctx, employeeId)) return fail(403, "You can only see holidays for yourself and your team.");
  const emp = await employeeFacts(T, employeeId);
  if (!emp) return fail(404, "We couldn't find that employee.");
  const year = p.data.year ?? Number(today().slice(0, 4));
  const empOut = { id: emp.id, name: emp.fullName, branchName: emp.branchName, stateCode: emp.stateCode };
  const [calId] = await calendarsForBranch(T, emp.branchId, emp.stateCode, [year]);
  const policy = await policyFor(T, emp);
  const oh = policy?.items.find((i) => i.type.category === "OPTIONAL_HOLIDAY") ?? null;
  if (!calId) return ok({ year, employee: empOut, calendar: null, holidays: [], optional: { quota: 0, picked: 0, left: 0, leaveTypeId: oh?.type.id ?? null } }, "Your holiday list for this year isn't published yet.");
  const cal = await prisma.holidayCalendar.findFirst({ where: { tenantId: T, id: calId }, include: { holidays: { orderBy: { date: "asc" } } } });
  if (!cal) return fail(404, "We couldn't find your holiday calendar.");
  const dc = await dayCalendar(T, emp, `${year}-01-01`, `${year}-12-31`, ctx.tenant.leaveYearStartMonth);
  const optionalIds = cal.holidays.filter((h) => h.type === "OPTIONAL").map((h) => h.id);
  const choices = optionalIds.length
    ? await prisma.optionalHolidayChoice.findMany({ where: { tenantId: T, employeeId: emp.id, holidayId: { in: optionalIds }, status: "PICKED" } })
    : [];
  const reqIds = choices.map((c) => c.leaveRequestId).filter(Boolean) as string[];
  const reqs = reqIds.length ? await prisma.leaveRequest.findMany({ where: { tenantId: T, id: { in: reqIds } }, select: { id: true, status: true } }) : [];
  const reqStatus = new Map(reqs.map((r) => [r.id, r.status]));
  const choiceBy = new Map(choices.map((c) => [c.holidayId, c]));
  const t0 = today();
  const quota = oh?.rules.optionalQuota ?? cal.optionalQuota;
  const picked = choices.filter((c) => !c.leaveRequestId || ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"].includes(reqStatus.get(c.leaveRequestId) ?? "")).length;
  const holidays: MyHoliday[] = cal.holidays.map((h) => {
    const date = toISO(h.date);
    const optional = h.type === "OPTIONAL";
    const ch = choiceBy.get(h.id);
    const st = ch?.leaveRequestId ? reqStatus.get(ch.leaveRequestId) : undefined;
    const isPicked = !!ch && (st === undefined || st === "PENDING" || st === "APPROVED" || st === "PARTIALLY_CANCELLED");
    const onWeeklyOff = optional ? dc.off(date)?.kind === "WEEKLY_OFF" : isWeeklyOff(date, dc.weekOff);
    return {
      id: h.id, date, weekday: weekdayShort(date), name: h.name, type: h.type, isPast: date < t0, onWeeklyOff, optional,
      picked: isPicked, pickStatus: isPicked ? (st === "PENDING" ? "PENDING" : "APPROVED") : null,
      pickOpen: optional && date > t0 && !onWeeklyOff && (isPicked || picked < quota), leaveRequestId: isPicked ? ch?.leaveRequestId ?? null : null,
    };
  });
  return ok({
    year, employee: empOut, calendar: { id: cal.id, name: cal.name, stateCode: cal.stateCode, stateName: stateName(cal.stateCode) },
    holidays, optional: { quota, picked, left: Math.max(0, quota - picked), leaveTypeId: oh?.type.id ?? null },
  });
}

// ─── Create ─────────────────────────────────────────────────────────────────

/** Uncertain (moving) template dates: anything not fixed, for a year whose lunar dates weren't researched. */
function templateNeedsConfirm(year: number, fixed: boolean) {
  return !fixed && !TEMPLATE_YEARS.includes(year);
}

async function createFromTemplateTx(tx: Db, tenantId: string, userId: string, stateCode: string, year: number, name: string) {
  const rows = holidayTemplate(stateCode, year);
  const cal = await tx.holidayCalendar.create({ data: { tenantId, name, year, stateCode, status: "DRAFT", createdById: userId } });
  if (rows.length) {
    await tx.holiday.createMany({
      data: rows.map((r) => ({ tenantId, calendarId: cal.id, date: fromISO(r.date), name: r.name, type: r.type, dateToConfirm: templateNeedsConfirm(year, r.fixed) })),
      skipDuplicates: true,
    });
  }
  // Link branches in this state that aren't already linked to another calendar for the year.
  const [branches, taken] = await Promise.all([
    tx.branch.findMany({ where: { tenantId, stateCode, isActive: true }, select: { id: true } }),
    tx.holidayCalendarBranch.findMany({ where: { tenantId, calendar: { year } }, select: { branchId: true } }),
  ]);
  const takenSet = new Set(taken.map((t) => t.branchId));
  const link = branches.filter((b) => !takenSet.has(b.id));
  if (link.length) await tx.holidayCalendarBranch.createMany({ data: link.map((b) => ({ tenantId, calendarId: cal.id, branchId: b.id, validFrom: fromISO(`${year}-01-01`) })) });
  return { id: cal.id, name, holidays: rows.length, toConfirm: rows.filter((r) => templateNeedsConfirm(year, r.fixed)).length, branchesLinked: link.length };
}

const fromTemplateSchema = z.object({
  stateCode: z.string().trim().toUpperCase().refine((s) => !!STATE_BY_CODE[s], "Pick a state or union territory."),
  year: yearZ,
  name: z.string().trim().max(80).optional(),
});

export async function createCalendarFromTemplate(ctx: AppContext, input: z.input<typeof fromTemplateSchema>): Promise<Result<{ id: string; name: string; holidays: number; toConfirm: number; branchesLinked: number }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(fromTemplateSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const { stateCode, year } = p.data;
  const name = p.data.name || `${stateName(stateCode)} ${year}`;
  if (await prisma.holidayCalendar.findFirst({ where: { tenantId: T, name, year } })) return fail(409, `There's already a calendar called "${name}" for ${year}.`, { name: ["Pick another name."] });
  const res = await prisma.$transaction((tx) => createFromTemplateTx(tx, T, ctx.user.id, stateCode, year, name));
  await audit(ctx, "leave.holiday_calendar.create", "HolidayCalendar", res.id, { after: { stateCode, year, name, holidays: res.holidays, branchesLinked: res.branchesLinked } });
  const confirm = res.toConfirm ? ` ${res.toConfirm} festival ${res.toConfirm === 1 ? "date needs" : "dates need"} checking against the state's notification before you publish.` : " Check the dates against the state's notification before you publish.";
  return ok(res, `Draft calendar "${name}" created with ${res.holidays} holidays.${confirm}`);
}

export async function createCalendarsForAllStatesInUse(ctx: AppContext, input: { year: number }): Promise<Result<{ created: { id: string; name: string; stateCode: string; holidays: number }[] }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(z.object({ year: yearZ }), input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const year = p.data.year;
  const [branches, existing] = await Promise.all([
    prisma.branch.findMany({ where: { tenantId: T, isActive: true }, select: { stateCode: true }, distinct: ["stateCode"] }),
    prisma.holidayCalendar.findMany({ where: { tenantId: T, year }, select: { stateCode: true, name: true } }),
  ]);
  const have = new Set(existing.map((e) => e.stateCode));
  const names = new Set(existing.map((e) => e.name));
  const states = branches.map((b) => b.stateCode).filter((s) => !have.has(s) && !!STATE_BY_CODE[s]).sort();
  if (!states.length) return ok({ created: [] }, `Every state with a branch already has a ${year} calendar.`);
  const created = await prisma.$transaction(async (tx) => {
    const out: { id: string; name: string; stateCode: string; holidays: number }[] = [];
    for (const s of states) {
      let name = `${stateName(s)} ${year}`;
      if (names.has(name)) name = `${name} (${s})`;
      const r = await createFromTemplateTx(tx, T, ctx.user.id, s, year, name);
      out.push({ id: r.id, name: r.name, stateCode: s, holidays: r.holidays });
    }
    return out;
  }, TX);
  await audit(ctx, "leave.holiday_calendar.create_all", "HolidayCalendar", null, { after: { year, created: created.map((c) => c.name) } });
  return ok({ created }, `${created.length} draft ${created.length === 1 ? "calendar" : "calendars"} created. Check each one before you publish.`);
}

// ─── Edit holidays ──────────────────────────────────────────────────────────

const addHolidaySchema = z.object({
  calendarId: z.string().min(1),
  date: iso,
  name: z.string().trim().min(1, "Enter the holiday's name.").max(100, "Name can be up to 100 characters."),
  type: holidayTypeZ.default("FESTIVAL"),
  substituteRule: substituteZ.default("NONE"),
  dateToConfirm: z.boolean().default(false),
});

export async function addHoliday(ctx: AppContext, input: z.input<typeof addHolidaySchema>): Promise<Result<{ id: string; effect: HolidayEffect }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(addHolidaySchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const d = p.data;
  const cal = await loadCalendar(T, d.calendarId);
  if (!cal) return fail(404, "We couldn't find that holiday calendar.");
  if (Number(d.date.slice(0, 4)) !== cal.year) return fail(400, `This is the ${cal.year} calendar, so pick a date in ${cal.year}.`, { date: [`Pick a date in ${cal.year}.`] });
  if (cal.status === "PUBLISHED" && d.dateToConfirm) return fail(400, "A published calendar can't have dates still to confirm. Confirm the date first.", { dateToConfirm: ["Confirm the date."] });
  if (await prisma.holiday.findFirst({ where: { calendarId: cal.id, date: fromISO(d.date), name: d.name } })) return fail(409, `${d.name} is already on ${fmtDate(d.date)}.`);
  const counts = d.type !== "OPTIONAL" && !d.dateToConfirm;
  const res = await prisma.$transaction(async (tx) => {
    const h = await tx.holiday.create({ data: { tenantId: T, calendarId: cal.id, date: fromISO(d.date), name: d.name, type: d.type, substituteRule: d.substituteRule, dateToConfirm: d.dateToConfirm } });
    const eff = await applyHolidayDates(tx, T, cal, counts ? [d.date] : [], [], ctx.user.id);
    return { id: h.id, ...eff };
  }, TX);
  res.effect.recomputeQueued += await queueFollowers(T, res.followerIds, res.dates);
  await audit(ctx, "leave.holiday.add", "Holiday", res.id, { after: { calendar: cal.name, date: d.date, name: d.name, type: d.type, refundedDays: res.effect.refundedDays } });
  return ok({ id: res.id, effect: res.effect }, `${d.name} added on ${fmtDate(d.date)}.${effectWords(res.effect)}`);
}

const updateHolidaySchema = z.object({
  holidayId: z.string().min(1),
  date: iso.optional(),
  name: z.string().trim().min(1, "Enter the holiday's name.").max(100).optional(),
  type: holidayTypeZ.optional(),
  substituteRule: substituteZ.optional(),
  dateToConfirm: z.boolean().optional(),
  movedReason: z.string().trim().max(300).optional().nullable(),
});

export async function updateHoliday(ctx: AppContext, input: z.input<typeof updateHolidaySchema>): Promise<Result<{ id: string; effect: HolidayEffect }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(updateHolidaySchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const d = p.data;
  const h = await prisma.holiday.findFirst({ where: { tenantId: T, id: d.holidayId }, include: { calendar: true, _count: { select: { choices: { where: { status: "PICKED" } } } } } });
  if (!h) return fail(404, "We couldn't find that holiday.");
  const cal = h.calendar;
  const oldDate = toISO(h.date);
  const newDate = d.date ?? oldDate;
  const newType = d.type ?? h.type;
  const newConfirm = d.dateToConfirm ?? h.dateToConfirm;
  const moved = newDate !== oldDate;
  if (Number(newDate.slice(0, 4)) !== cal.year) return fail(400, `This is the ${cal.year} calendar, so pick a date in ${cal.year}.`, { date: [`Pick a date in ${cal.year}.`] });
  if (cal.status === "PUBLISHED" && newConfirm) return fail(400, "A published calendar can't have dates still to confirm.", { dateToConfirm: ["Confirm the date."] });
  if (moved && cal.status === "PUBLISHED" && !d.movedReason) return fail(400, "Add a short reason for moving the date. People will see it on their holiday list.", { movedReason: ["Add a reason, like \"Moved as per state notification\"."] });
  if (h.type === "OPTIONAL" && h._count.choices > 0 && (moved || newType !== "OPTIONAL")) {
    return fail(409, `${h._count.choices} ${h._count.choices === 1 ? "person has" : "people have"} picked this optional holiday. Ask them to unpick it before you move it or change its type.`);
  }
  const name = d.name ?? h.name;
  if ((moved || name !== h.name) && (await prisma.holiday.findFirst({ where: { calendarId: cal.id, date: fromISO(newDate), name, id: { not: h.id } } }))) return fail(409, `${name} is already on ${fmtDate(newDate)}.`);
  const wasOff = h.type !== "OPTIONAL" && !h.dateToConfirm;
  const isOff = newType !== "OPTIONAL" && !newConfirm;
  const refund: ISODate[] = isOff && (!wasOff || moved) ? [newDate] : [];
  const recompute: ISODate[] = wasOff && (!isOff || moved) ? [oldDate] : [];
  const res = await prisma.$transaction(async (tx) => {
    await tx.holiday.update({
      where: { id: h.id },
      data: {
        date: fromISO(newDate), name, type: newType, substituteRule: d.substituteRule ?? h.substituteRule, dateToConfirm: newConfirm,
        movedReason: moved ? d.movedReason || `Moved from ${fmtDate(oldDate)}` : d.movedReason === undefined ? h.movedReason : d.movedReason,
      },
    });
    return applyHolidayDates(tx, T, cal, refund, recompute, ctx.user.id);
  }, TX);
  res.effect.recomputeQueued += await queueFollowers(T, res.followerIds, res.dates);
  await audit(ctx, moved ? "leave.holiday.move" : "leave.holiday.update", "Holiday", h.id, {
    before: { date: oldDate, name: h.name, type: h.type, dateToConfirm: h.dateToConfirm },
    after: { date: newDate, name, type: newType, dateToConfirm: newConfirm, refundedDays: res.effect.refundedDays },
    reason: d.movedReason ?? undefined,
  });
  const msg = moved ? `${name} moved to ${fmtDate(newDate)}.` : `${name} updated.`;
  const note = recompute.length && cal.status === "PUBLISHED" ? ` ${fmtDate(oldDate)} is a working day again; attendance for it will be recalculated.` : "";
  return ok({ id: h.id, effect: res.effect }, msg + effectWords(res.effect) + note);
}

export async function deleteHoliday(ctx: AppContext, input: { holidayId: string }): Promise<Result<{ id: string; effect: HolidayEffect }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const h = await prisma.holiday.findFirst({ where: { tenantId: T, id: input.holidayId }, include: { calendar: true, _count: { select: { choices: { where: { status: "PICKED" } } } } } });
  if (!h) return fail(404, "We couldn't find that holiday.");
  if (h.type === "OPTIONAL" && h._count.choices > 0) return fail(409, `${h._count.choices} ${h._count.choices === 1 ? "person has" : "people have"} picked this optional holiday. Ask them to unpick it first.`);
  const date = toISO(h.date);
  const wasOff = h.type !== "OPTIONAL" && !h.dateToConfirm;
  const res = await prisma.$transaction(async (tx) => {
    await tx.holiday.delete({ where: { id: h.id } });
    return applyHolidayDates(tx, T, h.calendar, [], wasOff ? [date] : [], ctx.user.id);
  }, TX);
  res.effect.recomputeQueued += await queueFollowers(T, res.followerIds, res.dates);
  await audit(ctx, "leave.holiday.delete", "Holiday", h.id, { before: { calendar: h.calendar.name, date, name: h.name, type: h.type } });
  const note = wasOff && h.calendar.status === "PUBLISHED" ? ` ${fmtDate(date)} is a working day again; attendance for it will be recalculated.` : "";
  return ok({ id: h.id, effect: res.effect }, `${h.name} removed.${note}`);
}

// ─── Edit calendars ─────────────────────────────────────────────────────────

const branchesSchema = z.object({ calendarId: z.string().min(1), branchIds: z.array(z.string()).max(500) });

export async function setCalendarBranches(ctx: AppContext, input: z.input<typeof branchesSchema>): Promise<Result<{ branches: number; effect: HolidayEffect; movedFrom: string[] }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(branchesSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const cal = await loadCalendar(T, p.data.calendarId);
  if (!cal) return fail(404, "We couldn't find that holiday calendar.");
  const ids = [...new Set(p.data.branchIds)];
  const branches = await prisma.branch.findMany({ where: { tenantId: T, id: { in: ids } }, select: { id: true, name: true } });
  if (branches.length !== ids.length) return fail(400, "One of those branches doesn't exist any more. Refresh and try again.");
  const before = await prisma.holidayCalendarBranch.findMany({ where: { tenantId: T, calendarId: cal.id }, select: { branchId: true } });
  // A branch follows one calendar a year: linking it here unlinks it from the year's other calendars.
  const elsewhere = ids.length ? await prisma.holidayCalendarBranch.findMany({ where: { tenantId: T, branchId: { in: ids }, calendar: { year: cal.year }, calendarId: { not: cal.id } }, include: { calendar: { select: { name: true } } } }) : [];
  const dates = cal.status === "PUBLISHED"
    ? (await prisma.holiday.findMany({ where: { calendarId: cal.id, type: { not: "OPTIONAL" }, dateToConfirm: false }, select: { date: true } })).map((h) => toISO(h.date))
    : [];
  const res = await prisma.$transaction(async (tx) => {
    if (elsewhere.length) await tx.holidayCalendarBranch.deleteMany({ where: { id: { in: elsewhere.map((e) => e.id) } } });
    await tx.holidayCalendarBranch.deleteMany({ where: { tenantId: T, calendarId: cal.id } });
    if (ids.length) await tx.holidayCalendarBranch.createMany({ data: ids.map((b) => ({ tenantId: T, calendarId: cal.id, branchId: b, validFrom: fromISO(`${cal.year}-01-01`) })) });
    return applyHolidayDates(tx, T, cal, dates, [], ctx.user.id);
  }, TX);
  res.effect.recomputeQueued += await queueFollowers(T, res.followerIds, res.dates);
  const movedFrom = [...new Set(elsewhere.map((e) => e.calendar.name))];
  await audit(ctx, "leave.holiday_calendar.branches", "HolidayCalendar", cal.id, { before: { branchIds: before.map((b) => b.branchId) }, after: { branchIds: ids, unlinkedFrom: movedFrom } });
  const moveNote = movedFrom.length ? ` Unlinked from ${movedFrom.join(", ")}.` : "";
  return ok({ branches: ids.length, effect: res.effect, movedFrom }, `${ids.length} ${ids.length === 1 ? "branch follows" : "branches follow"} ${cal.name}.${moveNote}${effectWords(res.effect)}`);
}

const updateCalendarSchema = z.object({
  calendarId: z.string().min(1),
  name: z.string().trim().min(1, "Enter a name.").max(80).optional(),
  optionalQuota: z.coerce.number().int().min(0, "Use 0 or more.").max(20, "Use 20 or fewer.").optional(),
});

export async function updateCalendar(ctx: AppContext, input: z.input<typeof updateCalendarSchema>): Promise<Result<{ id: string }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(updateCalendarSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const cal = await loadCalendar(T, p.data.calendarId);
  if (!cal) return fail(404, "We couldn't find that holiday calendar.");
  const name = p.data.name ?? cal.name;
  if (name !== cal.name && (await prisma.holidayCalendar.findFirst({ where: { tenantId: T, name, year: cal.year } }))) return fail(409, `There's already a calendar called "${name}" for ${cal.year}.`, { name: ["Pick another name."] });
  const optionalQuota = p.data.optionalQuota ?? cal.optionalQuota;
  await prisma.$transaction((tx) => tx.holidayCalendar.update({ where: { id: cal.id }, data: { name, optionalQuota } }));
  await audit(ctx, "leave.holiday_calendar.update", "HolidayCalendar", cal.id, { before: { name: cal.name, optionalQuota: cal.optionalQuota }, after: { name, optionalQuota } });
  return ok({ id: cal.id }, "Calendar saved.");
}

/** MM-DD of holidays that fall on the same date every year for a state. */
function fixedMonthDays(stateCode: string): Set<string> {
  const s = new Set(NATIONAL_FIXED.map((n) => n.mmdd));
  for (const r of holidayTemplate(stateCode, TEMPLATE_YEARS[0] ?? 2026)) if (r.fixed) s.add(r.date.slice(5));
  return s;
}

export async function copyForward(ctx: AppContext, input: { calendarId: string; toYear: number }): Promise<Result<{ id: string; name: string; holidays: number; toConfirm: number }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(z.object({ calendarId: z.string().min(1), toYear: yearZ }), input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const src = await prisma.holidayCalendar.findFirst({ where: { tenantId: T, id: p.data.calendarId }, include: { holidays: true, branches: true } });
  if (!src) return fail(404, "We couldn't find that holiday calendar.");
  const toYear = p.data.toYear;
  if (toYear === src.year) return fail(400, "Pick a different year to copy to.", { toYear: ["Pick another year."] });
  const name = src.name.includes(String(src.year)) ? src.name.replace(String(src.year), String(toYear)) : `${src.name} ${toYear}`;
  if (await prisma.holidayCalendar.findFirst({ where: { tenantId: T, name, year: toYear } })) return fail(409, `There's already a calendar called "${name}" for ${toYear}.`);
  const fixed = fixedMonthDays(src.stateCode);
  const shift = (d: ISODate) => {
    const mmdd = d.slice(5) === "02-29" ? "02-28" : d.slice(5);
    return `${String(toYear).padStart(4, "0")}-${mmdd}`;
  };
  const rows = src.holidays.map((h) => {
    const d = toISO(h.date);
    const isFixed = h.type === "NATIONAL" || fixed.has(d.slice(5));
    return { tenantId: T, date: fromISO(shift(d)), name: h.name, type: h.type, substituteRule: h.substituteRule, dateToConfirm: !isFixed };
  });
  const res = await prisma.$transaction(async (tx) => {
    const cal = await tx.holidayCalendar.create({ data: { tenantId: T, name, year: toYear, stateCode: src.stateCode, optionalQuota: src.optionalQuota, status: "DRAFT", copiedFromId: src.id, createdById: ctx.user.id } });
    if (rows.length) await tx.holiday.createMany({ data: rows.map((r) => ({ ...r, calendarId: cal.id })), skipDuplicates: true });
    const taken = new Set((await tx.holidayCalendarBranch.findMany({ where: { tenantId: T, calendar: { year: toYear } }, select: { branchId: true } })).map((t) => t.branchId));
    const link = src.branches.filter((b) => !taken.has(b.branchId));
    if (link.length) await tx.holidayCalendarBranch.createMany({ data: link.map((b) => ({ tenantId: T, calendarId: cal.id, branchId: b.branchId, validFrom: fromISO(`${toYear}-01-01`) })) });
    return cal.id;
  });
  const toConfirm = rows.filter((r) => r.dateToConfirm).length;
  await audit(ctx, "leave.holiday_calendar.copy", "HolidayCalendar", res, { after: { from: src.id, name, toYear, holidays: rows.length } });
  return ok({ id: res, name, holidays: rows.length, toConfirm }, `Copied to "${name}" as a draft. ${toConfirm} festival ${toConfirm === 1 ? "date needs" : "dates need"} confirming for ${toYear}.`);
}

export async function publishCalendar(ctx: AppContext, input: { calendarId: string }): Promise<Result<{ id: string; effect: HolidayEffect }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const cal = await prisma.holidayCalendar.findFirst({ where: { tenantId: T, id: input.calendarId }, include: { holidays: { orderBy: { date: "asc" } } } });
  if (!cal) return fail(404, "We couldn't find that holiday calendar.");
  if (cal.status === "PUBLISHED") return fail(409, "This calendar is already published.");
  const unsure = cal.holidays.filter((h) => h.dateToConfirm);
  if (unsure.length) {
    const names = unsure.slice(0, 3).map((h) => h.name).join(", ");
    return fail(409, `Confirm ${unsure.length === 1 ? "this date" : `these ${unsure.length} dates`} before publishing: ${names}${unsure.length > 3 ? " and more" : ""}.`);
  }
  const dates = cal.holidays.filter((h) => h.type !== "OPTIONAL").map((h) => toISO(h.date));
  const res = await prisma.$transaction(async (tx) => {
    const upd = await tx.holidayCalendar.updateMany({ where: { id: cal.id, status: "DRAFT" }, data: { status: "PUBLISHED", publishedAt: new Date() } });
    if (upd.count !== 1) throw new Error("ALREADY");
    return applyHolidayDates(tx, T, { ...cal, status: "PUBLISHED" }, dates, [], ctx.user.id);
  }, TX).catch((e: unknown) => {
    if (e instanceof Error && e.message === "ALREADY") return null;
    throw e;
  });
  if (!res) return fail(409, "This calendar is already published.");
  res.effect.recomputeQueued += await queueFollowers(T, res.followerIds, res.dates);
  await audit(ctx, "leave.holiday_calendar.publish", "HolidayCalendar", cal.id, { before: { status: "DRAFT" }, after: { status: "PUBLISHED", ...res.effect } });
  const e = res.effect;
  const refund = e.refundedDays > 0 ? ` ${fmtDays(e.refundedDays)} of leave given back.` : "";
  const picks = e.cancelledPicks > 0 ? ` ${e.cancelledPicks} optional holiday ${e.cancelledPicks === 1 ? "pick" : "picks"} cancelled.` : "";
  return ok({ id: cal.id, effect: e }, `Published. ${e.employees} ${e.employees === 1 ? "person" : "people"} will see these holidays.${refund}${picks}`);
}

// ─── Optional holiday picks ─────────────────────────────────────────────────

/**
 * Pick an optional holiday: applies OH leave for that date through applyLeave (so every rule,
 * quota and notice check is the same as the leave form). When the tenant doesn't need approval
 * for picks (LeaveSetting.optionalHolidayNeedsApproval false) and the request went to a manager,
 * we approve it straight away: the ApprovalRequest is closed as APPROVED (steps SKIPPED) and
 * applyLeaveDecision runs in the same transaction, the same path HR's direct decision takes.
 */
export async function pickOptionalHoliday(ctx: AppContext, input: { holidayId: string; employeeId?: string }): Promise<Result<{ leaveRequestId: string; status: string }>> {
  const T = ctx.tenant.id;
  const employeeId = input.employeeId ?? ctx.actor.employeeId;
  if (!employeeId) return fail(403, "Your login isn't linked to an employee record.");
  if (employeeId !== ctx.actor.employeeId && !isHr(ctx)) return fail(403, "Only HR can pick a holiday for someone else.");
  const h = await prisma.holiday.findFirst({ where: { tenantId: T, id: input.holidayId }, include: { calendar: true } });
  if (!h || h.type !== "OPTIONAL") return fail(404, "We couldn't find that optional holiday.");
  if (h.calendar.status !== "PUBLISHED") return fail(409, "This holiday list isn't published yet.");
  const date = toISO(h.date);
  if (date <= today()) return fail(409, `${h.name} on ${fmtDate(date)} has passed, so it can't be picked now.`);
  const emp = await employeeFacts(T, employeeId);
  if (!emp) return fail(404, "We couldn't find that employee.");
  const calIds = await calendarsForBranch(T, emp.branchId, emp.stateCode, [h.calendar.year]);
  if (!calIds.includes(h.calendarId)) return fail(400, "This optional holiday isn't on your branch's holiday list.");
  const existing = await prisma.optionalHolidayChoice.findFirst({ where: { tenantId: T, employeeId, holidayId: h.id, status: "PICKED" } });
  if (existing?.leaveRequestId) {
    const r = await prisma.leaveRequest.findFirst({ where: { tenantId: T, id: existing.leaveRequestId }, select: { status: true } });
    if (r && ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"].includes(r.status)) return fail(409, `You've already picked ${h.name}.`);
  }
  const policy = await policyFor(T, emp);
  const oh = policy?.items.find((i) => i.type.category === "OPTIONAL_HOLIDAY");
  if (!oh) return fail(400, "Optional holidays aren't part of your leave policy. Ask HR if you think they should be.");
  const applied = await applyLeave(ctx, { leaveTypeId: oh.type.id, from: date, to: date, reason: h.name, employeeId: employeeId !== ctx.actor.employeeId ? employeeId : undefined });
  if (!applied.ok) return applied;
  let status = applied.data.status;
  const setting = await leaveSetting(T);
  if (status === "PENDING" && !setting.optionalHolidayNeedsApproval) {
    const req = await prisma.leaveRequest.findFirst({ where: { tenantId: T, id: applied.data.id }, select: { approvalRequestId: true } });
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      if (req?.approvalRequestId) {
        await tx.approvalRequest.updateMany({ where: { id: req.approvalRequestId, tenantId: T, status: "PENDING" }, data: { status: "APPROVED", decidedAt: now } });
        await tx.approvalStep.updateMany({ where: { requestId: req.approvalRequestId, tenantId: T, status: "WAITING" }, data: { status: "SKIPPED", decidedAt: now, comment: "Optional holiday picks don't need approval" } });
      }
      await applyLeaveDecision(tx, T, applied.data.id, "APPROVED", ctx.user.id, "Optional holiday picks don't need approval");
    });
    status = "APPROVED";
  }
  await audit(ctx, "leave.optional_holiday.pick", "Holiday", h.id, { after: { employeeId, date, leaveRequestId: applied.data.id, status } });
  return ok({ leaveRequestId: applied.data.id, status }, status === "APPROVED" ? `${h.name} on ${fmtDate(date)} is yours. Enjoy the day off.` : applied.message ?? "Sent for approval.");
}

export async function unpickOptionalHoliday(ctx: AppContext, input: { holidayId: string; employeeId?: string }): Promise<Result<{ holidayId: string }>> {
  const T = ctx.tenant.id;
  const employeeId = input.employeeId ?? ctx.actor.employeeId;
  if (!employeeId) return fail(403, "Your login isn't linked to an employee record.");
  if (employeeId !== ctx.actor.employeeId && !isHr(ctx)) return fail(403, "Only HR can change someone else's picks.");
  const ch = await prisma.optionalHolidayChoice.findFirst({ where: { tenantId: T, employeeId, holidayId: input.holidayId, status: "PICKED" }, include: { holiday: true } });
  if (!ch) return fail(404, "This holiday isn't picked.");
  const date = toISO(ch.holiday.date);
  if (date <= today() && !isHr(ctx)) return fail(409, `${ch.holiday.name} has already passed, so the pick can't be undone.`);
  const req = ch.leaveRequestId ? await prisma.leaveRequest.findFirst({ where: { tenantId: T, id: ch.leaveRequestId }, select: { id: true, status: true } }) : null;
  if (req?.status === "PENDING") {
    const r = await withdrawLeave(ctx, req.id, "Optional holiday unpicked");
    if (!r.ok) return r;
  } else if (req && (req.status === "APPROVED" || req.status === "PARTIALLY_CANCELLED")) {
    const r = await cancelLeave(ctx, req.id, { dates: [date], reason: "Optional holiday unpicked" });
    if (!r.ok) return r;
    if (r.data.needsApproval) return ok({ holidayId: input.holidayId }, r.message ?? "Sent to your manager to approve the change.");
  } else {
    await prisma.$transaction((tx) => tx.optionalHolidayChoice.update({ where: { id: ch.id }, data: { status: "CANCELLED" } }));
  }
  await audit(ctx, "leave.optional_holiday.unpick", "Holiday", input.holidayId, { before: { employeeId, date, leaveRequestId: ch.leaveRequestId } });
  return ok({ holidayId: input.holidayId }, `${ch.holiday.name} unpicked. You can pick another optional holiday instead.`);
}

export { addDays as _addDaysForTests };
