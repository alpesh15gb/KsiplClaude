// HR tools: policies and settings, balance adjustments, the HR balance list, comp-off claims and year-end.
import "server-only";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { fail, NO_ACCESS, ok, parse, type Result } from "@/lib/services/org-common";
import { closingOf } from "./engine/balance";
import { compOffCreditFor, compOffExpiry } from "./engine/compoff";
import { describeRule, pickPolicy } from "./engine/assignment";
import { addDays, fmtDate, fromISO, isISODate, leaveYearRange, toISO, type ISODate } from "./engine/dates";
import { tracksBalance } from "./engine/defaults";
import { proposeYearEnd } from "./engine/yearend";
import type { PolicyRules } from "./engine/types";
import { allActiveFacts, currentLeaveYear, dayCalendar, employeeFacts, employeesFacts, isHr, leaveSetting, loadAssignmentRules, policyFor, rulesFromItem, today } from "./common";
import { balancesFor, postLedger, rebuildBalance, type BalanceCard } from "./balances";
import { applyCompOffDecision } from "./effects";

const canRead = (ctx: AppContext) => isHr(ctx) || can(ctx.roles, "leave.all");

// ─── Policies ───────────────────────────────────────────────────────────────

export type PolicyView = {
  id: string; name: string; status: string; version: number; appliesTo: number;
  items: { id: string; leaveTypeId: string; code: string; name: string; colour: string; category: string; isPaid: boolean; rules: PolicyRules }[];
  assignments: { id: string; priority: number; label: string | null; text: string }[];
};

export async function listPolicies(ctx: AppContext): Promise<Result<{ policies: PolicyView[]; types: { id: string; code: string; name: string; colour: string; category: string; isPaid: boolean; description: string | null }[] }>> {
  if (!canRead(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const [policies, types, rules, emps, ets, brs, depts, grades] = await Promise.all([
    prisma.leavePolicy.findMany({ where: { tenantId: T }, include: { items: { include: { leaveType: true } }, assignments: true }, orderBy: { name: "asc" } }),
    prisma.leaveType.findMany({ where: { tenantId: T, deletedAt: null }, orderBy: { sortOrder: "asc" } }),
    loadAssignmentRules(T),
    allActiveFacts(T),
    prisma.employmentType.findMany({ where: { tenantId: T }, select: { id: true, name: true } }),
    prisma.branch.findMany({ where: { tenantId: T }, select: { id: true, name: true } }),
    prisma.department.findMany({ where: { tenantId: T }, select: { id: true, name: true } }),
    prisma.grade.findMany({ where: { tenantId: T }, select: { id: true, name: true } }).catch(() => [] as { id: string; name: string }[]),
  ]);
  const names = new Map<string, string>([...ets, ...brs, ...depts, ...grades].map((x) => [x.id, x.name]));
  const empNames = new Map(emps.map((e) => [e.id, e.fullName]));
  const on = today();
  const counts = new Map<string, number>();
  for (const e of emps) {
    const m = pickPolicy(rules, e, on);
    if (m) counts.set(m.policyId, (counts.get(m.policyId) ?? 0) + 1);
  }
  return ok({
    policies: policies.map((p) => ({
      id: p.id, name: p.name, status: p.status, version: p.version, appliesTo: counts.get(p.id) ?? 0,
      items: p.items.filter((i) => i.isActive).sort((a, b) => a.leaveType.sortOrder - b.leaveType.sortOrder).map((i) => ({ id: i.id, leaveTypeId: i.leaveTypeId, code: i.leaveType.code, name: i.leaveType.name, colour: i.leaveType.colour, category: i.leaveType.category, isPaid: i.leaveType.isPaid, rules: rulesFromItem(i) })),
      assignments: p.assignments.sort((a, b) => a.priority - b.priority).map((a) => {
        const r = rules.find((x) => x.id === a.id);
        return { id: a.id, priority: a.priority, label: a.label, text: r ? describeRule(r, (_k, id) => names.get(id) ?? empNames.get(id) ?? "—") : "Everyone" };
      }),
    })),
    types: types.map((t) => ({ id: t.id, code: t.code, name: t.name, colour: t.colour, category: t.category, isPaid: t.isPaid, description: t.description })),
  });
}

const n = z.coerce.number();
const ruleEdit = z.object({
  accrualDays: n.min(0).max(366).optional(),
  maxBalance: n.min(0).max(400).nullable().optional(),
  carryForwardMax: n.min(0).max(400).nullable().optional(),
  maxPerRequest: n.min(0.5).max(400).nullable().optional(),
  noticeDays: n.int().min(0).max(180).optional(),
  backdateDays: n.int().min(0).max(90).optional(),
  docRequiredAboveDays: n.min(0).max(60).nullable().optional(),
  halfDayAllowed: z.boolean().optional(),
  sandwichRule: z.boolean().optional(),
  allowedInProbation: z.boolean().optional(),
  encashYearly: z.boolean().optional(),
  encashOnExit: z.boolean().optional(),
  encashAboveDays: n.min(0).max(400).nullable().optional(),
  longLeaveThresholdDays: n.min(0).max(400).nullable().optional(),
  reasonRequired: z.boolean().optional(),
  expiryDays: n.int().min(1).max(365).nullable().optional(),
  optionalQuota: n.int().min(0).max(10).nullable().optional(),
});
const itemSchema = z.object({ itemId: z.string().min(1), rules: ruleEdit });

export async function updatePolicyItem(ctx: AppContext, input: z.input<typeof itemSchema>): Promise<Result<{ id: string }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(itemSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const item = await prisma.leavePolicyItem.findFirst({ where: { tenantId: T, id: p.data.itemId }, include: { leaveType: true } });
  if (!item) return fail(404, "We couldn't find that rule.");
  const before = rulesFromItem(item);
  const data = Object.fromEntries(Object.entries(p.data.rules).filter(([, v]) => v !== undefined)) as Prisma.LeavePolicyItemUpdateInput;
  await prisma.$transaction([
    prisma.leavePolicyItem.update({ where: { id: item.id }, data }),
    prisma.leavePolicy.update({ where: { id: item.policyId }, data: { version: { increment: 1 } } }),
  ]);
  await audit(ctx, "leave.policy.update", "LeavePolicyItem", item.id, { before: Object.fromEntries(Object.keys(data).map((k) => [k, (before as Record<string, unknown>)[k]])), after: data as Record<string, unknown> });
  return ok({ id: item.id }, `${item.leaveType.name} rules saved. They apply to new requests from now on.`);
}

const settingsSchema = z.object({
  backdateDaysDefault: z.coerce.number().int().min(0).max(90).optional(),
  coverageMinPercent: z.coerce.number().int().min(0).max(100).optional(),
  cancelApprovedNeedsApproval: z.boolean().optional(),
  optionalHolidayNeedsApproval: z.boolean().optional(),
  autoAdjustAbsence: z.boolean().optional(),
});
export async function getLeaveSettings(ctx: AppContext) {
  if (!canRead(ctx)) return fail(403, NO_ACCESS);
  return ok(await leaveSetting(ctx.tenant.id));
}
export async function saveLeaveSettings(ctx: AppContext, input: z.input<typeof settingsSchema>): Promise<Result<{ ok: true }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(settingsSchema, input);
  if (!p.ok) return p;
  const before = await leaveSetting(ctx.tenant.id);
  await prisma.leaveSetting.update({ where: { tenantId: ctx.tenant.id }, data: p.data });
  await audit(ctx, "leave.settings.update", "LeaveSetting", ctx.tenant.id, { before: before as unknown as Record<string, unknown>, after: p.data });
  return ok({ ok: true as const }, "Leave settings saved.");
}

// ─── Balances (HR) ──────────────────────────────────────────────────────────

const adjustSchema = z.object({
  employeeId: z.string().min(1), leaveTypeId: z.string().min(1), year: z.coerce.number().int().min(2000).max(2100).optional(),
  days: z.coerce.number().refine((v) => v !== 0 && Math.abs(v) <= 60 && Math.round(v * 2) === v * 2, "Use whole or half days, up to 60."),
  reason: z.string().trim().min(3, "Add a reason so the employee understands the change.").max(300),
});

export async function adjustBalance(ctx: AppContext, input: z.input<typeof adjustSchema>): Promise<Result<{ available: number }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const p = parse(adjustSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const year = p.data.year ?? currentLeaveYear(ctx);
  const [emp, type, setting] = await Promise.all([employeeFacts(T, p.data.employeeId), prisma.leaveType.findFirst({ where: { tenantId: T, id: p.data.leaveTypeId } }), leaveSetting(T)]);
  if (!emp || !type) return fail(404, "We couldn't find that employee or leave type.");
  const limit = setting.adjustmentMdApprovalAbove ? Number(setting.adjustmentMdApprovalAbove) : null;
  if (limit !== null && Math.abs(p.data.days) > limit && !ctx.roles.includes("MD")) return fail(409, `Changes above ${limit} days need the MD's approval. Ask the MD to make this change.`);
  const pol = await policyFor(T, emp);
  const rules = pol?.items.find((i) => i.type.id === type.id)?.rules;
  const current = await rebuildBalance(prisma, T, emp.id, type.id, year);
  if (current.available + p.data.days < -(rules?.advanceAllowedDays ?? 0)) return fail(409, `That would leave ${emp.fullName.split(" ")[0]} with less than zero ${type.name.toLowerCase()}.`);
  const b = await prisma.$transaction(async (tx) => {
    await postLedger(tx, { tenantId: T, employeeId: emp.id, leaveTypeId: type.id, leaveYear: year, entryType: "ADJUSTMENT", days: p.data.days, effectiveDate: today(), sourceType: "ADJUSTMENT", reason: p.data.reason, createdById: ctx.user.id });
    return rebuildBalance(tx, T, emp.id, type.id, year);
  });
  await audit(ctx, "leave.balance.adjust", "LeaveBalance", `${emp.id}:${type.code}:${year}`, { before: { available: current.available }, after: { available: b.available, days: p.data.days }, reason: p.data.reason });
  return ok({ available: b.available }, `${p.data.days > 0 ? "Added" : "Took off"} ${Math.abs(p.data.days)} ${Math.abs(p.data.days) === 1 ? "day" : "days"}. ${emp.fullName.split(" ")[0]} now has ${b.available}.`);
}

export type BalanceListRow = { employee: { id: string; name: string; code: string; branch: string | null; designation: string | null }; cards: Pick<BalanceCard, "code" | "name" | "colour" | "available" | "pending" | "kind" | "leaveTypeId">[] };

export async function listBalances(ctx: AppContext, input: { year?: number; q?: string; branchId?: string; page?: number } = {}): Promise<Result<{ year: number; rows: BalanceListRow[]; total: number; page: number; pageSize: number }>> {
  if (!canRead(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const year = input.year ?? currentLeaveYear(ctx);
  const page = Math.max(1, input.page ?? 1);
  const size = 25;
  const where: Prisma.EmployeeWhereInput = {
    tenantId: T, status: { in: ["ACTIVE", "ON_NOTICE"] }, ...(input.branchId ? { branchId: input.branchId } : {}),
    ...(input.q ? { OR: [{ fullName: { contains: input.q, mode: "insensitive" } }, { code: { contains: input.q, mode: "insensitive" } }] } : {}),
  };
  const [total, ids] = await Promise.all([prisma.employee.count({ where }), prisma.employee.findMany({ where, select: { id: true }, orderBy: { fullName: "asc" }, skip: (page - 1) * size, take: size })]);
  const facts = await employeesFacts(T, ids.map((i) => i.id));
  const rows: BalanceListRow[] = [];
  for (const { id } of ids) {
    const e = facts.get(id);
    if (!e) continue;
    const { cards } = await balancesFor(T, e, year, ctx.tenant.leaveYearStartMonth);
    rows.push({ employee: { id, name: e.fullName, code: e.code, branch: e.branchName, designation: e.designation }, cards: cards.filter((c) => c.kind === "balance" || c.kind === "compoff" || c.kind === "optional").map((c) => ({ code: c.code, name: c.name, colour: c.colour, available: c.available, pending: c.pending, kind: c.kind, leaveTypeId: c.leaveTypeId })) });
  }
  return ok({ year, rows, total, page, pageSize: size });
}

// ─── Comp-off claims ───────────────────────────────────────────────────────

const claimSchema = z.object({ workedDate: z.string().refine(isISODate, "Pick the day you worked."), portion: z.enum(["FULL", "HALF"]).default("FULL"), note: z.string().trim().max(300).optional() });

export async function claimCompOff(ctx: AppContext, input: z.input<typeof claimSchema>): Promise<Result<{ id: string; status: string }>> {
  const p = parse(claimSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const me = ctx.actor.employeeId;
  if (!me) return fail(403, "Your login isn't linked to an employee record.");
  const emp = await employeeFacts(T, me);
  if (!emp) return fail(404, "We couldn't find your employee record.");
  const d = p.data.workedDate;
  const t0 = today();
  if (d > t0) return fail(400, "You can claim comp-off only after you've worked the day.", { workedDate: ["Pick a past date."] });
  if (d < addDays(t0, -30)) return fail(400, "Comp-off has to be claimed within 30 days of the day worked.", { workedDate: ["Pick a date in the last 30 days."] });
  const cal = await dayCalendar(T, emp, d, d, ctx.tenant.leaveYearStartMonth);
  const off = cal.off(d);
  if (!off) return fail(400, `${fmtDate(d)} was a working day for you. Comp-off is for work on a weekly off or holiday.`, { workedDate: ["Not a weekly off or holiday."] });
  const dup = await prisma.compOffCredit.findFirst({ where: { tenantId: T, employeeId: me, workedDate: fromISO(d), status: { notIn: ["REJECTED", "REVERSED"] } } });
  if (dup) return fail(409, `You've already claimed comp-off for ${fmtDate(d)}.`);
  const pol = await policyFor(T, emp);
  const co = pol?.items.find((i) => i.type.category === "COMP_OFF");
  if (!co) return fail(400, "Comp-off isn't part of your leave policy.");
  const days = p.data.portion === "HALF" ? 0.5 : compOffCreditFor(480, 480);
  const res = await prisma.$transaction(async (tx) => {
    const c = await tx.compOffCredit.create({ data: { tenantId: T, employeeId: me, workedDate: fromISO(d), days, status: "PENDING", expiresOn: fromISO(compOffExpiry(d, co.rules.expiryDays)), note: p.data.note || null, createdById: ctx.user.id } });
    if (!emp.reportingManagerId) {
      await applyCompOffDecision(tx, T, c.id, "APPROVED", ctx.user.id, "No approver above you");
      return { id: c.id, status: "CREDITED" };
    }
    const a = await tx.approvalRequest.create({
      data: { tenantId: T, module: "leave", requestType: "COMP_OFF", entityType: "CompOffCredit", entityId: c.id, requesterEmployeeId: me, summary: { title: `Comp-off · ${days === 1 ? "1 day" : "½ day"}`, when: `Worked ${fmtDate(d)} (${off.label})`, where: `Expires ${fmtDate(compOffExpiry(d, co.rules.expiryDays))} if not used`, reason: p.data.note || null } },
    });
    await tx.approvalStep.create({ data: { tenantId: T, requestId: a.id, order: 1, approverEmployeeId: emp.reportingManagerId, source: "RULE" } });
    await tx.compOffCredit.update({ where: { id: c.id }, data: { approvalRequestId: a.id } });
    return { id: c.id, status: "PENDING" };
  });
  await audit(ctx, "leave.compoff.claim", "CompOffCredit", res.id, { after: { workedDate: d, days } });
  return ok(res, res.status === "PENDING" ? "Comp-off claim sent to your manager." : "Comp-off credited.");
}

export async function listCompOff(ctx: AppContext, employeeId?: string) {
  const id = employeeId ?? ctx.actor.employeeId;
  if (!id) return ok({ items: [] as { id: string; workedDate: ISODate; days: number; usedDays: number; status: string; expiresOn: ISODate; note: string | null }[] });
  const rows = await prisma.compOffCredit.findMany({ where: { tenantId: ctx.tenant.id, employeeId: id }, orderBy: { workedDate: "desc" }, take: 50 });
  return ok({ items: rows.map((r) => ({ id: r.id, workedDate: toISO(r.workedDate), days: Number(r.days), usedDays: Number(r.usedDays), status: r.status, expiresOn: toISO(r.expiresOn), note: r.note })) });
}

/** Expire comp-off credits past their date (run daily). */
export async function expireCompOffs(tenantId: string, asOf: ISODate = today()) {
  const due = await prisma.compOffCredit.findMany({ where: { tenantId, status: { in: ["CREDITED", "PARTLY_USED"] }, expiresOn: { lt: fromISO(asOf) } } });
  const type = await prisma.leaveType.findFirst({ where: { tenantId, category: "COMP_OFF" } });
  for (const c of due) {
    const left = Number(c.days) - Number(c.usedDays);
    await prisma.$transaction(async (tx) => {
      await tx.compOffCredit.update({ where: { id: c.id }, data: { status: Number(c.usedDays) > 0 ? "USED" : "EXPIRED" } });
      if (type && left > 0) {
        const y = Number(toISO(c.expiresOn).slice(0, 4));
        await postLedger(tx, { tenantId, employeeId: c.employeeId, leaveTypeId: type.id, leaveYear: y, entryType: "COMP_OFF_EXPIRY", days: -left, effectiveDate: toISO(c.expiresOn), sourceType: "COMP_OFF", sourceId: c.id, reason: "Comp-off expired unused", dedupeKey: `COEXP:${c.id}` });
        await rebuildBalance(tx, tenantId, c.employeeId, type.id, y);
      }
    });
  }
  return due.length;
}

// ─── Year end ───────────────────────────────────────────────────────────────

type YeRow = { employeeId: string; name: string; code: string; type: string; leaveTypeId: string; closing: number; carryForward: number; lapse: number; encash: number; exception?: string };

export async function prepareYearEnd(ctx: AppContext, input: { year: number }): Promise<Result<{ id: string; rows: number; totals: { carryForward: number; lapse: number; encash: number; exceptions: number } }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const year = input.year;
  if (await prisma.leaveYearEndRun.findFirst({ where: { tenantId: T, leaveYear: year, status: "CLOSED" } })) return fail(409, `${year} is already closed. Reverse it first if you need to redo it.`);
  const emps = await allActiveFacts(T);
  const rules = await loadAssignmentRules(T);
  const rows: YeRow[] = [];
  for (const e of emps) {
    const pol = await policyFor(T, e, leaveYearRange(year, ctx.tenant.leaveYearStartMonth).end, prisma, rules);
    if (!pol) continue;
    for (const it of pol.items) {
      if (!tracksBalance(it.type.category, it.rules) || it.type.category === "COMP_OFF") continue;
      const b = await rebuildBalance(prisma, T, e.id, it.type.id, year);
      const pr = proposeYearEnd(closingOf(b), it.rules);
      if (pr.closing === 0 && !pr.exception) continue;
      rows.push({ employeeId: e.id, name: e.fullName, code: e.code, type: it.type.code, leaveTypeId: it.type.id, ...pr });
    }
  }
  const totals = rows.reduce((a, r) => ({ carryForward: a.carryForward + r.carryForward, lapse: a.lapse + r.lapse, encash: a.encash + r.encash, exceptions: a.exceptions + (r.exception ? 1 : 0) }), { carryForward: 0, lapse: 0, encash: 0, exceptions: 0 });
  await prisma.leaveYearEndRun.deleteMany({ where: { tenantId: T, leaveYear: year, status: "PREVIEW" } });
  const run = await prisma.leaveYearEndRun.create({ data: { tenantId: T, leaveYear: year, status: "PREVIEW", summary: totals as unknown as Prisma.InputJsonValue, rows: rows as unknown as Prisma.InputJsonValue, startedById: ctx.user.id } });
  await audit(ctx, "leave.yearend.prepare", "LeaveYearEndRun", run.id, { after: { year, ...totals } });
  return ok({ id: run.id, rows: rows.length, totals }, `Preview ready for ${rows.length} balances.`);
}

export async function getYearEndRuns(ctx: AppContext) {
  if (!canRead(ctx)) return fail(403, NO_ACCESS);
  const runs = await prisma.leaveYearEndRun.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { createdAt: "desc" }, take: 10 });
  return ok({ runs: runs.map((r) => ({ id: r.id, year: r.leaveYear, status: r.status, summary: r.summary as { carryForward: number; lapse: number; encash: number; exceptions: number }, rows: (r.rows as unknown as YeRow[]) ?? [], createdAt: r.createdAt.toISOString() })) });
}

export async function closeYearEnd(ctx: AppContext, input: { runId: string; force?: boolean }): Promise<Result<{ id: string }>> {
  if (!isHr(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const run = await prisma.leaveYearEndRun.findFirst({ where: { tenantId: T, id: input.runId } });
  if (!run || run.status !== "PREVIEW") return fail(409, "This year-end run isn't a preview any more. Prepare a new one.");
  const end = leaveYearRange(run.leaveYear, ctx.tenant.leaveYearStartMonth).end;
  if (today() < end && !input.force) return fail(409, `The ${run.leaveYear} leave year ends on ${fmtDate(end)}. You can close it from that day.`);
  const rows = (run.rows as unknown as YeRow[]) ?? [];
  const next = run.leaveYear + 1;
  const nextStart = leaveYearRange(next, ctx.tenant.leaveYearStartMonth).start;
  await prisma.$transaction(async (tx) => {
    for (const r of rows) {
      const base = { tenantId: T, employeeId: r.employeeId, leaveTypeId: r.leaveTypeId, createdById: ctx.user.id, sourceType: "YEAR_END", sourceId: run.id };
      const key = `YE:${run.id}:${r.employeeId}:${r.type}`;
      if (r.carryForward > 0) {
        await postLedger(tx, { ...base, leaveYear: run.leaveYear, entryType: "CARRY_FORWARD", days: -r.carryForward, effectiveDate: end, reason: `Carried to ${next}`, dedupeKey: `${key}:CFOUT` });
        await postLedger(tx, { ...base, leaveYear: next, entryType: "CARRY_FORWARD", days: r.carryForward, effectiveDate: nextStart, reason: `Carried from ${run.leaveYear}`, dedupeKey: `${key}:CFIN` });
      }
      if (r.lapse > 0) await postLedger(tx, { ...base, leaveYear: run.leaveYear, entryType: "LAPSE", days: -r.lapse, effectiveDate: end, reason: "Lapsed at year end", dedupeKey: `${key}:LAPSE` });
      if (r.encash > 0) {
        await postLedger(tx, { ...base, leaveYear: run.leaveYear, entryType: "ENCASH", days: -r.encash, effectiveDate: end, reason: "Encashed at year end", dedupeKey: `${key}:ENC` });
        await tx.leaveEncashment.create({ data: { tenantId: T, employeeId: r.employeeId, leaveTypeId: r.leaveTypeId, days: r.encash, reason: "YEAR_END", status: "POSTED", leaveYear: run.leaveYear, yearEndRunId: run.id, createdById: ctx.user.id } });
      }
    }
    await tx.leaveYearEndRun.update({ where: { id: run.id }, data: { status: "CLOSED", closedAt: new Date(), closedById: ctx.user.id } });
  }, { timeout: 120_000 });
  for (const r of rows) {
    await rebuildBalance(prisma, T, r.employeeId, r.leaveTypeId, run.leaveYear);
    await rebuildBalance(prisma, T, r.employeeId, r.leaveTypeId, next);
  }
  await audit(ctx, "leave.yearend.close", "LeaveYearEndRun", run.id, { after: { year: run.leaveYear, rows: rows.length, forced: !!input.force } });
  return ok({ id: run.id }, `${run.leaveYear} closed. Carry-forward, lapse and encashment are posted.`);
}
