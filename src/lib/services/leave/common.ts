// Shared DB helpers for the leave services: row mapping, employee facts,
// working-day calendar (weekly offs + holidays) and scope checks.
import "server-only";
import type { LeavePolicyItem, Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { fromISO, leaveYearOf, todayIST, toISO, type ISODate } from "./engine/dates";
import { isWeeklyOff, normaliseWeekOff, type WeekOffRule } from "./engine/weekoff";
import type { OffLookup } from "./engine/days";
import type { EmployeeLite, PolicyRules } from "./engine/types";
import { pickPolicy, type AssignmentRule } from "./engine/assignment";

export type Db = PrismaClient | Prisma.TransactionClient;

export const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export function rulesFromItem(i: LeavePolicyItem): PolicyRules {
  return {
    accrualMethod: i.accrualMethod, accrualDays: num(i.accrualDays), perDaysWorked: i.perDaysWorked,
    minDaysWorkedBeforeAccrual: i.minDaysWorkedBeforeAccrual, maxBalance: numOrNull(i.maxBalance),
    carryForwardMax: numOrNull(i.carryForwardMax), lapseAtYearEnd: i.lapseAtYearEnd, encashOnExit: i.encashOnExit,
    encashOnExitMax: numOrNull(i.encashOnExitMax), encashYearly: i.encashYearly, encashAboveDays: numOrNull(i.encashAboveDays),
    encashMaxPerYear: numOrNull(i.encashMaxPerYear), halfDayAllowed: i.halfDayAllowed, minPerRequest: numOrNull(i.minPerRequest),
    maxPerRequest: numOrNull(i.maxPerRequest), maxRequestsPerMonth: i.maxRequestsPerMonth, noticeDays: i.noticeDays,
    noticeAppliesAboveDays: numOrNull(i.noticeAppliesAboveDays), backdateDays: i.backdateDays, postFactoDays: i.postFactoDays,
    docRequiredAboveDays: numOrNull(i.docRequiredAboveDays), docRequiredAlways: i.docRequiredAlways, docGraceDays: i.docGraceDays,
    reasonRequired: i.reasonRequired, genders: i.genders, employmentTypeIds: i.employmentTypeIds, allowedInProbation: i.allowedInProbation,
    branchIds: i.branchIds, minServiceDays: i.minServiceDays, sandwichRule: i.sandwichRule, cannotClubWith: i.cannotClubWith,
    advanceAllowedDays: num(i.advanceAllowedDays), useUpcomingAccrual: i.useUpcomingAccrual, proRataJoiners: i.proRataJoiners,
    recoverOnExit: i.recoverOnExit, longLeaveThresholdDays: numOrNull(i.longLeaveThresholdDays), expiryDays: i.expiryDays,
    optionalQuota: i.optionalQuota, perEventDays: numOrNull(i.perEventDays), oncePerEmployment: i.oncePerEmployment,
    countsOffDays: i.countsOffDays, hrApproves: i.hrApproves,
  };
}

export async function leaveSetting(tenantId: string, db: Db = prisma) {
  return (await db.leaveSetting.findUnique({ where: { tenantId } })) ?? (await db.leaveSetting.create({ data: { tenantId } }));
}

export function today(): ISODate {
  return todayIST();
}

export function currentLeaveYear(ctx: { tenant: { leaveYearStartMonth: number } }, on: ISODate = today()): number {
  return leaveYearOf(on, ctx.tenant.leaveYearStartMonth);
}

// ─── Employee facts ─────────────────────────────────────────────────────────

export type EmployeeFacts = EmployeeLite & {
  fullName: string; code: string; photoUrl: string | null; reportingManagerId: string | null; status: string;
  designation: string | null; department: string | null; branchName: string | null; stateCode: string | null;
};

const empSelect = {
  id: true, fullName: true, code: true, photoUrl: true, gender: true, employmentTypeId: true, probationStatus: true,
  branchId: true, departmentId: true, gradeId: true, dateOfJoining: true, dateOfExit: true, reportingManagerId: true, status: true,
  designation: { select: { name: true, level: true } }, department: { select: { name: true } }, branch: { select: { name: true, stateCode: true } },
} satisfies Prisma.EmployeeSelect;

type EmpRow = Prisma.EmployeeGetPayload<{ select: typeof empSelect }>;

function toFacts(e: EmpRow): EmployeeFacts {
  return {
    id: e.id, fullName: e.fullName, code: e.code, photoUrl: e.photoUrl, gender: e.gender, employmentTypeId: e.employmentTypeId,
    inProbation: e.probationStatus === "ON_PROBATION" || e.probationStatus === "EXTENDED", branchId: e.branchId,
    departmentId: e.departmentId, gradeId: e.gradeId, designationLevel: e.designation?.level ?? null,
    dateOfJoining: e.dateOfJoining ? toISO(e.dateOfJoining) : null, dateOfExit: e.dateOfExit ? toISO(e.dateOfExit) : null,
    reportingManagerId: e.reportingManagerId, status: e.status, designation: e.designation?.name ?? null,
    department: e.department?.name ?? null, branchName: e.branch?.name ?? null, stateCode: e.branch?.stateCode ?? null,
  };
}

export async function employeeFacts(tenantId: string, employeeId: string, db: Db = prisma): Promise<EmployeeFacts | null> {
  const e = await db.employee.findFirst({ where: { tenantId, id: employeeId }, select: empSelect });
  return e ? toFacts(e) : null;
}

export async function employeesFacts(tenantId: string, ids: string[], db: Db = prisma): Promise<Map<string, EmployeeFacts>> {
  if (!ids.length) return new Map();
  const rows = await db.employee.findMany({ where: { tenantId, id: { in: ids } }, select: empSelect });
  return new Map(rows.map((r) => [r.id, toFacts(r)]));
}

export async function allActiveFacts(tenantId: string, db: Db = prisma): Promise<EmployeeFacts[]> {
  const rows = await db.employee.findMany({ where: { tenantId, status: { in: ["ACTIVE", "ON_NOTICE", "INVITED"] } }, select: empSelect, orderBy: { fullName: "asc" } });
  return rows.map(toFacts);
}

// ─── Scope ──────────────────────────────────────────────────────────────────

/** Can the actor see this employee's leave? self, team (leave.team) or company (leave.all). */
export function canViewLeaveOf(ctx: AppContext, employeeId: string): boolean {
  if (ctx.actor.employeeId === employeeId) return true;
  if (can(ctx.roles, "leave.all")) return true;
  if (can(ctx.roles, "leave.team") && (ctx.actor.teamIds.has(employeeId) || ctx.actor.dottedIds?.has(employeeId))) return true;
  return false;
}

export function isHr(ctx: AppContext): boolean {
  return can(ctx.roles, "leave.manage");
}

// ─── Policy for an employee ─────────────────────────────────────────────────

export type ResolvedPolicy = {
  policyId: string;
  policyName: string;
  items: { item: LeavePolicyItem; rules: PolicyRules; type: { id: string; code: string; name: string; category: import("./engine/types").Category; isPaid: boolean; colour: string; sortOrder: number; isActive: boolean } }[];
};

export async function loadAssignmentRules(tenantId: string, db: Db = prisma): Promise<AssignmentRule[]> {
  const rows = await db.leavePolicyAssignment.findMany({ where: { tenantId, policy: { status: "ACTIVE" } } });
  return rows.map((r) => ({
    id: r.id, policyId: r.policyId, priority: r.priority, employmentTypeIds: r.employmentTypeIds, branchIds: r.branchIds,
    departmentIds: r.departmentIds, designationLevels: r.designationLevels, gradeIds: r.gradeIds, employeeIds: r.employeeIds,
    validFrom: toISO(r.validFrom), validTo: r.validTo ? toISO(r.validTo) : null,
  }));
}

export async function policyFor(tenantId: string, emp: EmployeeLite, on: ISODate = today(), db: Db = prisma, rules?: AssignmentRule[]): Promise<ResolvedPolicy | null> {
  const all = rules ?? (await loadAssignmentRules(tenantId, db));
  const match = pickPolicy(all, emp, on);
  if (!match) return null;
  const policy = await db.leavePolicy.findFirst({
    where: { tenantId, id: match.policyId },
    include: { items: { where: { isActive: true }, include: { leaveType: true } } },
  });
  if (!policy) return null;
  return {
    policyId: policy.id,
    policyName: policy.name,
    items: policy.items
      .filter((i) => i.leaveType.isActive && !i.leaveType.deletedAt)
      .map((i) => ({ item: i, rules: rulesFromItem(i), type: { id: i.leaveType.id, code: i.leaveType.code, name: i.leaveType.name, category: i.leaveType.category, isPaid: i.leaveType.isPaid, colour: i.leaveType.colour, sortOrder: i.leaveType.sortOrder, isActive: i.leaveType.isActive } }))
      .sort((a, b) => a.type.sortOrder - b.type.sortOrder),
  };
}

// ─── Working-day calendar ───────────────────────────────────────────────────

export type DayCalendar = {
  off: OffLookup;
  holidays: Map<ISODate, { id: string; name: string; type: string }>;
  optional: Map<ISODate, { id: string; name: string }>;
  weekOff: WeekOffRule;
  calendarIds: string[];
};

/** Calendars that apply to a branch for a year: linked calendars first, else the state's calendar. */
export async function calendarsForBranch(tenantId: string, branchId: string | null, stateCode: string | null, years: number[], db: Db = prisma, publishedOnly = true) {
  const status = publishedOnly ? { status: "PUBLISHED" as const } : {};
  const linked = branchId
    ? await db.holidayCalendar.findMany({ where: { tenantId, year: { in: years }, ...status, branches: { some: { branchId } } }, select: { id: true, year: true } })
    : [];
  const out = new Map<number, string>();
  for (const c of linked) out.set(c.year, c.id);
  const missing = years.filter((y) => !out.has(y));
  if (missing.length && stateCode) {
    const byState = await db.holidayCalendar.findMany({ where: { tenantId, year: { in: missing }, stateCode, ...status }, select: { id: true, year: true }, orderBy: { createdAt: "asc" } });
    for (const c of byState) if (!out.has(c.year)) out.set(c.year, c.id);
  }
  return [...out.values()];
}

export async function dayCalendar(tenantId: string, emp: { id: string; branchId: string | null; stateCode: string | null }, from: ISODate, to: ISODate, startMonth: number, db: Db = prisma): Promise<DayCalendar> {
  void startMonth;
  const years = [...new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])];
  const [plans, roster, defaultPattern, tenant, calendarIds] = await Promise.all([
    db.employeeShiftPlan.findMany({ where: { tenantId, employeeId: emp.id, validFrom: { lte: fromISO(to) }, OR: [{ validTo: null }, { validTo: { gte: fromISO(from) } }] }, include: { weeklyOffPattern: true }, orderBy: { validFrom: "asc" } }),
    db.shiftAssignment.findMany({ where: { tenantId, employeeId: emp.id, date: { gte: fromISO(from), lte: fromISO(to) } }, select: { date: true, isWeeklyOff: true } }),
    db.weeklyOffPattern.findFirst({ where: { tenantId, isDefault: true, isActive: true } }),
    db.tenant.findUnique({ where: { id: tenantId }, select: { workingWeek: true } }),
    calendarsForBranch(tenantId, emp.branchId, emp.stateCode, years, db),
  ]);
  const fallback = normaliseWeekOff(defaultPattern?.rule ?? tenant?.workingWeek);
  const planRules = plans.map((p) => ({ from: toISO(p.validFrom), to: p.validTo ? toISO(p.validTo) : null, rule: p.weeklyOffPattern ? normaliseWeekOff(p.weeklyOffPattern.rule) : fallback }));
  const ruleOn = (d: ISODate) => {
    for (let i = planRules.length - 1; i >= 0; i--) {
      const p = planRules[i];
      if (p.from <= d && (!p.to || p.to >= d)) return p.rule;
    }
    return fallback;
  };
  const rosterBy = new Map(roster.map((r) => [toISO(r.date), r.isWeeklyOff]));
  const hol = calendarIds.length
    ? await db.holiday.findMany({ where: { tenantId, calendarId: { in: calendarIds }, date: { gte: fromISO(from), lte: fromISO(to) }, dateToConfirm: false }, select: { id: true, date: true, name: true, type: true } })
    : [];
  const holidays = new Map<ISODate, { id: string; name: string; type: string }>();
  const optional = new Map<ISODate, { id: string; name: string }>();
  for (const h of hol) {
    if (h.type === "OPTIONAL") optional.set(toISO(h.date), { id: h.id, name: h.name });
    else holidays.set(toISO(h.date), { id: h.id, name: h.name, type: h.type });
  }
  const off: OffLookup = (d) => {
    const h = holidays.get(d);
    if (h) return { kind: "HOLIDAY", label: h.name };
    const r = rosterBy.get(d);
    if (r === true) return { kind: "WEEKLY_OFF", label: "Weekly off" };
    if (r === false) return null;
    return isWeeklyOff(d, ruleOn(d)) ? { kind: "WEEKLY_OFF", label: "Weekly off" } : null;
  };
  return { off, holidays, optional, weekOff: planRules.at(-1)?.rule ?? fallback, calendarIds };
}

/** Initials-free display name helper */
export function firstName(full: string) {
  return full.split(" ")[0];
}
