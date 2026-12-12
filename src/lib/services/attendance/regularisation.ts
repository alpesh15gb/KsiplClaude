// Regularisation requests (spec §5, attendance-integration Part C 6): fix punches, on duty, work from home,
// exempt, and manager / HR marks. Validation comes from the engine (validateRegularisation); approvals use the
// core ApprovalRequest flow (module "attendance", requestType REGULARISATION); approval-hooks.ts applies the
// decision (ManualPunch / PunchOverride rows, status) and queues the recompute.
import "server-only";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ok, fail, parse, NO_ACCESS, NOT_FOUND, ACTIVE_STATUSES, type Result } from "@/lib/services/org-common";
import {
  addDays, applyApprovedRegularisation, dateToWall, validateRegularisation,
  type PunchIn, type RegularisationRequest,
} from "@/lib/attendance/engine-pkg/index.js";
import { enqueueRecompute } from "@/lib/attendance/recompute";
import { getAttendanceSettings } from "./settings";
import { istNow, istToday } from "./compute";

type Tx = Prisma.TransactionClient;

export const REG_KINDS = ["FIX_PUNCH", "ON_DUTY", "WFH", "EXEMPT", "MARK_STATUS"] as const;
export type RegKind = (typeof REG_KINDS)[number];

export const REG_KIND_LABEL: Record<RegKind, string> = {
  FIX_PUNCH: "Fix punches",
  ON_DUTY: "On duty",
  WFH: "Work from home",
  EXEMPT: "Exempt",
  MARK_STATUS: "Marked by manager",
};

/** Reasons offered in the Regularise sheet (ui-guide §7.1). */
export const REG_REASONS = [
  "Forgot to punch",
  "Machine not working",
  "Machine didn't read my finger or face",
  "Client or site visit",
  "Travelling for work",
  "Working from home",
  "Training or event",
  "Phone punch failed",
  "Other",
] as const;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time like 09:30");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");

export const RegularisationInput = z.object({
  employeeId: z.string().optional(),
  kind: z.enum(REG_KINDS),
  fromDate: isoDate,
  toDate: isoDate.optional(),
  halfDay: z.enum(["FULL", "FIRST", "SECOND"]).default("FULL"),
  inTime: z.preprocess((v) => (v === "" ? undefined : v), time.optional()),
  outTime: z.preprocess((v) => (v === "" ? undefined : v), time.optional()),
  /** Out time on the next day (night shifts). */
  outNextDay: z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean()).default(false),
  requestedStatus: z.enum(["PRESENT", "HALF_DAY", "ABSENT", "ON_DUTY"]).optional(),
  reason: z.string().trim().min(1, "Pick a reason").max(80),
  note: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(500).optional()),
});
export type RegularisationInputT = z.input<typeof RegularisationInput>;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const wallDate = (s: string) => new Date(`${s.replace(" ", "T")}Z`); // IST wall clock in a Timestamp(0) column

function toEngineReq(r: {
  id: string; tenantId: string; employeeId: string; kind: string; fromDate: Date; toDate: Date; halfDay: string;
  requestedInLocal: Date | null; requestedOutLocal: Date | null; requestedStatus: string | null; reason: string; note: string | null; source: string; status: string;
}): RegularisationRequest {
  return {
    id: r.id, tenantId: r.tenantId, employeeId: r.employeeId, kind: r.kind as RegKind, fromDate: ymd(r.fromDate), toDate: ymd(r.toDate),
    halfDay: (r.halfDay as RegularisationRequest["halfDay"]) ?? "FULL",
    requestedIn: r.requestedInLocal ? dateToWall(r.requestedInLocal) : null, requestedOut: r.requestedOutLocal ? dateToWall(r.requestedOutLocal) : null,
    requestedStatus: (r.requestedStatus as RegularisationRequest["requestedStatus"]) ?? null, reason: r.reason, note: r.note,
    source: r.source as RegularisationRequest["source"], status: r.status as RegularisationRequest["status"],
  };
}

/** Who approves: the reporting manager; HR Admins when there is no manager, or (as a second step) when the
 *  person is over the monthly limit. */
async function approversFor(tenantId: string, employeeId: string, routeToHr: boolean) {
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId }, select: { reportingManagerId: true } });
  const manager = emp?.reportingManagerId && emp.reportingManagerId !== employeeId
    ? await prisma.employee.findFirst({ where: { id: emp.reportingManagerId, tenantId, status: { in: ACTIVE_STATUSES } }, select: { id: true, fullName: true, preferredName: true } })
    : null;
  const hrRows = await prisma.userRole.findMany({
    where: { tenantId, role: "HR_ADMIN", revokedAt: null, user: { isActive: true, employeeId: { not: null }, employee: { status: { not: "EXITED" } } } },
    select: { user: { select: { employeeId: true, employee: { select: { fullName: true, preferredName: true } } } } },
  });
  const hr = hrRows.map((r) => ({ id: r.user.employeeId!, name: r.user.employee?.preferredName || r.user.employee?.fullName || "HR" })).filter((h) => h.id !== employeeId);
  const steps: { order: number; employeeId: string }[] = [];
  if (manager) steps.push({ order: 1, employeeId: manager.id });
  if (!manager || routeToHr) for (const h of hr) if (!steps.some((s) => s.employeeId === h.id)) steps.push({ order: manager ? 2 : 1, employeeId: h.id });
  const label = manager
    ? `${manager.preferredName || manager.fullName}${routeToHr ? ", then HR" : ""}`
    : hr.length ? "HR" : "No approver set up";
  return { steps, label, managerName: manager ? manager.preferredName || manager.fullName : null };
}

/** "Goes to: Sunil Patil" for the sheet, before submitting. */
export async function regularisationRoute(ctx: AppContext, employeeId?: string) {
  const id = employeeId ?? ctx.actor.employeeId;
  if (!id) return { label: "No approver set up", windowDays: 7, monthlyLimit: 3, usedThisMonth: 0 };
  const s = await getAttendanceSettings(ctx.tenant.id);
  const month = istToday().slice(0, 7);
  const used = await prisma.attendanceRegularisation.count({
    where: { tenantId: ctx.tenant.id, employeeId: id, source: "EMPLOYEE", status: { in: ["PENDING", "APPROVED"] }, fromDate: { gte: dbDate(`${month}-01`), lt: dbDate(addDays(`${month}-28`, 4).slice(0, 7) + "-01") } },
  });
  const a = await approversFor(ctx.tenant.id, id, used + 1 > s.regularisationMonthlyLimit);
  return { label: a.label, windowDays: s.regularisationWindowDays, monthlyLimit: s.regularisationMonthlyLimit, usedThisMonth: used };
}

function canActFor(ctx: AppContext, employeeId: string) {
  if (employeeId === ctx.actor.employeeId) return "SELF" as const;
  if (can(ctx.roles, "attendance.manage")) return "HR" as const;
  if (can(ctx.roles, "attendance.team") && ctx.actor.teamIds.has(employeeId)) return "MANAGER" as const;
  return null;
}

export type CreatedRegularisation = { id: string; status: "PENDING" | "APPROVED"; goesTo: string; warnings: string[] };

/**
 * Raise a request. Employees raise their own (FIX_PUNCH, ON_DUTY, WFH, EXEMPT). A manager marking their team, or
 * HR correcting anyone, is applied at once (no approval needed: the marker is the approver), and audited.
 */
export async function createRegularisation(ctx: AppContext, input: unknown): Promise<Result<CreatedRegularisation>> {
  const p = parse(RegularisationInput, input);
  if (!p.ok) return p;
  const v = p.data;
  const tenantId = ctx.tenant.id;
  const employeeId = v.employeeId || ctx.actor.employeeId;
  if (!employeeId) return fail(400, "Your account isn't linked to an employee record. Ask HR.");
  const role = canActFor(ctx, employeeId);
  if (!role) return fail(403, NO_ACCESS);
  if (role === "SELF" && !can(ctx.roles, "attendance.self")) return fail(403, NO_ACCESS);
  if (v.kind === "MARK_STATUS" && role === "SELF") return fail(403, "Only your manager or HR can mark a status.");
  const source = role === "SELF" ? "EMPLOYEE" : role === "MANAGER" ? "MANAGER_MARK" : "HR_CORRECTION";

  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId }, select: { id: true, fullName: true, status: true } });
  if (!emp) return fail(404, NOT_FOUND);
  const toDate = v.kind === "ON_DUTY" || v.kind === "WFH" ? v.toDate ?? v.fromDate : v.fromDate;
  const inLocal = v.inTime ? `${v.fromDate} ${v.inTime}:00` : null;
  const outDate = v.outNextDay ? addDays(v.fromDate, 1) : v.fromDate;
  const outLocal = v.outTime ? `${outDate} ${v.outTime}:00` : null;
  if (v.kind === "FIX_PUNCH" && !inLocal && !outLocal) return fail(400, "Enter the in time, the out time, or both.", { inTime: ["Enter the in time, the out time, or both"] });

  const settings = await getAttendanceSettings(tenantId);
  const [existing, locks, lockedDays, day] = await Promise.all([
    prisma.attendanceRegularisation.findMany({ where: { tenantId, employeeId, fromDate: { gte: dbDate(addDays(v.fromDate, -40)) } } }),
    prisma.attendancePeriodLock.findMany({ where: { tenantId, status: "LOCKED" } }),
    prisma.attendanceDay.findMany({ where: { tenantId, employeeId, isLocked: true, attendanceDate: { gte: dbDate(v.fromDate), lte: dbDate(toDate) } }, select: { attendanceDate: true } }),
    prisma.attendanceDay.findFirst({ where: { tenantId, employeeId, attendanceDate: dbDate(v.fromDate) }, select: { status: true } }),
  ]);
  const draft: RegularisationRequest = {
    id: "new", tenantId, employeeId, kind: v.kind, fromDate: v.fromDate, toDate, halfDay: v.halfDay,
    requestedIn: inLocal, requestedOut: outLocal, requestedStatus: v.requestedStatus ?? null, reason: v.reason, note: v.note ?? null,
    source, status: "PENDING",
  };
  const check = validateRegularisation(draft, {
    today: istToday(), now: istNow(), windowDays: settings.regularisationWindowDays, monthlyLimit: settings.regularisationMonthlyLimit,
    locks: locks.map((l) => ({ periodStart: ymd(l.periodStart), periodEnd: ymd(l.periodEnd), status: "LOCKED" as const })),
    lockedDates: lockedDays.map((d) => ymd(d.attendanceDate)), existing: existing.map(toEngineReq),
  });
  if (!check.ok) return fail(400, friendly(check.errors[0].code, check.errors[0].message, settings.regularisationWindowDays));
  if (v.kind === "EXEMPT" && day && !["ABSENT", "MISSED_PUNCH", "HALF_DAY"].includes(day.status)) {
    return fail(400, "Exempt is for a day marked absent, half day or missed punch.");
  }

  const direct = source !== "EMPLOYEE";
  const approvers = direct ? null : await approversFor(tenantId, employeeId, check.routeToHr);
  if (approvers && !approvers.steps.length) return fail(409, "No approver is set up for you yet. Ask HR to set your reporting manager.");
  const now = new Date();

  const created = await prisma.$transaction(async (tx) => {
    const reg = await tx.attendanceRegularisation.create({
      data: {
        tenantId, employeeId, kind: v.kind, fromDate: dbDate(v.fromDate), toDate: dbDate(toDate), halfDay: v.halfDay,
        requestedInLocal: inLocal ? wallDate(inLocal) : null, requestedOutLocal: outLocal ? wallDate(outLocal) : null,
        requestedStatus: v.kind === "MARK_STATUS" ? v.requestedStatus ?? null : null, reason: v.reason, note: v.note ?? null, source,
        status: direct ? "APPROVED" : "PENDING", raisedByUserId: ctx.user.id,
        ...(direct ? { decidedAt: now, decidedByUserId: ctx.user.id, decisionComment: source === "HR_CORRECTION" ? "HR correction" : "Marked by manager" } : {}),
      },
    });
    if (approvers) {
      const appr = await tx.approvalRequest.create({
        data: {
          tenantId, module: "attendance", requestType: "REGULARISATION", entityType: "AttendanceRegularisation", entityId: reg.id,
          requesterEmployeeId: employeeId, chainSnapshot: { steps: approvers.steps } as Prisma.InputJsonValue,
          summary: {
            title: `${REG_KIND_LABEL[v.kind]}: ${formatRange(v.fromDate, toDate)}`,
            when: describeTimes(v.kind, inLocal, outLocal, v.halfDay, day?.status ?? null),
            where: check.warnings.map((w) => w.message).join(". ") || null,
            reason: v.note ? `${v.reason}. ${v.note}` : v.reason,
          } as Prisma.InputJsonValue,
        },
      });
      await tx.approvalStep.createMany({ data: approvers.steps.map((s) => ({ tenantId, requestId: appr.id, order: s.order, approverEmployeeId: s.employeeId, source: "RULE" as const })) });
      await tx.attendanceRegularisation.update({ where: { id: reg.id }, data: { approvalRequestId: appr.id } });
    } else {
      await applyRegularisation(tx, reg.id);
    }
    return reg;
  });
  await audit(ctx, direct ? "attendance.regularisation.apply" : "attendance.regularisation.create", "AttendanceRegularisation", created.id, {
    after: { employeeId, kind: v.kind, fromDate: v.fromDate, toDate, inLocal, outLocal, requestedStatus: v.requestedStatus ?? null, source, reason: v.reason },
  });
  if (direct) await drainSoon(tenantId);
  return ok(
    { id: created.id, status: direct ? "APPROVED" : "PENDING", goesTo: approvers?.label ?? "Applied", warnings: check.warnings.map((w) => w.message) },
    direct ? `Done. ${emp.fullName}'s attendance is updated.` : `Sent to ${approvers!.label}.`,
  );
}

function friendly(code: string, msg: string, windowDays: number) {
  switch (code) {
    case "OUTSIDE_WINDOW": return `You can fix a day up to ${windowDays} days after it. For older days, ask HR.`;
    case "LOCKED_PERIOD": return "This month is locked for payroll. Ask HR to correct it.";
    case "FUTURE_DATE": return "You can't fix a day that hasn't happened yet.";
    case "FUTURE_TIME": return "The times can't be later than now.";
    case "OUT_BEFORE_IN": return "The out time must be after the in time. For a night shift, tick \"Out time is next day\".";
    case "DUPLICATE_PENDING": return "You already have a request waiting for this day. Withdraw it first to send a new one.";
    case "NOTHING_TO_FIX": return "Enter the in time, the out time, or both.";
    default: return msg.endsWith(".") ? msg : `${msg}.`;
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatDate(s: string) {
  return `${Number(s.slice(8, 10))} ${MONTHS[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
}
export function formatRange(a: string, b: string) {
  return a === b ? formatDate(a) : `${formatDate(a)} to ${formatDate(b)}`;
}
export function formatTime(wall: string | null) {
  if (!wall) return null;
  const h = Number(wall.slice(11, 13)), m = wall.slice(14, 16);
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}
function describeTimes(kind: RegKind, inLocal: string | null, outLocal: string | null, halfDay: string, status: string | null) {
  const half = halfDay === "FIRST" ? " (first half)" : halfDay === "SECOND" ? " (second half)" : "";
  if (kind === "FIX_PUNCH") return [inLocal && `In ${formatTime(inLocal)}`, outLocal && `Out ${formatTime(outLocal)}`].filter(Boolean).join(" · ");
  if (kind === "EXEMPT") return `Count as present${status ? ` (was ${status.toLowerCase().replace(/_/g, " ")})` : ""}`;
  return `${REG_KIND_LABEL[kind]}${half}`;
}

/** Apply an APPROVED request inside a transaction: punch rows for FIX_PUNCH (and OD/WFH with times), recompute. */
export async function applyRegularisation(tx: Tx, regId: string) {
  const r = await tx.attendanceRegularisation.findUniqueOrThrow({ where: { id: regId } });
  const req = toEngineReq({ ...r, status: "APPROVED" });
  if (r.kind === "FIX_PUNCH" || r.kind === "ON_DUTY" || r.kind === "WFH") {
    const day = ymd(r.fromDate);
    const ids = await tx.employeeBiometricIdentity.findMany({ where: { tenantId: r.tenantId, employeeId: r.employeeId }, select: { ebioCode: true } });
    const raw = await tx.rawPunch.findMany({
      where: {
        // Only the day's own punches (the engine matches sides by clock time), plus the next morning up to a few hours
        // after the requested out time when the out is on the next day (night shift).
        tenantId: r.tenantId, isIllegal: false,
        punchLocal: { gte: dbDate(day), lt: r.requestedOutLocal && ymd(r.requestedOutLocal) > day ? new Date(r.requestedOutLocal.getTime() + 4 * 3600_000) : dbDate(addDays(day, 1)) },
        OR: [{ employeeId: r.employeeId }, ...(ids.length ? [{ ebioCode: { in: ids.map((i) => i.ebioCode) } }] : [])],
      },
      select: { id: true, punchLocal: true, direction: true, source: true },
    });
    const punches: PunchIn[] = raw.map((p) => ({ id: p.id, local: dateToWall(p.punchLocal), direction: p.direction, source: p.source === "MOBILE" ? "MOBILE" : "DEVICE" }));
    const applied = applyApprovedRegularisation(req, punches);
    for (const m of applied.manualPunches) {
      await tx.manualPunch.create({ data: { tenantId: r.tenantId, employeeId: r.employeeId, punchLocal: wallDate(m.punchLocal), direction: m.direction, regularisationRequestId: r.id, createdById: r.decidedByUserId } });
    }
    for (const o of applied.overrides) {
      await tx.punchOverride.upsert({ where: { rawPunchId: o.rawPunchId }, create: { tenantId: r.tenantId, rawPunchId: o.rawPunchId, ignore: o.ignore, directionOverride: o.directionOverride, regularisationRequestId: r.id }, update: { ignore: o.ignore, directionOverride: o.directionOverride, regularisationRequestId: r.id } });
    }
  }
  const dates: string[] = [];
  for (let d = ymd(r.fromDate); d <= ymd(r.toDate); d = addDays(d, 1)) dates.push(d);
  await enqueueRecompute(r.tenantId, r.employeeId, dates, "REGULARISATION", tx);
  await tx.attendanceRecomputeJob.updateMany({ where: { tenantId: r.tenantId, employeeId: r.employeeId, attendanceDate: { in: dates.map(dbDate) } }, data: { notBefore: new Date() } });
}

/** Undo the punch rows of a request (withdrawn after approval by HR, or reversed). */
async function unapplyRegularisation(tx: Tx, r: { id: string; tenantId: string; employeeId: string; fromDate: Date; toDate: Date }) {
  await tx.manualPunch.deleteMany({ where: { tenantId: r.tenantId, regularisationRequestId: r.id } });
  await tx.punchOverride.deleteMany({ where: { tenantId: r.tenantId, regularisationRequestId: r.id } });
  const dates: string[] = [];
  for (let d = ymd(r.fromDate); d <= ymd(r.toDate); d = addDays(d, 1)) dates.push(d);
  await enqueueRecompute(r.tenantId, r.employeeId, dates, "REGULARISATION", tx);
  await tx.attendanceRecomputeJob.updateMany({ where: { tenantId: r.tenantId, employeeId: r.employeeId, attendanceDate: { in: dates.map(dbDate) } }, data: { notBefore: new Date() } });
}

/** Called from approval-hooks when the REGULARISATION approval reaches APPROVED or REJECTED. */
export async function onRegularisationDecided(tx: Tx, entityId: string, status: "APPROVED" | "REJECTED", decidedByUserId: string, comment?: string) {
  const r = await tx.attendanceRegularisation.findUnique({ where: { id: entityId } });
  if (!r || r.status !== "PENDING") return;
  await tx.attendanceRegularisation.update({ where: { id: r.id }, data: { status, decidedAt: new Date(), decidedByUserId, decisionComment: comment ?? null } });
  if (status === "APPROVED") await applyRegularisation(tx, r.id);
}

/** Withdraw your own pending request (or HR reverses an applied one). */
export async function withdrawRegularisation(ctx: AppContext, input: { id: string }): Promise<Result<{ id: string }>> {
  const tenantId = ctx.tenant.id;
  const r = await prisma.attendanceRegularisation.findFirst({ where: { id: input.id, tenantId } });
  if (!r) return fail(404, NOT_FOUND);
  const own = r.employeeId === ctx.actor.employeeId;
  const hr = can(ctx.roles, "attendance.manage");
  if (!own && !hr) return fail(403, NO_ACCESS);
  if (r.status === "WITHDRAWN" || r.status === "REJECTED") return ok({ id: r.id }, "This request is already closed.");
  if (r.status === "APPROVED" && !hr) return fail(409, "This request is already approved. Ask HR if it needs to be reversed.");
  const locked = await prisma.attendancePeriodLock.findFirst({ where: { tenantId, status: "LOCKED", periodStart: { lte: r.toDate }, periodEnd: { gte: r.fromDate } } });
  if (locked && r.status === "APPROVED") return fail(409, "This month is locked for payroll. Reopen it first.");
  await prisma.$transaction(async (tx) => {
    await tx.attendanceRegularisation.update({ where: { id: r.id }, data: { status: "WITHDRAWN", decidedAt: new Date(), decidedByUserId: ctx.user.id } });
    if (r.approvalRequestId) {
      await tx.approvalRequest.updateMany({ where: { id: r.approvalRequestId, tenantId, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: new Date() } });
      await tx.approvalStep.updateMany({ where: { requestId: r.approvalRequestId, tenantId, status: "WAITING" }, data: { status: "SKIPPED", decidedAt: new Date() } });
    }
    if (r.status === "APPROVED") await unapplyRegularisation(tx, r);
  });
  await audit(ctx, "attendance.regularisation.withdraw", "AttendanceRegularisation", r.id, { before: { status: r.status }, after: { status: "WITHDRAWN" } });
  if (r.status === "APPROVED") await drainSoon(tenantId);
  return ok({ id: r.id }, r.status === "APPROVED" ? "Reversed. The day is recalculated." : "Withdrawn.");
}

export type RegularisationRow = {
  id: string; employee: { id: string; fullName: string; code: string; photoUrl: string | null } ; kind: RegKind; kindLabel: string;
  fromDate: string; toDate: string; halfDay: string; inTime: string | null; outTime: string | null; requestedStatus: string | null;
  reason: string; note: string | null; source: string; status: string; createdAt: Date; decidedAt: Date | null; decisionComment: string | null;
  approvalRequestId: string | null; waitingOn: string[];
};

/** Requests for one employee (self), a team (manager) or everyone (HR). */
export async function listRegularisations(
  ctx: AppContext, opts: { scope: "self" | "team" | "all"; status?: string; month?: string; employeeId?: string; take?: number },
): Promise<Result<RegularisationRow[]>> {
  const tenantId = ctx.tenant.id;
  let employeeIds: string[] | undefined;
  if (opts.scope === "self") {
    if (!ctx.actor.employeeId) return ok([]);
    employeeIds = [ctx.actor.employeeId];
  } else if (opts.scope === "team") {
    if (!can(ctx.roles, "attendance.team") && !can(ctx.roles, "attendance.all")) return fail(403, NO_ACCESS);
    employeeIds = can(ctx.roles, "attendance.all") && !ctx.actor.teamIds.size ? undefined : [...ctx.actor.teamIds];
  } else if (!can(ctx.roles, "attendance.all")) return fail(403, NO_ACCESS);
  if (opts.employeeId) employeeIds = employeeIds ? employeeIds.filter((x) => x === opts.employeeId) : [opts.employeeId];
  const where: Prisma.AttendanceRegularisationWhereInput = {
    tenantId,
    ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
    ...(opts.status && opts.status !== "ALL" ? { status: opts.status as never } : {}),
    ...(opts.month ? { fromDate: { gte: dbDate(`${opts.month}-01`), lt: dbDate(addDays(`${opts.month}-28`, 4).slice(0, 7) + "-01") } } : {}),
  };
  const rows = await prisma.attendanceRegularisation.findMany({ where, orderBy: [{ createdAt: "desc" }], take: opts.take ?? 100 });
  const emps = await prisma.employee.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.employeeId))] } }, select: { id: true, fullName: true, code: true, photoUrl: true } });
  const empBy = new Map(emps.map((e) => [e.id, e]));
  const apprIds = rows.map((r) => r.approvalRequestId).filter((x): x is string => !!x);
  const steps = apprIds.length
    ? await prisma.approvalStep.findMany({ where: { tenantId, requestId: { in: apprIds }, status: "WAITING" }, select: { requestId: true, approverEmployeeId: true, order: true, request: { select: { currentStepOrder: true } } } })
    : [];
  const approverIds = [...new Set(steps.map((s) => s.approverEmployeeId))];
  const approvers = approverIds.length ? await prisma.employee.findMany({ where: { id: { in: approverIds } }, select: { id: true, fullName: true, preferredName: true } }) : [];
  const nameBy = new Map(approvers.map((a) => [a.id, a.preferredName || a.fullName]));
  return ok(rows.map((r) => ({
    id: r.id, employee: empBy.get(r.employeeId) ?? { id: r.employeeId, fullName: "Unknown", code: "", photoUrl: null }, kind: r.kind as RegKind,
    kindLabel: REG_KIND_LABEL[r.kind as RegKind], fromDate: ymd(r.fromDate), toDate: ymd(r.toDate), halfDay: r.halfDay,
    inTime: r.requestedInLocal ? dateToWall(r.requestedInLocal) : null, outTime: r.requestedOutLocal ? dateToWall(r.requestedOutLocal) : null,
    requestedStatus: r.requestedStatus, reason: r.reason, note: r.note, source: r.source, status: r.status, createdAt: r.createdAt,
    decidedAt: r.decidedAt, decisionComment: r.decisionComment, approvalRequestId: r.approvalRequestId,
    waitingOn: steps.filter((s) => s.requestId === r.approvalRequestId && s.order === s.request.currentStepOrder).map((s) => nameBy.get(s.approverEmployeeId) ?? "Approver"),
  })));
}

/** Compute days whose recompute was just queued (after a mark, correction or approval), so screens show it. */
export async function drainSoon(tenantId: string) {
  const { processRecomputeQueue } = await import("./compute");
  await processRecomputeQueue({ tenantId, limit: 500 });
}
