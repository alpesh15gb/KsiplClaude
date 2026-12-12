// Reporting hierarchy service (spec §3.6–3.8): reporting lines, dotted lines,
// effective-dated changes with history, team scope and the org chart.
//
// Functions take `(ctx, input)`, check permissions, scope every query to
// ctx.tenant.id, validate with zod and write an audit entry, then return a
// plain Result so server actions and a JSON API can share them.
// `applyDueReportingChanges`, `getTeamIds` and `getTeamTree` take a tenantId
// instead (background job / reuse by other screens): callers check access.
//
// No level is hard-coded: anyone current can report to anyone current, at
// any depth, as long as it doesn't create a loop.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { EmployeeStatus, LineType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { can, type Permission } from "@/lib/rbac";
import type { AppContext } from "@/lib/auth/session";
import { getReportingTree, type Edge } from "@/lib/hierarchy";
import {
  CHART_STATUSES,
  CURRENT_STATUSES,
  addDays,
  buildOrgForest,
  dateOnly,
  earliestBackdate,
  findCycles,
  flattenForest,
  isCurrent,
  isoDate,
  joinNameList,
  projectEdges,
  reportingBlockReason,
  shortNameOf,
  todayIST,
  type DeptNode,
  type HierarchyProblem,
  type HistoryRow,
  type ManagerRef,
  type OrgChartData,
  type OrgNode,
  type OrgPerson,
  type ReportingRow,
  type ScheduledChangeRow,
} from "./hierarchy-core";

// ─── Result + helpers ──────────────────────────────────────────────────────

export type HierarchyResult<T = undefined> =
  | { ok: true; data: T; message?: string }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string; fieldErrors?: Record<string, string[]> };

const NO_ACCESS = "You don't have access to do this. Ask HR Admin if you need it.";

function ok<T>(data: T, message?: string): HierarchyResult<T> {
  return { ok: true, data, message };
}
function fail(status: 400 | 403 | 404 | 409, error: string, fieldErrors?: Record<string, string[]>) {
  return { ok: false as const, status, error, fieldErrors };
}
function denied(ctx: AppContext, perm: Permission) {
  return can(ctx.roles, perm) ? null : fail(403, NO_ACCESS);
}

type Tx = Prisma.TransactionClient;
type Audit = { action: string; entityType: string; entityId: string | null; before?: unknown; after?: unknown; reason?: string };

/**
 * Audit through the shared helper inside a request; from a script or the
 * background job (no request headers) write the row directly as channel JOB.
 */
async function writeAudit(ctx: AppContext | null, tenantId: string, a: Audit) {
  if (ctx) {
    try {
      const { audit } = await import("@/lib/auth/session");
      await audit(ctx, a.action, a.entityType, a.entityId, { before: a.before, after: a.after, reason: a.reason });
      return;
    } catch {
      // Outside a request scope: fall through to a direct write.
    }
  }
  const j = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));
  await prisma.auditLog.create({
    data: {
      tenantId,
      userId: ctx?.user.id ?? null,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      beforeJson: j(a.before),
      afterJson: j(a.after),
      reason: a.reason,
      channel: "JOB",
    },
  });
}

// ─── Loading people ────────────────────────────────────────────────────────

const personSelect = {
  id: true,
  code: true,
  fullName: true,
  preferredName: true,
  photoUrl: true,
  status: true,
  reportingManagerId: true,
  dottedLineManagerId: true,
  departmentId: true,
  branchId: true,
  department: { select: { name: true } },
  branch: { select: { name: true } },
  designation: { select: { name: true, level: true } },
} satisfies Prisma.EmployeeSelect;

type PersonRow = Prisma.EmployeeGetPayload<{ select: typeof personSelect }>;

/** Every employee of the tenant (any status) — lines may point at people who left. */
async function loadPeople(db: Tx | typeof prisma, tenantId: string): Promise<PersonRow[]> {
  return db.employee.findMany({ where: { tenantId }, select: personSelect, orderBy: { fullName: "asc" } });
}

function reportingEdges(people: { id: string; reportingManagerId: string | null }[]): Edge[] {
  return people.map((p) => ({ id: p.id, managerId: p.reportingManagerId }));
}

function nameLookup(people: PersonRow[]) {
  const m = new Map(people.map((p) => [p.id, shortNameOf(p.fullName, p.preferredName)]));
  return (id: string) => m.get(id) ?? "someone";
}

// ─── Validation of one line change ─────────────────────────────────────────

type LineCheckInput = {
  employeeId: string;
  lineType: LineType;
  newManagerId: string | null;
  /** Edges valid on the effective date (current, or projected for a future date). */
  edges: Edge[];
  /** Dotted-line manager valid on the effective date. */
  currentDottedId: string | null;
};

/** Returns a sentence explaining why the change is not allowed, or null. */
function checkLine(people: Map<string, PersonRow>, name: (id: string) => string, i: LineCheckInput): string | null {
  const emp = people.get(i.employeeId);
  if (!emp) return "We couldn't find that employee. Refresh and try again.";
  if (!isCurrent(emp.status)) return `${name(emp.id)} isn't an active employee, so their manager can't be changed.`;
  const currentManager = i.lineType === "REPORTING" ? (i.edges.find((e) => e.id === emp.id)?.managerId ?? null) : i.currentDottedId;
  if (i.newManagerId === currentManager) {
    if (!i.newManagerId) return `${name(emp.id)} has no ${i.lineType === "REPORTING" ? "reporting" : "dotted-line"} manager already.`;
    return `${name(emp.id)} already ${i.lineType === "REPORTING" ? "reports to" : "has a dotted line to"} ${name(i.newManagerId)}.`;
  }
  if (!i.newManagerId) return null;
  const mgr = people.get(i.newManagerId);
  if (!mgr) return "We couldn't find that manager. Refresh and try again.";
  if (mgr.id === emp.id) return "Someone can't report to themselves.";
  if (mgr.status === "EXITED") return `${name(mgr.id)} has left the company, so can't be a manager.`;
  if (!isCurrent(mgr.status)) return `${name(mgr.id)} isn't active yet, so can't be a manager.`;
  if (i.lineType === "REPORTING") {
    return reportingBlockReason(i.edges, emp.id, mgr.id, name);
  }
  const reportingNow = i.edges.find((e) => e.id === emp.id)?.managerId ?? null;
  if (reportingNow === mgr.id) return `${name(mgr.id)} is already ${name(emp.id)}'s reporting manager.`;
  return null;
}

/** Pending reporting changes, for projecting lines onto a future date. */
async function scheduledReporting(db: Tx | typeof prisma, tenantId: string) {
  const rows = await db.reportingLineChange.findMany({
    where: { tenantId, status: "SCHEDULED" },
    select: { employeeId: true, newManagerId: true, effectiveFrom: true, lineType: true, createdAt: true },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
  });
  return rows.map((r) => ({ ...r, effectiveFrom: isoDate(r.effectiveFrom) }));
}

function dottedOn(
  people: Map<string, PersonRow>,
  scheduled: Awaited<ReturnType<typeof scheduledReporting>>,
  employeeId: string,
  upTo: string | null,
): string | null {
  let d = people.get(employeeId)?.dottedLineManagerId ?? null;
  if (upTo) for (const s of scheduled) if (s.lineType === "DOTTED" && s.employeeId === employeeId && s.effectiveFrom <= upTo) d = s.newManagerId;
  return d;
}

// ─── Applying a change (inside a transaction) ──────────────────────────────

/** Updates Employee + writes an effective-dated EmployeeJob row (MANAGER_CHANGE). */
async function applyLine(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  lineType: LineType,
  newManagerId: string | null,
  effectiveFrom: string,
  reason: string | null,
  createdById: string | null,
) {
  const emp = await tx.employee.update({
    where: { id: employeeId },
    data: lineType === "REPORTING" ? { reportingManagerId: newManagerId } : { dottedLineManagerId: newManagerId },
  });
  const d = dateOnly(effectiveFrom);
  const managerFields =
    lineType === "REPORTING" ? { reportingManagerId: newManagerId } : { functionalManagerId: newManagerId };
  const sameDay = await tx.employeeJob.findFirst({ where: { tenantId, employeeId, effectiveFrom: d } });
  if (sameDay) {
    await tx.employeeJob.update({ where: { id: sameDay.id }, data: managerFields });
    return;
  }
  const next = await tx.employeeJob.findFirst({
    where: { tenantId, employeeId, effectiveFrom: { gt: d } },
    orderBy: { effectiveFrom: "asc" },
  });
  await tx.employeeJob.updateMany({
    where: { tenantId, employeeId, effectiveFrom: { lt: d }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: d } }] },
    data: { effectiveTo: dateOnly(addDays(effectiveFrom, -1)) },
  });
  await tx.employeeJob.create({
    data: {
      tenantId,
      employeeId,
      effectiveFrom: d,
      effectiveTo: next ? dateOnly(addDays(isoDate(next.effectiveFrom), -1)) : null,
      changeType: "MANAGER_CHANGE",
      legalEntityId: emp.legalEntityId,
      branchId: emp.branchId,
      departmentId: emp.departmentId,
      designationId: emp.designationId,
      gradeId: emp.gradeId,
      employmentTypeId: emp.employmentTypeId,
      costCentreId: emp.costCentreId,
      reportingManagerId: emp.reportingManagerId,
      functionalManagerId: emp.dottedLineManagerId,
      workMode: emp.workMode,
      reason,
      createdById,
    },
  });
}

// ─── Change one line ───────────────────────────────────────────────────────

const dateStr = z.string({ error: "Pick an effective date" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Pick an effective date");
const reasonStr = z
  .string()
  .trim()
  .max(500, "Reason can be up to 500 characters")
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));

export const changeManagerSchema = z.object({
  employeeId: z.string().min(1, "Pick an employee"),
  lineType: z.enum(["REPORTING", "DOTTED"]),
  newManagerId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  effectiveFrom: dateStr,
  reason: reasonStr,
});
export type ChangeManagerInput = z.input<typeof changeManagerSchema>;

function parseInput<S extends z.ZodType>(schema: S, input: unknown) {
  const r = schema.safeParse(input ?? {});
  if (r.success) return { ok: true as const, data: r.data as z.output<S> };
  const fieldErrors = z.flattenError(r.error).fieldErrors as Record<string, string[]>;
  const first = Object.values(fieldErrors).flat()[0] ?? r.error.issues[0]?.message ?? "Some details need fixing.";
  return fail(400, first, fieldErrors);
}

function checkDate(date: string, now: Date) {
  const earliest = earliestBackdate(now);
  if (date < earliest)
    return fail(400, `The effective date can't be before ${fmt(earliest)} (start of the open payroll month).`, {
      effectiveFrom: ["Too far in the past"],
    });
  return null;
}

/**
 * Change someone's reporting or dotted-line manager. Today or a past date
 * (within the open payroll month) applies now; a future date is stored as a
 * scheduled change and applied by `applyDueReportingChanges`.
 */
export async function changeManager(
  ctx: AppContext,
  input: ChangeManagerInput,
  now: Date = new Date(),
): Promise<HierarchyResult<{ changeId: string; status: "APPLIED" | "SCHEDULED" }>> {
  const no = denied(ctx, "hierarchy.manage");
  if (no) return no;
  const parsed = parseInput(changeManagerSchema, input);
  if (!parsed.ok) return parsed;
  const v = parsed.data;
  const badDate = checkDate(v.effectiveFrom, now);
  if (badDate) return badDate;
  const tenantId = ctx.tenant.id;
  const today = todayIST(now);
  const future = v.effectiveFrom > today;

  type Out = { changeId: string; status: "APPLIED" | "SCHEDULED"; before: string | null; employeeName: string; managerName: string | null };
  let out: Out;
  try {
    out = await prisma.$transaction(async (tx) => {
      const list = await loadPeople(tx, tenantId);
      const people = new Map(list.map((p) => [p.id, p]));
      const name = nameLookup(list);
      const sched = await scheduledReporting(tx, tenantId);
      const baseEdges = reportingEdges(list);
      const edges = future ? projectEdges(baseEdges, sched.filter((s) => s.lineType === "REPORTING"), v.effectiveFrom) : baseEdges;
      const emp = people.get(v.employeeId);
      const problem = checkLine(people, name, {
        employeeId: v.employeeId,
        lineType: v.lineType,
        newManagerId: v.newManagerId,
        edges,
        currentDottedId: emp ? dottedOn(people, sched, emp.id, future ? v.effectiveFrom : null) : null,
      });
      if (problem) throw new LineError(problem);
      const before = v.lineType === "REPORTING" ? emp!.reportingManagerId : emp!.dottedLineManagerId;
      const change = await tx.reportingLineChange.create({
        data: {
          tenantId,
          employeeId: v.employeeId,
          lineType: v.lineType,
          oldManagerId: before,
          newManagerId: v.newManagerId,
          effectiveFrom: dateOnly(v.effectiveFrom),
          status: future ? "SCHEDULED" : "APPLIED",
          reason: v.reason,
          createdById: ctx.user.id,
        },
      });
      if (!future) await applyLine(tx, tenantId, v.employeeId, v.lineType, v.newManagerId, v.effectiveFrom, v.reason, ctx.user.id);
      return {
        changeId: change.id,
        status: change.status as "APPLIED" | "SCHEDULED",
        before,
        employeeName: emp!.fullName,
        managerName: v.newManagerId ? people.get(v.newManagerId)!.fullName : null,
      };
    });
  } catch (e) {
    if (e instanceof LineError) return fail(409, e.message);
    throw e;
  }

  await writeAudit(ctx, tenantId, {
    action: out.status === "SCHEDULED" ? "hierarchy.line.schedule" : "hierarchy.line.change",
    entityType: "Employee",
    entityId: v.employeeId,
    before: { lineType: v.lineType, managerId: out.before },
    after: { lineType: v.lineType, managerId: v.newManagerId, effectiveFrom: v.effectiveFrom, changeId: out.changeId, status: out.status },
    reason: v.reason ?? undefined,
  });
  const what = v.lineType === "REPORTING" ? "reporting manager" : "dotted-line manager";
  const target = out.managerName ? `${out.managerName}` : "nobody";
  const message =
    out.status === "SCHEDULED"
      ? `${out.employeeName}'s ${what} will change to ${target} on ${fmt(v.effectiveFrom)}.`
      : `${out.employeeName}'s ${what} is now ${target}.`;
  return ok({ changeId: out.changeId, status: out.status }, message);
}

class LineError extends Error {}

function fmt(iso: string) {
  const M = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const [y, m, d] = iso.split("-");
  return `${d} ${M[Number(m) - 1]} ${y}`;
}

// ─── Move a whole team ─────────────────────────────────────────────────────

export const moveTeamSchema = z.object({
  fromManagerId: z.string().min(1, "Pick whose team to move"),
  toManagerId: z.string().min(1, "Pick the new manager"),
  effectiveFrom: dateStr,
  reason: reasonStr,
  includeDotted: z.boolean().optional().default(false),
  /** Optional subset of the direct reports; default all. */
  employeeIds: z.array(z.string()).optional(),
});
export type MoveTeamInput = z.input<typeof moveTeamSchema>;

export type MoveTeamResult = {
  batchId: string;
  status: "APPLIED" | "SCHEDULED";
  moved: { employeeId: string; name: string; lineType: LineType }[];
  skipped: { employeeId: string; name: string; reason: string }[];
};

/**
 * Move every direct report (and optionally dotted-line reports) of one
 * manager to another, e.g. when a supervisor leaves. Each person is checked
 * for loops on their own; people who can't move are skipped with a reason.
 */
export async function moveTeam(ctx: AppContext, input: MoveTeamInput, now: Date = new Date()): Promise<HierarchyResult<MoveTeamResult>> {
  const no = denied(ctx, "hierarchy.manage");
  if (no) return no;
  const parsed = parseInput(moveTeamSchema, input);
  if (!parsed.ok) return parsed;
  const v = parsed.data;
  const badDate = checkDate(v.effectiveFrom, now);
  if (badDate) return badDate;
  if (v.fromManagerId === v.toManagerId) return fail(400, "Pick a different person to move the team to.");
  const tenantId = ctx.tenant.id;
  const future = v.effectiveFrom > todayIST(now);
  const batchId = randomUUID();

  let result: MoveTeamResult & { fromName: string; toName: string };
  try {
    result = await prisma.$transaction(async (tx) => {
      const list = await loadPeople(tx, tenantId);
      const people = new Map(list.map((p) => [p.id, p]));
      const name = nameLookup(list);
      const from = people.get(v.fromManagerId);
      const to = people.get(v.toManagerId);
      if (!from || !to) throw new LineError("We couldn't find one of those people. Refresh and try again.");
      if (!isCurrent(to.status)) throw new LineError(`${name(to.id)} isn't active, so can't take on a team.`);
      const sched = await scheduledReporting(tx, tenantId);
      let edges = reportingEdges(list);
      if (future) edges = projectEdges(edges, sched.filter((s) => s.lineType === "REPORTING"), v.effectiveFrom);

      const wanted = v.employeeIds ? new Set(v.employeeIds) : null;
      const reports = list.filter(
        (p) => isCurrent(p.status) && edges.find((e) => e.id === p.id)?.managerId === from.id && (!wanted || wanted.has(p.id)),
      );
      const dotted = v.includeDotted
        ? list.filter((p) => isCurrent(p.status) && dottedOn(people, sched, p.id, future ? v.effectiveFrom : null) === from.id && (!wanted || wanted.has(p.id)))
        : [];
      if (reports.length === 0 && dotted.length === 0) throw new LineError(`${name(from.id)} has nobody to move.`);

      const moved: MoveTeamResult["moved"] = [];
      const skipped: MoveTeamResult["skipped"] = [];
      for (const [lineType, group] of [["REPORTING", reports], ["DOTTED", dotted]] as const) {
        for (const p of group) {
          const problem = checkLine(people, name, {
            employeeId: p.id,
            lineType,
            newManagerId: to.id,
            edges,
            currentDottedId: dottedOn(people, sched, p.id, future ? v.effectiveFrom : null),
          });
          if (problem) {
            skipped.push({ employeeId: p.id, name: p.fullName, reason: problem });
            continue;
          }
          const old = lineType === "REPORTING" ? p.reportingManagerId : p.dottedLineManagerId;
          await tx.reportingLineChange.create({
            data: {
              tenantId,
              employeeId: p.id,
              lineType,
              oldManagerId: old,
              newManagerId: to.id,
              effectiveFrom: dateOnly(v.effectiveFrom),
              status: future ? "SCHEDULED" : "APPLIED",
              batchId,
              reason: v.reason,
              createdById: ctx.user.id,
            },
          });
          if (!future) await applyLine(tx, tenantId, p.id, lineType, to.id, v.effectiveFrom, v.reason, ctx.user.id);
          if (lineType === "REPORTING") edges = edges.map((e) => (e.id === p.id ? { ...e, managerId: to.id } : e));
          moved.push({ employeeId: p.id, name: p.fullName, lineType });
        }
      }
      if (moved.length === 0) throw new LineError(`Nobody could be moved. ${skipped[0]?.reason ?? ""}`.trim());
      return { batchId, status: future ? "SCHEDULED" : "APPLIED", moved, skipped, fromName: from.fullName, toName: to.fullName };
    });
  } catch (e) {
    if (e instanceof LineError) return fail(409, e.message);
    throw e;
  }

  await writeAudit(ctx, tenantId, {
    action: "hierarchy.team.move",
    entityType: "Employee",
    entityId: v.fromManagerId,
    before: { managerId: v.fromManagerId },
    after: {
      managerId: v.toManagerId,
      effectiveFrom: v.effectiveFrom,
      status: result.status,
      batchId,
      moved: result.moved.map((m) => ({ employeeId: m.employeeId, lineType: m.lineType })),
      skipped: result.skipped.map((s) => s.employeeId),
    },
    reason: v.reason ?? undefined,
  });
  const names = joinNameList(result.moved.map((m) => m.name.split(" ")[0]));
  const message =
    result.status === "SCHEDULED"
      ? `${names} will move to ${result.toName} on ${fmt(v.effectiveFrom)}.`
      : `${names} now ${result.moved.length === 1 ? "reports" : "report"} to ${result.toName}.`;
  const { fromName: _f, toName: _t, ...data } = result;
  void _f;
  void _t;
  return ok(data, result.skipped.length ? `${message} ${result.skipped.length} couldn't be moved.` : message);
}

// ─── Scheduled changes ─────────────────────────────────────────────────────

export async function cancelScheduledChange(ctx: AppContext, input: { id: string }): Promise<HierarchyResult<{ id: string }>> {
  const no = denied(ctx, "hierarchy.manage");
  if (no) return no;
  const id = typeof input?.id === "string" ? input.id : "";
  const row = await prisma.reportingLineChange.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!row) return fail(404, "We couldn't find that change. It may have been removed; refresh and try again.");
  if (row.status !== "SCHEDULED") return fail(409, "Only scheduled changes can be cancelled. This one has already been applied or cancelled.");
  const updated = await prisma.reportingLineChange.updateMany({
    where: { id, tenantId: ctx.tenant.id, status: "SCHEDULED" },
    data: { status: "CANCELLED" },
  });
  if (updated.count === 0) return fail(409, "This change was just applied or cancelled. Refresh to see the latest.");
  await writeAudit(ctx, ctx.tenant.id, {
    action: "hierarchy.line.cancel",
    entityType: "ReportingLineChange",
    entityId: id,
    before: { status: "SCHEDULED" },
    after: { status: "CANCELLED", employeeId: row.employeeId, lineType: row.lineType, newManagerId: row.newManagerId, effectiveFrom: isoDate(row.effectiveFrom) },
  });
  return ok({ id }, "Scheduled change cancelled.");
}

export type ApplyDueResult = { applied: string[]; skipped: { id: string; reason: string }[] };

/**
 * Apply every SCHEDULED change whose effective date (IST) has arrived.
 * Meant for the 00:00 IST background job; also called lazily when the
 * hierarchy and org chart screens load. Each change is re-checked: one that
 * would now create a loop, or points at someone who has left, is cancelled
 * with the reason noted instead of being applied.
 */
export async function applyDueReportingChanges(tenantId: string, now: Date = new Date()): Promise<ApplyDueResult> {
  const today = dateOnly(todayIST(now));
  const due = await prisma.reportingLineChange.findMany({
    where: { tenantId, status: "SCHEDULED", effectiveFrom: { lte: today } },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
  });
  const result: ApplyDueResult = { applied: [], skipped: [] };
  for (const ch of due) {
    const outcome = await prisma.$transaction(async (tx) => {
      // Claim it first so two runs never apply the same change.
      const claim = await tx.reportingLineChange.updateMany({ where: { id: ch.id, status: "SCHEDULED" }, data: { status: "APPLIED" } });
      if (claim.count === 0) return null;
      const list = await loadPeople(tx, tenantId);
      const people = new Map(list.map((p) => [p.id, p]));
      const name = nameLookup(list);
      const emp = people.get(ch.employeeId);
      const current = emp ? (ch.lineType === "REPORTING" ? emp.reportingManagerId : emp.dottedLineManagerId) : null;
      let problem: string | null = null;
      if (emp && current === ch.newManagerId) problem = null; // already in place: just mark applied
      else
        problem = checkLine(people, name, {
          employeeId: ch.employeeId,
          lineType: ch.lineType,
          newManagerId: ch.newManagerId,
          edges: reportingEdges(list),
          currentDottedId: emp?.dottedLineManagerId ?? null,
        });
      if (problem) {
        await tx.reportingLineChange.update({
          where: { id: ch.id },
          data: { status: "CANCELLED", reason: `${ch.reason ? ch.reason + " — " : ""}Not applied: ${problem}`.slice(0, 1000) },
        });
        return { applied: false as const, problem, before: current };
      }
      await tx.reportingLineChange.update({ where: { id: ch.id }, data: { oldManagerId: current } });
      if (current !== ch.newManagerId) {
        await applyLine(tx, tenantId, ch.employeeId, ch.lineType, ch.newManagerId, isoDate(ch.effectiveFrom), ch.reason, ch.createdById);
      }
      return { applied: true as const, before: current };
    });
    if (!outcome) continue;
    await writeAudit(null, tenantId, {
      action: outcome.applied ? "hierarchy.line.apply_scheduled" : "hierarchy.line.skip_scheduled",
      entityType: "Employee",
      entityId: ch.employeeId,
      before: { lineType: ch.lineType, managerId: outcome.before },
      after: { lineType: ch.lineType, managerId: outcome.applied ? ch.newManagerId : outcome.before, changeId: ch.id, effectiveFrom: isoDate(ch.effectiveFrom) },
      reason: outcome.applied ? (ch.reason ?? undefined) : outcome.problem,
    });
    if (outcome.applied) result.applied.push(ch.id);
    else result.skipped.push({ id: ch.id, reason: outcome.problem });
  }
  return result;
}

// ─── Reporting lines screen ────────────────────────────────────────────────

export type ReportingLinesData = {
  rows: ReportingRow[];
  /** Everyone a line may point at, including people who left (for names). */
  people: Record<string, ManagerRef>;
  /** All reporting edges of the tenant, for client-side loop checks. */
  edges: Edge[];
  departments: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  scheduled: ScheduledChangeRow[];
  problems: HierarchyProblem[];
  topIds: string[];
  today: string;
  earliest: string;
};

export async function getReportingLines(ctx: AppContext, now: Date = new Date()): Promise<HierarchyResult<ReportingLinesData>> {
  const no = denied(ctx, "hierarchy.manage");
  if (no) return no;
  const tenantId = ctx.tenant.id;
  const [list, departments, branches, scheduledRows, topIds] = await Promise.all([
    loadPeople(prisma, tenantId),
    prisma.department.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.branch.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.reportingLineChange.findMany({
      where: { tenantId, status: "SCHEDULED" },
      orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    }),
    topLevelIds(tenantId),
  ]);
  const byId = new Map(list.map((p) => [p.id, p]));
  const userNames = await creatorNames(tenantId, scheduledRows.map((r) => r.createdById));
  const current = list.filter((p) => isCurrent(p.status));
  const directCount = new Map<string, number>();
  for (const p of current) if (p.reportingManagerId) directCount.set(p.reportingManagerId, (directCount.get(p.reportingManagerId) ?? 0) + 1);
  const schedCount = new Map<string, number>();
  for (const s of scheduledRows) schedCount.set(s.employeeId, (schedCount.get(s.employeeId) ?? 0) + 1);

  const rows: ReportingRow[] = current.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.fullName,
    shortName: shortNameOf(p.fullName, p.preferredName),
    photoUrl: p.photoUrl,
    status: p.status,
    designation: p.designation?.name ?? null,
    designationLevel: p.designation?.level ?? null,
    departmentId: p.departmentId,
    department: p.department?.name ?? null,
    branchId: p.branchId,
    branch: p.branch?.name ?? null,
    reportingManagerId: p.reportingManagerId,
    dottedLineManagerId: p.dottedLineManagerId,
    directCount: directCount.get(p.id) ?? 0,
    scheduledCount: schedCount.get(p.id) ?? 0,
  }));

  const people: Record<string, ManagerRef> = {};
  for (const p of list)
    people[p.id] = { id: p.id, name: p.fullName, shortName: shortNameOf(p.fullName, p.preferredName), status: p.status, designation: p.designation?.name ?? null };

  const nm = (id: string | null) => (id ? (byId.get(id)?.fullName ?? "Someone") : null);
  const scheduled: ScheduledChangeRow[] = scheduledRows.map((s) => ({
    id: s.id,
    employeeId: s.employeeId,
    employeeName: nm(s.employeeId)!,
    lineType: s.lineType,
    oldManagerName: nm(s.oldManagerId),
    newManagerName: nm(s.newManagerId),
    effectiveFrom: isoDate(s.effectiveFrom),
    reason: s.reason,
    batchId: s.batchId,
    createdBy: s.createdById ? (userNames.get(s.createdById) ?? null) : null,
  }));

  return ok({
    rows,
    people,
    edges: reportingEdges(list),
    departments,
    branches,
    scheduled,
    problems: findProblems(list, topIds),
    topIds,
    today: todayIST(now),
    earliest: earliestBackdate(now),
  });
}

async function creatorNames(tenantId: string, ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (unique.length === 0) return new Map<string, string>();
  const users = await prisma.user.findMany({ where: { tenantId, id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u.name]));
}

/**
 * Who may legitimately have no reporting manager: employees holding the MD
 * role. If no MD has an employee record, the current people without a
 * manager at the most senior designation level.
 */
async function topLevelIds(tenantId: string): Promise<string[]> {
  const mdUsers = await prisma.userRole.findMany({
    where: { tenantId, role: "MD", revokedAt: null, user: { employeeId: { not: null } } },
    select: { user: { select: { employeeId: true } } },
  });
  const ids = mdUsers.map((u) => u.user.employeeId!).filter(Boolean);
  if (ids.length) return ids;
  const tops = await prisma.employee.findMany({
    where: { tenantId, status: { in: CURRENT_STATUSES }, reportingManagerId: null },
    select: { id: true, designation: { select: { level: true } } },
  });
  if (tops.length <= 1) return tops.map((t) => t.id);
  const best = Math.min(...tops.map((t) => t.designation?.level ?? 999));
  return tops.filter((t) => (t.designation?.level ?? 999) === best).map((t) => t.id);
}

function findProblems(list: PersonRow[], topIds: string[]): HierarchyProblem[] {
  const byId = new Map(list.map((p) => [p.id, p]));
  const name = nameLookup(list);
  const tops = new Set(topIds);
  const current = list.filter((p) => isCurrent(p.status));
  const problems: HierarchyProblem[] = [];

  const noManager = current.filter((p) => !p.reportingManagerId && !tops.has(p.id));
  for (const p of noManager)
    problems.push({ kind: "NO_MANAGER", severity: "danger", employeeIds: [p.id], message: `${p.fullName} has no reporting manager.` });

  for (const p of current) {
    if (p.reportingManagerId) {
      const m = byId.get(p.reportingManagerId);
      if (!m)
        problems.push({ kind: "MANAGER_MISSING", severity: "danger", employeeIds: [p.id], message: `${p.fullName}'s reporting manager can't be found.` });
      else if (!isCurrent(m.status))
        problems.push({
          kind: "MANAGER_LEFT",
          severity: "danger",
          employeeIds: [p.id, m.id],
          message: `${p.fullName} reports to ${m.fullName}, who ${m.status === "EXITED" ? "has left" : "isn't active"}.`,
        });
      else if (m.status === "ON_NOTICE")
        problems.push({
          kind: "MANAGER_ON_NOTICE",
          severity: "warning",
          employeeIds: [p.id, m.id],
          message: `${p.fullName} reports to ${m.fullName}, who is serving notice.`,
        });
    }
    if (p.dottedLineManagerId) {
      const d = byId.get(p.dottedLineManagerId);
      if (!d || !isCurrent(d.status))
        problems.push({
          kind: "DOTTED_LEFT",
          severity: "warning",
          employeeIds: [p.id],
          message: `${p.fullName}'s dotted-line manager ${d ? `${d.fullName} has left` : "can't be found"}.`,
        });
    }
  }

  for (const loop of findCycles(reportingEdges(list)))
    problems.push({
      kind: "CYCLE",
      severity: "danger",
      employeeIds: loop,
      message: `Reporting loop: ${[...loop, loop[0]].map(name).join(" → ")}.`,
    });
  return problems;
}

export async function getHierarchyProblems(ctx: AppContext): Promise<HierarchyResult<HierarchyProblem[]>> {
  const no = denied(ctx, "hierarchy.manage");
  if (no) return no;
  const [list, tops] = await Promise.all([loadPeople(prisma, ctx.tenant.id), topLevelIds(ctx.tenant.id)]);
  return ok(findProblems(list, tops));
}

// ─── History ───────────────────────────────────────────────────────────────

export async function getLineHistory(ctx: AppContext, input: { employeeId: string }): Promise<HierarchyResult<{ employeeName: string; rows: HistoryRow[] }>> {
  if (!can(ctx.roles, "hierarchy.manage") && !can(ctx.roles, "employee.view.all")) return fail(403, NO_ACCESS);
  const tenantId = ctx.tenant.id;
  const emp = await prisma.employee.findFirst({ where: { id: input?.employeeId ?? "", tenantId }, select: { id: true, fullName: true } });
  if (!emp) return fail(404, "We couldn't find that employee.");
  const changes = await prisma.reportingLineChange.findMany({
    where: { tenantId, employeeId: emp.id },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
  });
  const ids = [...new Set(changes.flatMap((c) => [c.oldManagerId, c.newManagerId]).filter((x): x is string => !!x))];
  const managers = ids.length
    ? await prisma.employee.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, fullName: true } })
    : [];
  const mName = new Map(managers.map((m) => [m.id, m.fullName]));
  const users = await creatorNames(tenantId, changes.map((c) => c.createdById));
  return ok({
    employeeName: emp.fullName,
    rows: changes.map((c) => ({
      id: c.id,
      lineType: c.lineType,
      status: c.status,
      oldManagerName: c.oldManagerId ? (mName.get(c.oldManagerId) ?? "Someone") : null,
      newManagerName: c.newManagerId ? (mName.get(c.newManagerId) ?? "Someone") : null,
      effectiveFrom: isoDate(c.effectiveFrom),
      reason: c.reason,
      createdBy: c.createdById ? (users.get(c.createdById) ?? null) : null,
      createdAt: c.createdAt.toISOString(),
      batchId: c.batchId,
    })),
  });
}

// ─── Org chart ─────────────────────────────────────────────────────────────

const chartSelect = {
  id: true,
  fullName: true,
  preferredName: true,
  photoUrl: true,
  status: true,
  reportingManagerId: true,
  dottedLineManagerId: true,
  departmentId: true,
  department: { select: { name: true } },
  branch: { select: { name: true } },
  designation: { select: { name: true, level: true } },
} satisfies Prisma.EmployeeSelect;

type ChartRow = Prisma.EmployeeGetPayload<{ select: typeof chartSelect }>;

async function loadChartPeople(tenantId: string, statuses: EmployeeStatus[]): Promise<ChartRow[]> {
  return prisma.employee.findMany({ where: { tenantId, status: { in: statuses } }, select: chartSelect, orderBy: { fullName: "asc" } });
}

/** Directory-level fields only (spec §3.3): no contact, personal or pay data. */
function toOrgPeople(rows: ChartRow[]): OrgPerson[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return rows.map((r) => {
    const dotted = r.dottedLineManagerId ? byId.get(r.dottedLineManagerId) : undefined;
    return {
      id: r.id,
      name: r.fullName,
      shortName: shortNameOf(r.fullName, r.preferredName),
      photoUrl: r.photoUrl,
      designation: r.designation?.name ?? null,
      designationLevel: r.designation?.level ?? null,
      department: r.department?.name ?? null,
      branch: r.branch?.name ?? null,
      status: r.status,
      managerId: r.reportingManagerId,
      dottedManager: dotted ? { id: dotted.id, name: dotted.fullName } : null,
    };
  });
}

// Lazy loading (2,500+ people): the page gets the top ORG_INITIAL_LEVELS levels
// plus the path to a focused person; expanding a node fetches its children
// (getOrgSubtree), and department members load when a department is opened.
// A node whose children.length < directCount has children still to fetch.

export const ORG_INITIAL_LEVELS = 3;

/** Department node without its member list (members load on demand). */
export type LazyDeptNode = Omit<DeptNode, "children"> & { memberCount: number; children: LazyDeptNode[] };

export type LazyOrgChartData = Omit<OrgChartData, "departments" | "unassigned"> & {
  departments: LazyDeptNode[];
  unassignedCount: number;
  /** The ?focus person, if they are on the chart. */
  focusId: string | null;
  /** Department ids from the top down to the focus person's department ("__none" = no department). */
  focusDeptPath: string[];
};

/** Copies the forest keeping `levels` levels, plus the children of every id in `open`. */
export function pruneOrgForest(forest: OrgNode[], levels: number, open: Set<string> = new Set()): OrgNode[] {
  const walk = (n: OrgNode, depth: number): OrgNode => ({
    ...n,
    children: depth < levels - 1 || open.has(n.id) ? n.children.map((c) => walk(c, depth + 1)) : [],
  });
  return forest.map((r) => walk(r, 0));
}

type ChartModel = {
  rows: ChartRow[];
  people: OrgPerson[];
  forest: OrgNode[];
  nodeById: Map<string, OrgNode>;
  parentOf: Map<string, string | null>;
};

async function loadChartModel(tenantId: string): Promise<ChartModel> {
  const rows = await loadChartPeople(tenantId, CHART_STATUSES);
  const people = toOrgPeople(rows);
  const forest = buildOrgForest(people);
  const nodeById = new Map<string, OrgNode>();
  const parentOf = new Map<string, string | null>();
  const walk = (n: OrgNode, parent: string | null) => {
    nodeById.set(n.id, n);
    parentOf.set(n.id, parent);
    n.children.forEach((c) => walk(c, n.id));
  };
  forest.forEach((r) => walk(r, null));
  return { rows, people, forest, nodeById, parentOf };
}

function ancestorsOf(parentOf: Map<string, string | null>, id: string): string[] {
  const out: string[] = [];
  const seen = new Set([id]);
  let cur = parentOf.get(id) ?? null;
  while (cur && !seen.has(cur)) {
    out.push(cur);
    seen.add(cur);
    cur = parentOf.get(cur) ?? null;
  }
  return out;
}

type DeptRow = { id: string; name: string; code: string; parentId: string | null; headId: string | null };

function loadChartDepartments(tenantId: string): Promise<DeptRow[]> {
  return prisma.department.findMany({
    where: { tenantId, isActive: true },
    select: { id: true, name: true, code: true, parentId: true, headId: true },
    orderBy: { name: "asc" },
  });
}

/** Department ids from the top down to `deptId` (guarded against parent loops). */
function deptPath(depts: DeptRow[], deptId: string | null): string[] {
  const byId = new Map(depts.map((d) => [d.id, d]));
  if (!deptId || !byId.has(deptId)) return ["__none"];
  const out: string[] = [];
  const seen = new Set<string>();
  let cur: string | null = deptId;
  while (cur && byId.has(cur) && !seen.has(cur)) {
    out.unshift(cur);
    seen.add(cur);
    const parent: string | null = byId.get(cur)!.parentId;
    cur = parent && parent !== cur ? parent : null;
  }
  return out;
}

/**
 * The org chart for anyone with `orgchart.view`: the top three levels of the
 * reporting forest (plus the path to `focusId`) and the department tree with
 * headcounts. Directory-level fields only.
 */
export async function getOrgChart(ctx: AppContext, input: { focusId?: string | null } = {}): Promise<HierarchyResult<LazyOrgChartData>> {
  const no = denied(ctx, "orgchart.view");
  if (no) return no;
  const tenantId = ctx.tenant.id;
  const [model, depts] = await Promise.all([loadChartModel(tenantId), loadChartDepartments(tenantId)]);
  const { rows, people, forest, nodeById, parentOf } = model;

  const focusId = input.focusId && nodeById.has(input.focusId) ? input.focusId : null;
  const open = new Set<string>(focusId ? [focusId, ...ancestorsOf(parentOf, focusId)] : []);
  const pruned = pruneOrgForest(forest, ORG_INITIAL_LEVELS, open);

  // Department tree (Department.parentId), guarded against bad parent loops. Counts only.
  const countOf = new Map<string, number>();
  let unassignedCount = 0;
  const deptIds = new Set(depts.map((d) => d.id));
  for (const r of rows) {
    if (r.departmentId && deptIds.has(r.departmentId)) countOf.set(r.departmentId, (countOf.get(r.departmentId) ?? 0) + 1);
    else unassignedCount++;
  }
  const personById = new Map(people.map((p) => [p.id, p]));
  const childrenOf = new Map<string | null, DeptRow[]>();
  for (const d of depts) {
    const parent = d.parentId && deptIds.has(d.parentId) && d.parentId !== d.id ? d.parentId : null;
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), d]);
  }
  const seen = new Set<string>();
  const build = (d: DeptRow): LazyDeptNode => {
    seen.add(d.id);
    const head = d.headId ? personById.get(d.headId) : undefined;
    const children = (childrenOf.get(d.id) ?? []).filter((c) => !seen.has(c.id)).map(build);
    const memberCount = countOf.get(d.id) ?? 0;
    return {
      id: d.id,
      name: d.name,
      code: d.code,
      head: head ? { id: head.id, name: head.name, designation: head.designation } : null,
      members: [],
      memberCount,
      headcount: memberCount + children.reduce((sum, c) => sum + c.headcount, 0),
      children,
    };
  };
  const departments = (childrenOf.get(null) ?? []).map(build);
  for (const d of depts) if (!seen.has(d.id)) departments.push(build(d)); // parent loop: show at top

  const focusRow = focusId ? rows.find((r) => r.id === focusId) : undefined;
  return ok({
    forest: pruned,
    departments,
    unassignedCount,
    total: people.length,
    myEmployeeId: ctx.user.employeeId,
    focusId,
    focusDeptPath: focusRow ? deptPath(depts, focusRow.departmentId) : [],
  });
}

/** One person's node with `depth` levels below it (default 2), for expanding the chart. */
export async function getOrgSubtree(ctx: AppContext, input: { rootId: string; depth?: number }): Promise<HierarchyResult<OrgNode>> {
  const no = denied(ctx, "orgchart.view");
  if (no) return no;
  const { nodeById } = await loadChartModel(ctx.tenant.id);
  const node = nodeById.get(String(input.rootId ?? ""));
  if (!node) return fail(404, "That person isn't on the org chart.");
  const depth = Math.min(10, Math.max(1, Math.floor(input.depth ?? 2)));
  return ok(pruneOrgForest([node], depth + 1)[0]);
}

/**
 * The path from the top to one person: their root with every ancestor's
 * children and their own direct reports, to merge into a lazily loaded chart.
 */
export async function getOrgPath(
  ctx: AppContext,
  input: { id: string },
): Promise<HierarchyResult<{ id: string; root: OrgNode; departmentPath: string[] }>> {
  const no = denied(ctx, "orgchart.view");
  if (no) return no;
  const T = ctx.tenant.id;
  const [{ rows, nodeById, parentOf }, depts] = await Promise.all([loadChartModel(T), loadChartDepartments(T)]);
  const id = String(input.id ?? "");
  if (!nodeById.has(id)) return fail(404, "That person isn't on the org chart.");
  const chain = [id, ...ancestorsOf(parentOf, id)];
  const root = nodeById.get(chain[chain.length - 1])!;
  const row = rows.find((r) => r.id === id);
  return ok({ id, root: pruneOrgForest([root], 1, new Set(chain))[0], departmentPath: deptPath(depts, row?.departmentId ?? null) });
}

export type OrgSearchHit = { id: string; name: string; designation: string | null; department: string | null; photoUrl: string | null };

/** Type-ahead for the org chart: up to 8 people on the chart matching name, code, designation or department. */
export async function searchOrgPeople(ctx: AppContext, input: { q: string }): Promise<HierarchyResult<OrgSearchHit[]>> {
  const no = denied(ctx, "orgchart.view");
  if (no) return no;
  const term = String(input.q ?? "").trim().slice(0, 60);
  if (!term) return ok([]);
  const ci = { contains: term, mode: "insensitive" as const };
  const rows = await prisma.employee.findMany({
    where: {
      tenantId: ctx.tenant.id,
      status: { in: CHART_STATUSES },
      OR: [{ fullName: ci }, { preferredName: ci }, { code: ci }, { designation: { name: ci } }, { department: { name: ci } }],
    },
    select: { id: true, fullName: true, photoUrl: true, designation: { select: { name: true } }, department: { select: { name: true } } },
    take: 40,
  });
  const t = term.toLowerCase();
  const score = (name: string) => {
    const n = name.toLowerCase();
    if (n.startsWith(t)) return 0;
    if (n.split(/\s+/).some((w) => w.startsWith(t))) return 1;
    if (n.includes(t)) return 2;
    return 3;
  };
  return ok(
    rows
      .sort((a, b) => score(a.fullName) - score(b.fullName) || a.fullName.localeCompare(b.fullName))
      .slice(0, 8)
      .map((r) => ({ id: r.id, name: r.fullName, designation: r.designation?.name ?? null, department: r.department?.name ?? null, photoUrl: r.photoUrl })),
  );
}

/** People directly in one department ("__none" = no department), senior first. */
export async function getDepartmentMembers(ctx: AppContext, input: { departmentId: string }): Promise<HierarchyResult<DeptNode["members"]>> {
  const no = denied(ctx, "orgchart.view");
  if (no) return no;
  const T = ctx.tenant.id;
  const deptId = String(input.departmentId ?? "");
  let where: Prisma.EmployeeWhereInput;
  if (deptId === "__none") {
    const ids = (await prisma.department.findMany({ where: { tenantId: T, isActive: true }, select: { id: true } })).map((d) => d.id);
    where = { tenantId: T, status: { in: CHART_STATUSES }, OR: [{ departmentId: null }, { departmentId: { notIn: ids } }] };
  } else {
    const dept = await prisma.department.findFirst({ where: { id: deptId, tenantId: T }, select: { id: true } });
    if (!dept) return fail(404, "That department wasn't found.");
    where = { tenantId: T, status: { in: CHART_STATUSES }, departmentId: dept.id };
  }
  const rows = await prisma.employee.findMany({
    where,
    select: { id: true, fullName: true, photoUrl: true, designation: { select: { name: true, level: true } } },
    take: 3000,
  });
  return ok(
    rows
      .sort((a, b) => (a.designation?.level ?? 999) - (b.designation?.level ?? 999) || a.fullName.localeCompare(b.fullName))
      .map((r) => ({ id: r.id, name: r.fullName, designation: r.designation?.name ?? null, photoUrl: r.photoUrl })),
  );
}

// ─── Team scope (reused by Team board / home dashboards) ───────────────────

/**
 * Ids of a manager's team: direct reports, or everyone below at any depth.
 * Current employees only (active, on notice, invited). Callers check access.
 */
export async function getTeamIds(tenantId: string, managerEmployeeId: string, allLevels: boolean): Promise<string[]> {
  const edges = await prisma.employee.findMany({
    where: { tenantId, status: { in: CURRENT_STATUSES } },
    select: { id: true, reportingManagerId: true },
  });
  if (!allLevels) return edges.filter((e) => e.reportingManagerId === managerEmployeeId).map((e) => e.id);
  return [...getReportingTree(reportingEdges(edges), managerEmployeeId)];
}

/**
 * The manager's node with their team below it (one level, or all levels).
 * Directory-level fields only. Returns null if the manager isn't current.
 */
export async function getTeamTree(tenantId: string, managerEmployeeId: string, allLevels: boolean): Promise<OrgNode | null> {
  const rows = await loadChartPeople(tenantId, CURRENT_STATUSES);
  const forest = buildOrgForest(toOrgPeople(rows));
  const node = flattenForest(forest).find((n) => n.id === managerEmployeeId);
  if (!node) return null;
  if (allLevels) return node;
  return { ...node, children: node.children.map((c) => ({ ...c, children: [] })) };
}
