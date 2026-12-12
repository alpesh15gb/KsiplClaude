// Apply, preview, withdraw, cancel and HR decisions for leave requests.
import "server-only";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { audit } from "@/lib/auth/session";
import { fail, ok, parse, type Result } from "@/lib/services/org-common";
import { buildChain, type ChainStep } from "./engine/chain";
import { computeDays, type DayResult } from "./engine/days";
import { addDays, eachDay, endOfMonth, fmtDate, fmtDays, fmtRange, fromISO, isISODate, startOfMonth, toISO, type ISODate } from "./engine/dates";
import { validateRequest, type ValidateResult } from "./engine/validate";
import type { Portion } from "./engine/types";
import { canViewLeaveOf, dayCalendar, employeeFacts, employeesFacts, isHr, num, today, type Db, type EmployeeFacts } from "./common";
import { availableFor, rebuildFor, yearOf, type BalanceCard } from "./balances";
import { applyLeaveDecision, cancelApprovedDays } from "./effects";
import { LEAVE_REQUEST_TYPES } from "./approval-hooks";

const iso = z.string().refine(isISODate, "Use a date like 2026-12-24.");
const portion = z.enum(["FULL", "FIRST_HALF", "SECOND_HALF"]);

export const applySchema = z.object({
  leaveTypeId: z.string().min(1, "Pick a leave type."),
  from: iso,
  to: iso,
  fromPortion: portion.default("FULL"),
  toPortion: portion.default("FULL"),
  reason: z.string().trim().max(500).optional().nullable(),
  documentIds: z.array(z.string()).max(5).default([]),
  employeeId: z.string().optional(),
  delegateEmployeeId: z.string().optional().nullable(),
  /** HR applying on someone's behalf can approve straight away */
  approveNow: z.boolean().default(false),
  /** Accept warnings HR may override (notice, back-dating) */
  override: z.boolean().default(false),
  excludeRequestId: z.string().optional(),
}).refine((v) => v.to >= v.from, { message: "The end date can't be before the start date.", path: ["to"] });

export type ApplyInput = z.input<typeof applySchema>;

export type ApproverView = { order: number; employeeId: string; name: string; role: ChainStep["role"] };

export type Preview = {
  employee: { id: string; name: string };
  type: { id: string; code: string; name: string; colour: string; isPaid: boolean; category: string };
  days: DayResult;
  validation: ValidateResult;
  balance: { before: number | null; after: number | null; tracks: boolean; card: BalanceCard | null };
  chain: ApproverView[];
  autoApprove: boolean;
  teamOff: { date: ISODate; names: string[] }[];
  summary: string;
  holidayId: string | null;
};

async function managerMap(tenantId: string, startId: string, db: Db) {
  const map = new Map<string, string | null>();
  let cur: string | null = startId;
  for (let i = 0; i < 4 && cur && !map.has(cur); i++) {
    const row: { reportingManagerId: string | null } | null = await db.employee.findFirst({ where: { tenantId, id: cur }, select: { reportingManagerId: true } });
    map.set(cur, row?.reportingManagerId ?? null);
    cur = row?.reportingManagerId ?? null;
  }
  return (id: string) => map.get(id) ?? null;
}

async function hrApproverIds(tenantId: string, db: Db): Promise<string[]> {
  const rows = await db.userRole.findMany({ where: { tenantId, role: "HR_ADMIN", user: { employeeId: { not: null } } }, select: { user: { select: { employeeId: true } } } });
  return [...new Set(rows.map((r) => r.user.employeeId!).filter(Boolean))];
}

/** If an approver is on approved leave today and named a delegate, route to the delegate. */
async function delegates(tenantId: string, ids: string[], on: ISODate, db: Db) {
  if (!ids.length) return () => null;
  const rows = await db.leaveRequest.findMany({
    where: { tenantId, employeeId: { in: ids }, status: { in: ["APPROVED", "PARTIALLY_CANCELLED"] }, kind: "APPLY", delegateEmployeeId: { not: null }, fromDate: { lte: fromISO(on) }, toDate: { gte: fromISO(on) } },
    select: { employeeId: true, delegateEmployeeId: true },
  });
  const m = new Map(rows.map((r) => [r.employeeId, r.delegateEmployeeId!]));
  return (id: string) => m.get(id) ?? null;
}

async function teamOffOn(tenantId: string, emp: EmployeeFacts, from: ISODate, to: ISODate, db: Db) {
  if (!emp.reportingManagerId) return [];
  const mates = await db.employee.findMany({ where: { tenantId, reportingManagerId: emp.reportingManagerId, id: { not: emp.id }, status: { in: ["ACTIVE", "ON_NOTICE"] } }, select: { id: true, fullName: true } });
  if (!mates.length) return [];
  const rows = await db.leaveRequestDay.findMany({
    where: { tenantId, employeeId: { in: mates.map((m) => m.id) }, status: "ACTIVE", countedDays: { gt: 0 }, date: { gte: fromISO(from), lte: fromISO(to) }, request: { status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] } } },
    select: { employeeId: true, date: true },
  });
  const name = new Map(mates.map((m) => [m.id, m.fullName.split(" ")[0]]));
  const by = new Map<ISODate, Set<string>>();
  for (const r of rows) {
    const d = toISO(r.date);
    if (!by.has(d)) by.set(d, new Set());
    by.get(d)!.add(name.get(r.employeeId)!);
  }
  return [...by.entries()].sort().map(([date, s]) => ({ date, names: [...s] }));
}

/** Work out days, rules, balance and approvers for a request without saving anything. */
export async function buildPreview(ctx: AppContext, input: z.output<typeof applySchema>, db: Db = prisma): Promise<Result<Preview>> {
  const T = ctx.tenant.id;
  const employeeId = input.employeeId ?? ctx.actor.employeeId;
  if (!employeeId) return fail(403, "Your login isn't linked to an employee record, so you can't apply for leave.");
  const onBehalf = employeeId !== ctx.actor.employeeId;
  if (onBehalf && !isHr(ctx)) return fail(403, "Only HR can apply leave for someone else.");
  const emp = await employeeFacts(T, employeeId, db);
  if (!emp) return fail(404, "We couldn't find that employee.");
  const year = yearOf(ctx, input.from);
  const { card, policy } = await availableFor(T, emp, input.leaveTypeId, year, ctx.tenant.leaveYearStartMonth, db);
  if (!policy) return fail(400, "No leave policy applies to this employee yet. HR can assign one in Leave settings.");
  const pi = policy.items.find((i) => i.type.id === input.leaveTypeId);
  if (!pi) return fail(400, "That leave type isn't part of this employee's leave policy.");
  const { rules, type } = pi;
  const t0 = today();

  const cal = await dayCalendar(T, emp, addDays(input.from, -10), addDays(input.to, 10), ctx.tenant.leaveYearStartMonth, db);
  const days = computeDays({ from: input.from, to: input.to, fromPortion: input.fromPortion as Portion, toPortion: input.toPortion as Portion, off: cal.off, sandwich: rules.sandwichRule, countsOffDays: rules.countsOffDays });

  const exclude = input.excludeRequestId ? { id: { not: input.excludeRequestId } } : {};
  const overlapRows = await db.leaveRequestDay.findMany({
    where: { tenantId: T, employeeId: emp.id, status: "ACTIVE", countedDays: { gt: 0 }, date: { gte: fromISO(input.from), lte: fromISO(input.to) }, request: { kind: "APPLY", status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] }, ...exclude } },
    include: { request: { select: { id: true, status: true, leaveType: { select: { name: true } } } } },
  });
  // Nearest working day either side, for clubbing rules.
  let before = addDays(input.from, -1);
  while (cal.off(before) && before > addDays(input.from, -10)) before = addDays(before, -1);
  let after = addDays(input.to, 1);
  while (cal.off(after) && after < addDays(input.to, 10)) after = addDays(after, 1);
  const adjRows = await db.leaveRequestDay.findMany({
    where: { tenantId: T, employeeId: emp.id, status: "ACTIVE", countedDays: { gt: 0 }, date: { in: [fromISO(before), fromISO(after)] }, request: { kind: "APPLY", status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] }, ...exclude } },
    include: { request: { select: { leaveType: { select: { name: true } } } } },
  });
  const [requestsThisMonth, usedBefore, punches] = await Promise.all([
    db.leaveRequest.count({ where: { tenantId: T, employeeId: emp.id, leaveTypeId: type.id, kind: "APPLY", status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] }, fromDate: { gte: fromISO(startOfMonth(input.from)), lte: fromISO(endOfMonth(input.from)) }, ...exclude } }),
    db.leaveRequest.count({ where: { tenantId: T, employeeId: emp.id, leaveTypeId: type.id, kind: "APPLY", status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] }, ...exclude } }),
    db.rawPunch.findMany({ where: { tenantId: T, employeeId: emp.id, punchLocal: { gte: fromISO(input.from), lt: fromISO(addDays(input.to, 1)) } }, select: { punchLocal: true }, take: 200 }),
  ]);
  const punchedDates = [...new Set(punches.map((p) => toISO(p.punchLocal)))];

  let optionalHoliday: ValidateResult extends never ? never : { listed: boolean; picked: number; quota: number; name?: string } | undefined;
  let holidayId: string | null = null;
  if (type.category === "OPTIONAL_HOLIDAY") {
    const h = cal.optional.get(input.from);
    holidayId = h?.id ?? null;
    optionalHoliday = { listed: !!h, picked: (card?.used ?? 0), quota: card?.quota ?? rules.optionalQuota ?? 2, name: h?.name };
  }

  const balanceAvail = card && card.tracksBalance ? card.available ?? 0 : null;
  const lopType = policy.items.find((i) => i.type.category === "LOP");
  const validation = validateRequest({
    today: t0, type: { id: type.id, code: type.code, name: type.name, category: type.category, isPaid: type.isPaid }, rules, employee: emp,
    from: input.from, to: input.to, fromPortion: input.fromPortion as Portion, toPortion: input.toPortion as Portion, days,
    reason: input.reason ?? null, hasDocument: input.documentIds.length > 0,
    balance: balanceAvail === null || type.category === "OPTIONAL_HOLIDAY" ? null : { available: balanceAvail },
    upcomingCredit: card?.next ?? null,
    overlaps: overlapRows.map((r) => ({ requestId: r.request.id, date: toISO(r.date), portion: r.portion as Portion, typeName: r.request.leaveType.name, status: r.request.status })),
    adjacent: adjRows.map((r) => ({ side: toISO(r.date) < input.from ? "before" as const : "after" as const, date: toISO(r.date), leaveTypeId: r.leaveTypeId, typeName: r.request.leaveType.name })),
    requestsThisMonth, usedBefore, punchedDates, optionalHoliday,
    hrOverride: isHr(ctx) && (onBehalf || input.override), lopTypeAvailable: !!lopType,
  });

  // Approvers
  const managerOf = await managerMap(T, emp.id, db);
  const hrIds = rules.hrApproves ? await hrApproverIds(T, db) : [];
  const firstTwo = [managerOf(emp.id), emp.reportingManagerId ? managerOf(emp.reportingManagerId) : null].filter(Boolean) as string[];
  const delegateOf = await delegates(T, firstTwo, t0, db);
  const chain = buildChain({ requesterId: emp.id, managerOf, days: days.total, longLeaveThreshold: rules.longLeaveThresholdDays, hrApproves: rules.hrApproves, hrApproverIds: hrIds, delegateOf });
  const names = await employeesFacts(T, chain.map((c) => c.approverEmployeeId), db);
  const teamOff = await teamOffOn(T, emp, input.from, input.to, db);

  const before_ = balanceAvail;
  const summary = `${fmtDays(days.total)} of ${type.name}, ${fmtRange(input.from, input.to)}`;
  return ok({
    employee: { id: emp.id, name: emp.fullName },
    type: { id: type.id, code: type.code, name: type.name, colour: type.colour, isPaid: type.isPaid, category: type.category },
    days, validation,
    balance: { before: before_, after: validation.balanceAfter, tracks: !!card?.tracksBalance, card },
    chain: chain.map((c) => ({ order: c.order, employeeId: c.approverEmployeeId, name: names.get(c.approverEmployeeId)?.fullName ?? "Approver", role: c.role })),
    autoApprove: chain.length === 0,
    teamOff, summary, holidayId,
  });
}

export async function previewLeave(ctx: AppContext, input: ApplyInput): Promise<Result<Preview>> {
  const p = parse(applySchema, input);
  if (!p.ok) return p;
  return buildPreview(ctx, p.data);
}

export type ApplyResult = { id: string; status: string; days: number; message: string };

export async function applyLeave(ctx: AppContext, input: ApplyInput): Promise<Result<ApplyResult>> {
  const p = parse(applySchema, input);
  if (!p.ok) return p;
  const data = p.data;
  const T = ctx.tenant.id;
  const pre = await buildPreview(ctx, data);
  if (!pre.ok) return pre;
  const v = pre.data.validation;
  const hr = isHr(ctx);
  const blocking = v.errors.filter((e) => !(e.overridable && hr && (data.override || data.approveNow || data.employeeId)));
  if (blocking.length) return fail(400, blocking[0].message, Object.fromEntries(blocking.filter((e) => e.field).map((e) => [e.field!, [e.message]])));
  if (pre.data.days.total <= 0) return fail(400, "These dates have no working days to take leave on.");
  const emp = pre.data.employee;
  const onBehalf = emp.id !== ctx.actor.employeeId;
  const direct = pre.data.autoApprove || (hr && onBehalf && data.approveNow);
  const start = ctx.tenant.leaveYearStartMonth;

  const created = await prisma.$transaction(async (tx) => {
    const req = await tx.leaveRequest.create({
      data: {
        tenantId: T, employeeId: emp.id, leaveTypeId: data.leaveTypeId, kind: "APPLY", fromDate: fromISO(data.from), toDate: fromISO(data.to),
        fromPortion: data.fromPortion, toPortion: data.toPortion, days: pre.data.days.total, status: "PENDING", reason: data.reason || null,
        documentIds: data.documentIds, docDueDate: v.docRequired && !data.documentIds.length && v.docDueDate ? fromISO(v.docDueDate) : null,
        appliedByUserId: ctx.user.id, appliedByHr: onBehalf, delegateEmployeeId: data.delegateEmployeeId || null, holidayId: pre.data.holidayId,
        dayRows: {
          create: pre.data.days.lines.map((l) => ({
            tenantId: T, employeeId: emp.id, leaveTypeId: data.leaveTypeId, date: fromISO(l.date), portion: l.portion, countedDays: l.countedDays,
            isSandwich: l.isSandwich, isOff: l.isOff, leaveYear: yearOf(ctx, l.date),
          })),
        },
      },
    });
    if (pre.data.holidayId) {
      await tx.optionalHolidayChoice.upsert({
        where: { employeeId_holidayId: { employeeId: emp.id, holidayId: pre.data.holidayId } },
        create: { tenantId: T, employeeId: emp.id, holidayId: pre.data.holidayId, leaveRequestId: req.id },
        update: { status: "PICKED", leaveRequestId: req.id },
      });
    }
    let approvalId: string | null = null;
    if (!direct) {
      const teamLine = pre.data.teamOff.length ? `${new Set(pre.data.teamOff.flatMap((t) => t.names)).size} of the team also off` : "No one else in the team is off";
      const bal = pre.data.balance.after !== null ? `${fmtDays(pre.data.balance.after)} left after this` : pre.data.type.isPaid ? "" : "Unpaid";
      const appr = await tx.approvalRequest.create({
        data: {
          tenantId: T, module: "leave", requestType: LEAVE_REQUEST_TYPES.LEAVE, entityType: "LeaveRequest", entityId: req.id, requesterEmployeeId: emp.id,
          chainSnapshot: { steps: pre.data.chain } as unknown as Prisma.InputJsonValue,
          summary: {
            title: `${pre.data.type.name} · ${fmtDays(pre.data.days.total)}`,
            when: fmtRange(data.from, data.to, true) + (data.fromPortion !== "FULL" || data.toPortion !== "FULL" ? " (half day)" : ""),
            where: [bal, teamLine].filter(Boolean).join(" · "),
            reason: data.reason || null,
            leaveType: pre.data.type.code,
            colour: pre.data.type.colour,
            days: pre.data.days.total,
            from: data.from, to: data.to,
          },
        },
      });
      await tx.approvalStep.createMany({ data: pre.data.chain.map((c) => ({ tenantId: T, requestId: appr.id, order: c.order, approverEmployeeId: c.employeeId, source: "RULE" as const })) });
      approvalId = appr.id;
      await tx.leaveRequest.update({ where: { id: req.id }, data: { approvalRequestId: appr.id } });
    }
    await rebuildFor(tx, T, emp.id, pre.data.days.lines.map((l) => ({ leaveTypeId: data.leaveTypeId, leaveYear: yearOf(ctx, l.date) })));
    if (direct) await applyLeaveDecision(tx, T, req.id, "APPROVED", ctx.user.id, onBehalf ? "Approved by HR while applying" : "No approver above you, so this is approved automatically");
    return { id: req.id, approvalId };
  });
  void start;
  await audit(ctx, onBehalf ? "leave.apply_on_behalf" : "leave.apply", "LeaveRequest", created.id, {
    after: { employeeId: emp.id, type: pre.data.type.code, from: data.from, to: data.to, days: pre.data.days.total, approved: direct, warnings: v.warnings.map((w) => w.code) },
    reason: data.reason || undefined,
  });
  const first = pre.data.chain.filter((c) => c.order === 1).map((c) => c.name.split(" ")[0]);
  const message = direct
    ? onBehalf ? `Leave added and approved for ${emp.name.split(" ")[0]}.` : "Leave approved. Your balance is updated."
    : `Sent to ${first.join(" or ")} for approval.`;
  return ok({ id: created.id, status: direct ? "APPROVED" : "PENDING", days: pre.data.days.total, message }, message);
}

// ─── Read ───────────────────────────────────────────────────────────────────

export type RequestView = {
  id: string; kind: string; status: string; employee: { id: string; name: string; code: string; photoUrl: string | null; designation: string | null };
  type: { id: string; code: string; name: string; colour: string; isPaid: boolean; category: string };
  from: ISODate; to: ISODate; fromPortion: string; toPortion: string; days: number; reason: string | null;
  appliedOn: string; appliedByHr: boolean; decidedAt: string | null; decisionComment: string | null; docDueDate: ISODate | null; documentIds: string[];
  dayLines: { date: ISODate; portion: string; countedDays: number; isOff: boolean; isSandwich: boolean; status: string; approved: boolean }[];
  approval: { id: string; status: string; steps: { order: number; approverId: string; name: string; status: string; decidedAt: string | null; comment: string | null }[] } | null;
  parentId: string | null; children: { id: string; status: string; days: number; createdAt: string }[];
  canWithdraw: boolean; canCancel: boolean; canDecide: boolean; cancellableDates: ISODate[];
  label: string;
};

const reqInclude = {
  leaveType: true, dayRows: { orderBy: { date: "asc" } }, children: { select: { id: true, status: true, days: true, createdAt: true } },
} satisfies Prisma.LeaveRequestInclude;
type ReqRow = Prisma.LeaveRequestGetPayload<{ include: typeof reqInclude }>;

async function toViews(ctx: AppContext, rows: ReqRow[]): Promise<RequestView[]> {
  const T = ctx.tenant.id;
  const emps = await employeesFacts(T, [...new Set(rows.map((r) => r.employeeId))]);
  const apprIds = rows.map((r) => r.approvalRequestId).filter(Boolean) as string[];
  const apprs = apprIds.length ? await prisma.approvalRequest.findMany({ where: { tenantId: T, id: { in: apprIds } }, include: { steps: { orderBy: { order: "asc" } } } }) : [];
  const approverNames = await employeesFacts(T, [...new Set(apprs.flatMap((a) => a.steps.map((s) => s.approverEmployeeId)))]);
  const me = ctx.actor.employeeId;
  return rows.map((r) => {
    const e = emps.get(r.employeeId);
    const a = apprs.find((x) => x.id === r.approvalRequestId) ?? null;
    const activeDays = r.dayRows.filter((d) => d.status === "ACTIVE" && num(d.countedDays) > 0);
    const mine = r.employeeId === me;
    const hr = isHr(ctx);
    const approvedish = r.status === "APPROVED" || r.status === "PARTIALLY_CANCELLED";
    const pendingCancel = r.children.some((c) => c.status === "PENDING");
    const canDecide = r.status === "PENDING" && !!a && a.status === "PENDING" && (a.steps.some((s) => s.order === a.currentStepOrder && s.status === "WAITING" && s.approverEmployeeId === me) || (hr && !mine));
    return {
      id: r.id, kind: r.kind, status: r.status,
      employee: { id: r.employeeId, name: e?.fullName ?? "Employee", code: e?.code ?? "", photoUrl: e?.photoUrl ?? null, designation: e?.designation ?? null },
      type: { id: r.leaveType.id, code: r.leaveType.code, name: r.leaveType.name, colour: r.leaveType.colour, isPaid: r.leaveType.isPaid, category: r.leaveType.category },
      from: toISO(r.fromDate), to: toISO(r.toDate), fromPortion: r.fromPortion, toPortion: r.toPortion, days: num(r.days), reason: r.reason,
      appliedOn: r.createdAt.toISOString(), appliedByHr: r.appliedByHr, decidedAt: r.decidedAt?.toISOString() ?? null, decisionComment: r.decisionComment,
      docDueDate: r.docDueDate ? toISO(r.docDueDate) : null, documentIds: r.documentIds,
      dayLines: r.dayRows.map((d) => ({ date: toISO(d.date), portion: d.portion, countedDays: num(d.countedDays), isOff: d.isOff, isSandwich: d.isSandwich, status: d.status, approved: d.approved })),
      approval: a ? { id: a.id, status: a.status, steps: a.steps.map((s) => ({ order: s.order, approverId: s.approverEmployeeId, name: approverNames.get(s.approverEmployeeId)?.fullName ?? "Approver", status: s.status, decidedAt: s.decidedAt?.toISOString() ?? null, comment: s.comment })) } : null,
      parentId: r.parentRequestId, children: r.children.map((c) => ({ id: c.id, status: c.status, days: num(c.days), createdAt: c.createdAt.toISOString() })),
      canWithdraw: r.status === "PENDING" && (mine || hr) && r.kind === "APPLY",
      canCancel: approvedish && r.kind === "APPLY" && (mine || hr) && !pendingCancel && activeDays.length > 0,
      canDecide,
      cancellableDates: approvedish ? activeDays.map((d) => toISO(d.date)) : [],
      label: `${fmtDays(num(r.days))} ${r.leaveType.name}`,
    };
  });
}

export async function getRequest(ctx: AppContext, id: string): Promise<Result<RequestView>> {
  const r = await prisma.leaveRequest.findFirst({ where: { tenantId: ctx.tenant.id, id }, include: reqInclude });
  if (!r) return fail(404, "We couldn't find that leave request.");
  const isApprover = r.approvalRequestId ? await prisma.approvalStep.count({ where: { tenantId: ctx.tenant.id, requestId: r.approvalRequestId, approverEmployeeId: ctx.actor.employeeId ?? "-" } }) : 0;
  if (!canViewLeaveOf(ctx, r.employeeId) && !isApprover) return fail(403, "You can only see leave for yourself and your team.");
  return ok((await toViews(ctx, [r]))[0]);
}

const listSchema = z.object({
  scope: z.enum(["mine", "team", "all", "approvals"]).default("mine"),
  status: z.enum(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED", "PARTIALLY_CANCELLED", "ACTIVE", "ANY"]).default("ANY"),
  employeeId: z.string().optional(),
  from: iso.optional(),
  to: iso.optional(),
  leaveTypeId: z.string().optional(),
  q: z.string().trim().max(80).optional(),
  take: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().optional(),
});
export type ListInput = z.input<typeof listSchema>;

export async function listRequests(ctx: AppContext, input: ListInput = {}): Promise<Result<{ items: RequestView[]; nextCursor: string | null; counts: { pending: number } }>> {
  const p = parse(listSchema, input);
  if (!p.ok) return p;
  const f = p.data;
  const T = ctx.tenant.id;
  const where: Prisma.LeaveRequestWhereInput = { tenantId: T };
  if (f.scope === "mine") {
    if (!ctx.actor.employeeId) return ok({ items: [], nextCursor: null, counts: { pending: 0 } });
    where.employeeId = ctx.actor.employeeId;
  } else if (f.scope === "team") {
    const ids = [...ctx.actor.teamIds];
    if (!ids.length && !isHr(ctx)) return ok({ items: [], nextCursor: null, counts: { pending: 0 } });
    where.employeeId = { in: ids };
  } else if (f.scope === "all") {
    if (!canViewLeaveOf(ctx, "__all__") && !isHr(ctx)) return fail(403, "You can see company-wide leave only with HR access.");
  } else {
    const me = ctx.actor.employeeId;
    const steps = me ? await prisma.approvalStep.findMany({ where: { tenantId: T, approverEmployeeId: me, status: "WAITING", request: { module: "leave", status: "PENDING" } }, select: { requestId: true, order: true, request: { select: { currentStepOrder: true, entityType: true, entityId: true } } } }) : [];
    const ids = steps.filter((s) => s.order === s.request.currentStepOrder && s.request.entityType === "LeaveRequest").map((s) => s.request.entityId);
    where.id = { in: ids };
    where.status = "PENDING";
  }
  if (f.employeeId) {
    if (!canViewLeaveOf(ctx, f.employeeId)) return fail(403, "You can only see leave for yourself and your team.");
    where.employeeId = f.employeeId;
  }
  if (f.status === "ACTIVE") where.status = { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] };
  else if (f.status !== "ANY") where.status = f.status;
  if (f.from) where.toDate = { gte: fromISO(f.from) };
  if (f.to) where.fromDate = { lte: fromISO(f.to) };
  if (f.leaveTypeId) where.leaveTypeId = f.leaveTypeId;
  if (f.q) {
    const emps = await prisma.employee.findMany({ where: { tenantId: T, OR: [{ fullName: { contains: f.q, mode: "insensitive" } }, { code: { contains: f.q, mode: "insensitive" } }] }, select: { id: true }, take: 200 });
    where.AND = [{ employeeId: { in: emps.map((e) => e.id) } }];
  }
  const rows = await prisma.leaveRequest.findMany({ where, include: reqInclude, orderBy: [{ fromDate: "desc" }, { id: "desc" }], take: f.take + 1, ...(f.cursor ? { cursor: { id: f.cursor }, skip: 1 } : {}) });
  const more = rows.length > f.take;
  const page = rows.slice(0, f.take);
  const pending = await prisma.leaveRequest.count({ where: { ...where, status: "PENDING", id: where.id } });
  return ok({ items: await toViews(ctx, page), nextCursor: more ? page.at(-1)!.id : null, counts: { pending } });
}

// ─── Withdraw / cancel ──────────────────────────────────────────────────────

export async function withdrawLeave(ctx: AppContext, id: string, reason?: string): Promise<Result<{ id: string }>> {
  const T = ctx.tenant.id;
  const r = await prisma.leaveRequest.findFirst({ where: { tenantId: T, id }, include: { dayRows: true } });
  if (!r) return fail(404, "We couldn't find that leave request.");
  if (r.employeeId !== ctx.actor.employeeId && !isHr(ctx)) return fail(403, "You can only withdraw your own requests.");
  if (r.status !== "PENDING") return fail(409, "This request was already decided, so it can't be withdrawn. You can cancel it instead.");
  await prisma.$transaction(async (tx) => {
    await tx.leaveRequest.update({ where: { id: r.id }, data: { status: "WITHDRAWN", decisionComment: reason || null, decidedAt: new Date() } });
    await tx.leaveRequestDay.updateMany({ where: { leaveRequestId: r.id }, data: { status: "CANCELLED" } });
    if (r.approvalRequestId) {
      await tx.approvalRequest.updateMany({ where: { id: r.approvalRequestId, tenantId: T, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: new Date() } });
      await tx.approvalStep.updateMany({ where: { requestId: r.approvalRequestId, tenantId: T, status: "WAITING" }, data: { status: "SKIPPED", decidedAt: new Date() } });
    }
    if (r.holidayId) await tx.optionalHolidayChoice.updateMany({ where: { tenantId: T, employeeId: r.employeeId, holidayId: r.holidayId }, data: { status: "CANCELLED" } });
    if (r.kind === "APPLY") await rebuildFor(tx, T, r.employeeId, r.dayRows.map((d) => ({ leaveTypeId: d.leaveTypeId, leaveYear: d.leaveYear })));
  });
  await audit(ctx, "leave.withdraw", "LeaveRequest", r.id, { before: { status: "PENDING" }, after: { status: "WITHDRAWN" }, reason });
  return ok({ id: r.id }, r.kind === "CANCEL" ? "Cancellation request withdrawn. Your leave stays as approved." : "Request withdrawn.");
}

const cancelSchema = z.object({ dates: z.array(iso).optional(), reason: z.string().trim().max(500).optional() });

export async function cancelLeave(ctx: AppContext, id: string, input: z.input<typeof cancelSchema> = {}): Promise<Result<{ id: string; status: string; needsApproval: boolean }>> {
  const p = parse(cancelSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const r = await prisma.leaveRequest.findFirst({ where: { tenantId: T, id }, include: { dayRows: true, children: true, leaveType: true } });
  if (!r) return fail(404, "We couldn't find that leave request.");
  const mine = r.employeeId === ctx.actor.employeeId;
  const hr = isHr(ctx);
  if (!mine && !hr) return fail(403, "You can only cancel your own leave.");
  if (r.status === "PENDING") return withdrawLeave(ctx, id, p.data.reason).then((x) => (x.ok ? ok({ id, status: "WITHDRAWN", needsApproval: false }, x.message) : x));
  if (r.status !== "APPROVED" && r.status !== "PARTIALLY_CANCELLED") return fail(409, "Only approved leave can be cancelled.");
  if (r.children.some((c) => c.status === "PENDING")) return fail(409, "There's already a cancellation waiting for approval on this leave.");
  const active = r.dayRows.filter((d) => d.status === "ACTIVE");
  const activeDates = new Set(active.map((d) => toISO(d.date)));
  const dates = (p.data.dates?.length ? p.data.dates : [...activeDates]).filter((d) => activeDates.has(d));
  if (!dates.length) return fail(400, "Pick at least one day that's still on this leave.");
  const t0 = today();
  const setting = await prisma.leaveSetting.findUnique({ where: { tenantId: T } });
  const startedOrPast = dates.some((d) => d <= t0);
  const needsApproval = !hr && (startedOrPast || !!setting?.cancelApprovedNeedsApproval);

  if (!needsApproval) {
    await prisma.$transaction((tx) => cancelApprovedDays(tx, T, r.id, dates, ctx.user.id, p.data.reason || (hr && !mine ? "Cancelled by HR" : "Cancelled by employee")));
    await audit(ctx, "leave.cancel", "LeaveRequest", r.id, { after: { dates }, reason: p.data.reason });
    return ok({ id: r.id, status: "CANCELLED", needsApproval: false }, `${dates.length === 1 ? "That day is" : `${dates.length} days are`} cancelled and back in your balance.`);
  }
  const emp = await employeeFacts(T, r.employeeId);
  if (!emp) return fail(404, "We couldn't find that employee.");
  const managerOf = await managerMap(T, emp.id, prisma);
  const chain = buildChain({ requesterId: emp.id, managerOf, days: 0, longLeaveThreshold: null, hrApproves: false, hrApproverIds: [] });
  const lines = active.filter((d) => dates.includes(toISO(d.date)));
  const days = lines.reduce((a, d) => a + num(d.countedDays), 0);
  const childId = await prisma.$transaction(async (tx) => {
    const child = await tx.leaveRequest.create({
      data: {
        tenantId: T, employeeId: r.employeeId, leaveTypeId: r.leaveTypeId, kind: "CANCEL", parentRequestId: r.id, fromDate: fromISO(dates.slice().sort()[0]),
        toDate: fromISO(dates.slice().sort().at(-1)!), fromPortion: "FULL", toPortion: "FULL", days, status: "PENDING", reason: p.data.reason || null, appliedByUserId: ctx.user.id,
        dayRows: { create: lines.map((d) => ({ tenantId: T, employeeId: d.employeeId, leaveTypeId: d.leaveTypeId, date: d.date, portion: d.portion, countedDays: d.countedDays, isOff: d.isOff, isSandwich: d.isSandwich, leaveYear: d.leaveYear })) },
      },
    });
    if (!chain.length) {
      await applyLeaveDecision(tx, T, child.id, "APPROVED", ctx.user.id, "No approver above you");
      return child.id;
    }
    const appr = await tx.approvalRequest.create({
      data: {
        tenantId: T, module: "leave", requestType: LEAVE_REQUEST_TYPES.LEAVE_CANCEL, entityType: "LeaveRequest", entityId: child.id, requesterEmployeeId: r.employeeId,
        chainSnapshot: { steps: chain } as unknown as Prisma.InputJsonValue,
        summary: { title: `Cancel ${r.leaveType.name} · ${fmtDays(days)}`, when: dates.length === 1 ? fmtDate(dates[0]) : fmtRange(dates.slice().sort()[0], dates.slice().sort().at(-1)!, true), where: "Days go back to their balance if you approve", reason: p.data.reason || null },
      },
    });
    await tx.approvalStep.createMany({ data: chain.map((c) => ({ tenantId: T, requestId: appr.id, order: c.order, approverEmployeeId: c.approverEmployeeId, source: "RULE" as const })) });
    await tx.leaveRequest.update({ where: { id: child.id }, data: { approvalRequestId: appr.id } });
    return child.id;
  });
  await audit(ctx, "leave.cancel_request", "LeaveRequest", childId, { after: { parent: r.id, dates }, reason: p.data.reason });
  return ok({ id: childId, status: chain.length ? "PENDING" : "APPROVED", needsApproval: chain.length > 0 }, chain.length ? "Some of these days have already started, so your manager needs to approve the cancellation." : "Cancelled.");
}

// ─── HR decision ────────────────────────────────────────────────────────────

const hrDecideSchema = z.object({ decision: z.enum(["APPROVE", "REJECT"]), comment: z.string().trim().max(500).optional() });

/** HR can decide any pending leave directly, e.g. when the manager is away. */
export async function hrDecide(ctx: AppContext, id: string, input: z.input<typeof hrDecideSchema>): Promise<Result<{ id: string; status: string }>> {
  if (!isHr(ctx)) return fail(403, "Only HR can decide on someone else's behalf.");
  const p = parse(hrDecideSchema, input);
  if (!p.ok) return p;
  if (p.data.decision === "REJECT" && !p.data.comment) return fail(400, "Add a short reason so they know why.", { comment: ["Add a reason."] });
  const T = ctx.tenant.id;
  const r = await prisma.leaveRequest.findFirst({ where: { tenantId: T, id } });
  if (!r) return fail(404, "We couldn't find that leave request.");
  if (r.employeeId === ctx.actor.employeeId) return fail(403, "You can't decide your own leave.");
  if (r.status !== "PENDING") return fail(409, "This request was already decided. Refresh to see the latest.");
  const status = p.data.decision === "APPROVE" ? "APPROVED" as const : "REJECTED" as const;
  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      if (r.approvalRequestId) {
        const res = await tx.approvalRequest.updateMany({ where: { id: r.approvalRequestId, tenantId: T, status: "PENDING" }, data: { status, decidedAt: now } });
        if (res.count !== 1) throw new Error("ALREADY");
        await tx.approvalStep.updateMany({ where: { requestId: r.approvalRequestId, tenantId: T, status: "WAITING" }, data: { status: "SKIPPED", decidedAt: now } });
        if (ctx.actor.employeeId) {
          const appr = await tx.approvalRequest.findUnique({ where: { id: r.approvalRequestId }, select: { currentStepOrder: true } });
          await tx.approvalStep.create({ data: { tenantId: T, requestId: r.approvalRequestId, order: appr?.currentStepOrder ?? 1, approverEmployeeId: ctx.actor.employeeId, actedByUserId: ctx.user.id, source: "GRANT", status, decidedAt: now, comment: p.data.comment || "Decided by HR" } });
        }
      }
      await applyLeaveDecision(tx, T, r.id, status, ctx.user.id, p.data.comment || "Decided by HR");
    });
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY") return fail(409, "This request was already decided. Refresh to see the latest.");
    if (e instanceof Error && e.message.startsWith("Not enough comp-off")) return fail(409, e.message);
    throw e;
  }
  await audit(ctx, p.data.decision === "APPROVE" ? "leave.hr_approve" : "leave.hr_reject", "LeaveRequest", r.id, { before: { status: "PENDING" }, after: { status }, reason: p.data.comment });
  return ok({ id: r.id, status }, status === "APPROVED" ? "Approved." : "Rejected. They'll see your reason.");
}

export { eachDay };
