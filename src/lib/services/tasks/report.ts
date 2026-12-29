// The done/pending report in its three forms (spec §7.8): the live board, the
// manager's end-of-day summary and the MD roll-up / digest. Same numbers
// everywhere because they all go through computeMetrics().
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { getReportingTree, type Edge } from "@/lib/hierarchy";
import {
  OPEN_STATUSES,
  computeMetrics,
  daysOverdue,
  isDone,
  isOverdue,
  istDateKey,
  isWeekOff,
  previousPeriod,
  resolvePeriod,
  summaryHeadline,
  trend,
  type MetricTask,
  type Metrics,
  type Period,
  type PeriodKey,
  type TaskStatusKey,
} from "./core";
import { ACTIVE, peopleByIds, punchedToday, seesAllTasks, shiftInfo, teamScopeIds, type PersonLite } from "./people";
import { taskListSelect, projectsByIds, type TaskListRow } from "./tasks";
import { getTaskSettings } from "./settings";
import { deliverEmail, notify } from "./notify";

export type BoardFilters = {
  projectId?: string | null;
  categoryId?: string | null;
  priority?: "LOW" | "NORMAL" | "HIGH" | null;
  personId?: string | null;
  assignedByMe?: boolean;
  status?: "done" | "pending" | "in_progress" | "blocked" | "overdue" | "awaiting" | null;
};

export type BoardOptions = {
  period?: PeriodKey;
  custom?: { from: string; to: string };
  scope?: "direct" | "all";
  /** MD/HR drill-down: show this manager's board read-only. */
  managerId?: string | null;
  filters?: BoardFilters;
  now?: Date;
};

export type PersonRow = {
  person: PersonLite;
  metrics: Metrics;
  todo: number;
  badges: ("not_punched" | "on_leave" | "week_off")[];
  isManager: boolean;
};

const metricOf = (t: TaskListRow): MetricTask => ({
  id: t.id,
  status: t.status as TaskStatusKey,
  dueAt: t.dueAt,
  originalDueAt: t.originalDueAt,
  doneAt: t.doneAt,
  isPrivate: t.isPrivate,
  cancelReason: t.cancelReason,
  verifiedAt: t.verifiedAt,
  verificationRequired: t.verificationRequired,
});

/**
 * Excludes pending and rejected proposals. Written as an OR with null on
 * purpose: `NOT: { proposalStatus: { in: [...] } }` is SQL `NOT (x IN (...))`,
 * which is NULL for ordinary tasks (proposalStatus null) and drops them all.
 */
const COUNTABLE: Prisma.TaskWhereInput = { OR: [{ proposalStatus: null }, { proposalStatus: "APPROVED" }] };

/** Tasks relevant to a period: due in it, older still open, or done in it. */
function periodWhere(p: Period, now: Date): Prisma.TaskWhereInput {
  return {
    isPrivate: false,
    AND: [COUNTABLE],
    OR: [
      { originalDueAt: { gte: p.start, lt: p.end } },
      { status: { in: [...OPEN_STATUSES] }, originalDueAt: { lt: p.start } },
      { doneAt: { gte: p.start, lt: p.end } },
      // upcoming (due after the period) for "Upcoming" counts on today's board
      ...(p.end > now ? [{ status: { in: [...OPEN_STATUSES] }, originalDueAt: { gte: p.end, lt: new Date(p.end.getTime() + 7 * 86400_000) } }] : []),
    ],
  };
}

export async function loadEdges(tenantId: string) {
  const rows = await prisma.employee.findMany({ where: { tenantId, status: { in: [...ACTIVE] } }, select: { id: true, reportingManagerId: true, departmentId: true } });
  return { edges: rows.map((r) => ({ id: r.id, managerId: r.reportingManagerId })) as Edge[], rows };
}

function applyFilters(rows: TaskListRow[], f: BoardFilters | undefined, me: string | null, now: Date): TaskListRow[] {
  if (!f) return rows;
  return rows.filter((t) => {
    if (f.projectId && t.projectId !== f.projectId) return false;
    if (f.categoryId && t.categoryId !== f.categoryId) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (f.personId && t.assigneeEmployeeId !== f.personId) return false;
    if (f.assignedByMe && t.assignedByEmployeeId !== me) return false;
    return true;
  });
}

export function statusBucket(t: Pick<TaskListRow, "status" | "dueAt" | "verificationRequired">, now: Date): "done" | "in_progress" | "blocked" | "pending" | "cancelled" {
  if (t.status === "CANCELLED") return "cancelled";
  if (isDone(t.status as TaskStatusKey)) return "done";
  if (t.status === "BLOCKED") return "blocked";
  if (t.status === "IN_PROGRESS") return "in_progress";
  return "pending";
}

export type Board = Awaited<ReturnType<typeof teamBoard>>;

/** The supervisor's live board (spec §7.4 D) for their team, or a drill-down for MD/HR. */
export async function teamBoard(ctx: AppContext, opts: BoardOptions = {}) {
  const now = opts.now ?? new Date();
  const period = resolvePeriod(opts.period ?? "today", now, opts.custom);
  const myId = ctx.employee?.id ?? null;
  let readOnly = false;
  let manager: PersonLite | null = null;
  let scopeIds: Set<string>;
  const { edges } = await loadEdges(ctx.tenant.id);
  if (opts.managerId && opts.managerId !== myId) {
    const inMyTree = myId ? getReportingTree(edges, myId).has(opts.managerId) : false;
    if (!seesAllTasks(ctx) && !inMyTree) throw new Error("forbidden");
    const tree = opts.scope === "all" ? getReportingTree(edges, opts.managerId) : new Set(edges.filter((e) => e.managerId === opts.managerId).map((e) => e.id));
    scopeIds = tree;
    manager = (await peopleByIds(ctx.tenant.id, [opts.managerId])).get(opts.managerId) ?? null;
    readOnly = !inMyTree || seesAllTasks(ctx);
    if (inMyTree) readOnly = false;
  } else {
    scopeIds = teamScopeIds(ctx, opts.scope ?? "direct");
  }
  const ids = [...scopeIds];
  const settings = await getTaskSettings(ctx.tenant.id);
  const [rowsRaw, people, punched, shifts] = await Promise.all([
    ids.length
      ? prisma.task.findMany({ where: { tenantId: ctx.tenant.id, assigneeEmployeeId: { in: ids }, ...periodWhere(period, now) }, select: taskListSelect, orderBy: [{ dueAt: "asc" }], take: 5000 })
      : Promise.resolve([] as TaskListRow[]),
    peopleByIds(ctx.tenant.id, ids),
    punchedToday(ctx.tenant.id, ids, now),
    shiftInfo(ctx.tenant.id, ids, now),
  ]);
  const rows = applyFilters(rowsRaw, opts.filters, myId, now);
  const directOfMe = new Set(edges.filter((e) => e.managerId && scopeIds.has(e.managerId)).map((e) => e.managerId!));
  const today = istDateKey(now);

  const byPerson = new Map<string, TaskListRow[]>();
  for (const t of rows) {
    const arr = byPerson.get(t.assigneeEmployeeId) ?? [];
    arr.push(t);
    byPerson.set(t.assigneeEmployeeId, arr);
  }
  const personRows: PersonRow[] = ids
    .map((id) => {
      const person = people.get(id);
      if (!person) return null;
      const list = byPerson.get(id) ?? [];
      const metrics = computeMetrics(list.map(metricOf), period, now, { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime });
      const todo = list.filter((t) => t.status === "TODO" && statusInPending(t, period, now)).length;
      const badges: PersonRow["badges"] = [];
      const sh = shifts.get(id);
      if (sh && isWeekOff(today, sh.weekOff)) badges.push("week_off");
      else if (!punched.has(id)) badges.push("not_punched");
      return { person, metrics, todo, badges, isManager: directOfMe.has(id) || edges.some((e) => e.managerId === id) };
    })
    .filter((x): x is PersonRow => !!x)
    .sort((a, b) => b.metrics.overdue - a.metrics.overdue || b.metrics.pending - a.metrics.pending || a.person.name.localeCompare(b.person.name));

  const total = computeMetrics(rows.map(metricOf), period, now, { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime });
  // Board columns: only tasks that matter for the period (pending + done in period).
  const visible = rows.filter((t) => t.status !== "CANCELLED" && (statusInPending(t, period, now) || (t.doneAt && t.doneAt >= period.start && t.doneAt < period.end)));
  const status = opts.filters?.status;
  const filtered = status
    ? visible.filter((t) => {
        const b = statusBucket(t, now);
        if (status === "overdue") return isOverdue({ status: t.status as TaskStatusKey, dueAt: t.dueAt }, now);
        if (status === "awaiting") return t.status === "DONE" && t.verificationRequired;
        if (status === "pending") return b !== "done";
        return b === status;
      })
    : visible;
  const sorted = [...filtered].sort((a, b) => {
    const ao = isOverdue({ status: a.status as TaskStatusKey, dueAt: a.dueAt }, now) ? 0 : 1;
    const bo = isOverdue({ status: b.status as TaskStatusKey, dueAt: b.dueAt }, now) ? 0 : 1;
    return ao - bo || (a.dueAt?.getTime() ?? 0) - (b.dueAt?.getTime() ?? 0);
  });
  const projects = await projectsByIds(ctx.tenant.id, sorted.map((t) => t.projectId));
  const assigners = await peopleByIds(ctx.tenant.id, sorted.map((t) => t.assignedByEmployeeId));
  for (const [k, v] of assigners) if (!people.has(k)) people.set(k, v);

  return { period, total, people: personRows, tasks: sorted, peopleMap: people, projects, readOnly, manager, scopeSize: ids.length, now };
}

function statusInPending(t: TaskListRow, p: Period, now: Date): boolean {
  if (isDone(t.status as TaskStatusKey) || t.status === "CANCELLED") return false;
  const o = (t.originalDueAt ?? t.dueAt)?.getTime();
  if (o === undefined) return false;
  return o < p.end.getTime() || (p.end > now && o < p.end.getTime());
}

// ─── MD roll-up (spec §7.6 A) ─────────────────────────────────────────────

export type RollupRow = {
  manager: PersonLite;
  teamSize: number;
  presentPct: number | null;
  metrics: Metrics;
  prevCompletion: number | null;
  trend: "up" | "down" | "flat" | null;
  subManagers: number;
};

export async function rollup(ctx: AppContext, opts: { period?: PeriodKey; custom?: { from: string; to: string }; allManagers?: boolean; underId?: string | null; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const period = resolvePeriod(opts.period ?? "today", now, opts.custom);
  const prev = previousPeriod(period);
  const { edges } = await loadEdges(ctx.tenant.id);
  const managerIds = new Set(edges.filter((e) => e.managerId).map((e) => e.managerId!));
  const root = opts.underId ?? ctx.employee?.id ?? null;
  let list: string[];
  if (opts.allManagers || !root) list = [...managerIds];
  else list = edges.filter((e) => e.managerId === root && managerIds.has(e.id)).map((e) => e.id);
  if (!seesAllTasks(ctx)) {
    const mine = ctx.employee ? getReportingTree(edges, ctx.employee.id) : new Set<string>();
    list = list.filter((id) => mine.has(id));
  }
  const settings = await getTaskSettings(ctx.tenant.id);
  const earliest = prev.start;
  const tasks = await prisma.task.findMany({
    where: {
      tenantId: ctx.tenant.id,
      isPrivate: false,
      AND: [COUNTABLE],
      OR: [{ originalDueAt: { gte: earliest, lt: period.end } }, { status: { in: [...OPEN_STATUSES] }, originalDueAt: { lt: period.start } }, { doneAt: { gte: earliest, lt: period.end } }],
    },
    select: { id: true, status: true, dueAt: true, originalDueAt: true, doneAt: true, isPrivate: true, cancelReason: true, verifiedAt: true, verificationRequired: true, teamManagerIdSnapshot: true, departmentIdSnapshot: true, assigneeEmployeeId: true, blockedAt: true, title: true },
  });
  const allPeople = [...new Set(edges.map((e) => e.id))];
  const punched = await punchedToday(ctx.tenant.id, allPeople, now);
  const people = await peopleByIds(ctx.tenant.id, list);
  const rows: RollupRow[] = [];
  for (const mId of list) {
    const tree = getReportingTree(edges, mId);
    const snapIds = new Set([mId, ...tree]);
    const mine = tasks.filter((t) => (t.teamManagerIdSnapshot && snapIds.has(t.teamManagerIdSnapshot) && t.assigneeEmployeeId !== mId) || (tree.has(t.assigneeEmployeeId) && !t.teamManagerIdSnapshot));
    const metrics = computeMetrics(mine as MetricTask[], period, now, { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime });
    const pm = computeMetrics(mine as MetricTask[], prev, now, { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime });
    const present = [...tree].filter((id) => punched.has(id)).length;
    rows.push({
      manager: people.get(mId)!,
      teamSize: tree.size,
      presentPct: tree.size ? Math.round((present / tree.size) * 100) : null,
      metrics,
      prevCompletion: pm.completionPct,
      trend: trend(metrics.completionPct, pm.completionPct),
      subManagers: [...tree].filter((id) => managerIds.has(id)).length,
    });
  }
  rows.sort((a, b) => b.metrics.overdue - a.metrics.overdue || b.metrics.pending - a.metrics.pending);
  const company = computeMetrics(tasks as MetricTask[], period, now, { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime });
  const companyPrev = computeMetrics(tasks as MetricTask[], prev, now, { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime });
  const presentAll = allPeople.length ? Math.round((allPeople.filter((id) => punched.has(id)).length / allPeople.length) * 100) : null;
  return { period, rows: rows.filter((r) => r.manager), company, companyTrend: trend(company.completionPct, companyPrev.completionPct), presentPct: presentAll, tasks, now };
}

/** Same columns per department; a department includes its child departments. */
export async function departmentRollup(ctx: AppContext, opts: { period?: PeriodKey; custom?: { from: string; to: string }; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const period = resolvePeriod(opts.period ?? "today", now, opts.custom);
  const prev = previousPeriod(period);
  const settings = await getTaskSettings(ctx.tenant.id);
  const depts = await prisma.department.findMany({ where: { tenantId: ctx.tenant.id, isActive: true }, select: { id: true, name: true, parentId: true } });
  const tasks = await prisma.task.findMany({
    where: { tenantId: ctx.tenant.id, isPrivate: false, AND: [COUNTABLE], OR: [{ originalDueAt: { gte: prev.start, lt: period.end } }, { status: { in: [...OPEN_STATUSES] }, originalDueAt: { lt: period.start } }, { doneAt: { gte: prev.start, lt: period.end } }] },
    select: { id: true, status: true, dueAt: true, originalDueAt: true, doneAt: true, isPrivate: true, cancelReason: true, verifiedAt: true, departmentIdSnapshot: true, assigneeEmployeeId: true },
  });
  const childrenOf = new Map<string, string[]>();
  for (const d of depts) if (d.parentId) childrenOf.set(d.parentId, [...(childrenOf.get(d.parentId) ?? []), d.id]);
  const subtree = (id: string): Set<string> => {
    const out = new Set([id]);
    const stack = [...(childrenOf.get(id) ?? [])];
    while (stack.length) {
      const x = stack.pop()!;
      if (out.has(x)) continue;
      out.add(x);
      stack.push(...(childrenOf.get(x) ?? []));
    }
    return out;
  };
  const headcount = await prisma.employee.groupBy({ by: ["departmentId"], where: { tenantId: ctx.tenant.id, status: { in: [...ACTIVE] } }, _count: true });
  const hc = new Map(headcount.map((h) => [h.departmentId, h._count]));
  const rows = depts
    .map((d) => {
      const ids = subtree(d.id);
      const mine = tasks.filter((t) => t.departmentIdSnapshot && ids.has(t.departmentIdSnapshot)) as MetricTask[];
      const metrics = computeMetrics(mine, period, now, { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime });
      const pm = computeMetrics(mine, prev, now);
      return { id: d.id, name: d.name, parentId: d.parentId, depth: depthOf(d.id, depts), headcount: [...ids].reduce((s, x) => s + (hc.get(x) ?? 0), 0), metrics, trend: trend(metrics.completionPct, pm.completionPct) };
    })
    .filter((r) => r.metrics.assigned > 0 || r.metrics.pending > 0 || r.parentId === null);
  return { period, rows };
}

function depthOf(id: string, depts: { id: string; parentId: string | null }[]): number {
  let d = 0;
  let cur = depts.find((x) => x.id === id);
  while (cur?.parentId && d < 10) {
    d++;
    cur = depts.find((x) => x.id === cur!.parentId);
  }
  return d;
}

// ─── End-of-day summary (spec §7.8) ──────────────────────────────────────

export async function endOfDaySummary(ctx: AppContext, opts: { dateKey?: string; managerId?: string; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const dateKey = opts.dateKey ?? istDateKey(now);
  const board = await teamBoard(ctx, { period: "custom", custom: { from: dateKey, to: dateKey }, scope: "direct", managerId: opts.managerId, now });
  const p = board.period;
  const pending = board.tasks.filter((t) => !isDone(t.status as TaskStatusKey) && t.status !== "CANCELLED");
  const groups = new Map<string, { person: PersonLite; today: TaskListRow[]; older: TaskListRow[] }>();
  for (const t of pending) {
    const person = board.peopleMap.get(t.assigneeEmployeeId);
    if (!person) continue;
    const g = groups.get(person.id) ?? { person, today: [], older: [] };
    if ((t.originalDueAt ?? t.dueAt)! < p.start) g.older.push(t);
    else g.today.push(t);
    groups.set(person.id, g);
  }
  const done = board.tasks.filter((t) => isDone(t.status as TaskStatusKey));
  // Sub-manager lines: one per direct report who has a team.
  const { edges } = await loadEdges(ctx.tenant.id);
  const subManagers = board.people.filter((r) => edges.some((e) => e.managerId === r.person.id));
  const subLines = [];
  if (subManagers.length) {
    const r = await rollup(ctx, { period: "custom", custom: { from: dateKey, to: dateKey }, underId: opts.managerId ?? ctx.employee?.id, now });
    for (const row of r.rows) subLines.push(row);
  }
  return {
    ...board,
    dateKey,
    headline: summaryHeadline(board.total, dateKey === istDateKey(now) ? "Today" : formatDayLabel(dateKey)),
    pendingGroups: [...groups.values()].sort((a, b) => b.older.length + b.today.length - (a.older.length + a.today.length)),
    done,
    subLines,
    daysOverdue: (t: TaskListRow) => (t.dueAt ? daysOverdue(t.dueAt, now) : 0),
  };
}

export function formatDayLabel(key: string) {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });
}

/**
 * Job: at the summary time, store a snapshot per manager with a team and
 * notify them. Skipped on the manager's week off; no push when all clear.
 */
export async function runEndOfDaySummaries(tenantId: string, now = new Date()) {
  const dateKey = istDateKey(now);
  const settings = await getTaskSettings(tenantId);
  const { edges } = await loadEdges(tenantId);
  const managers = [...new Set(edges.filter((e) => e.managerId).map((e) => e.managerId!))];
  const shifts = await shiftInfo(tenantId, managers, now);
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  const users = await prisma.user.findMany({ where: { tenantId, employeeId: { in: managers } }, select: { employeeId: true, email: true } });
  const emailOf = new Map(users.map((u) => [u.employeeId!, u.email]));
  let sent = 0;
  for (const mId of managers) {
    if (isWeekOff(dateKey, shifts.get(mId)!.weekOff)) continue;
    const ctx = await systemContextFor(tenant, mId, edges);
    const s = await endOfDaySummary(ctx, { dateKey, now });
    const periodStart = new Date(`${dateKey}T00:00:00Z`);
    await prisma.taskSummarySnapshot.upsert({
      where: { tenantId_kind_recipientEmployeeId_periodStart: { tenantId, kind: "MANAGER_EOD", recipientEmployeeId: mId, periodStart } },
      update: { headline: s.headline, metrics: snapshotMetrics(s), pendingTaskIds: s.pendingGroups.flatMap((g) => [...g.today, ...g.older].map((t) => t.id)), generatedAt: now },
      create: { tenantId, kind: "MANAGER_EOD", recipientEmployeeId: mId, scopeManagerId: mId, periodStart, periodEnd: periodStart, headline: s.headline, metrics: snapshotMetrics(s), pendingTaskIds: s.pendingGroups.flatMap((g) => [...g.today, ...g.older].map((t) => t.id)) },
    });
    if (s.total.assigned === 0 && s.total.pending === 0) continue;
    await notify({ tenantId, to: mId, kind: "task.eod_summary", title: "Your team's day", body: s.headline, href: `/tasks/report/summary?date=${dateKey}`, urgent: true }, now);
    await prisma.taskSummarySnapshot.update({ where: { tenantId_kind_recipientEmployeeId_periodStart: { tenantId, kind: "MANAGER_EOD", recipientEmployeeId: mId, periodStart } }, data: { sentAt: now } });
    if (settings.eodEmailCopy && (await deliverEmail(emailOf.get(mId) ?? null, `Team summary ${formatDayLabel(dateKey)}`, emailText(s)))) {
      await prisma.taskSummarySnapshot.update({ where: { tenantId_kind_recipientEmployeeId_periodStart: { tenantId, kind: "MANAGER_EOD", recipientEmployeeId: mId, periodStart } }, data: { emailedAt: now } });
    }
    sent++;
  }
  return { managers: managers.length, sent };
}

function snapshotMetrics(s: Awaited<ReturnType<typeof endOfDaySummary>>) {
  return {
    total: s.total,
    people: s.people.map((p) => ({ id: p.person.id, name: p.person.name, assigned: p.metrics.assigned, done: p.metrics.done, pending: p.metrics.pending, overdue: p.metrics.overdue, onTimePct: p.metrics.onTimePct })),
  } as unknown as Prisma.InputJsonValue;
}

function emailText(s: Awaited<ReturnType<typeof endOfDaySummary>>) {
  const lines = [s.headline, ""];
  for (const g of s.pendingGroups) {
    lines.push(`${g.person.name}:`);
    for (const t of [...g.older, ...g.today]) lines.push(`  - ${t.title}${t.status === "BLOCKED" ? " (blocked)" : ""}`);
  }
  return lines.join("\n");
}

/** A minimal context so jobs can reuse the same queries as the screens. */
async function systemContextFor(tenant: AppContext["tenant"], employeeId: string, edges: Edge[]): Promise<AppContext> {
  const directIds = new Set(edges.filter((e) => e.managerId === employeeId).map((e) => e.id));
  const teamIds = tenant.managerScopeAllLevels ? getReportingTree(edges, employeeId) : directIds;
  const emp = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { id: true, fullName: true, preferredName: true, photoUrl: true, code: true } });
  const user = await prisma.user.findFirst({ where: { employeeId }, select: { id: true } });
  const roles = (await prisma.userRole.findMany({ where: { userId: user?.id ?? "__", revokedAt: null } })).map((r) => r.role);
  const appRoles = [...roles, ...(directIds.size ? (["MANAGER"] as const) : []), "EMPLOYEE" as const];
  return {
    sessionId: "system",
    user: { id: user?.id ?? "system", name: emp.fullName, email: null, phone: null, employeeId, mustChangePassword: false },
    roles: appRoles,
    primaryRole: appRoles[0],
    actor: { userId: user?.id ?? "system", roles: appRoles, employeeId, teamIds, directIds },
    tenant,
    employee: { id: emp.id, fullName: emp.fullName, preferredName: emp.preferredName, photoUrl: emp.photoUrl, code: emp.code, designation: null },
  };
}

// ─── MD digest (spec §7.8) ───────────────────────────────────────────────

export async function mdDigest(ctx: AppContext, opts: { kind?: "daily" | "weekly"; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const weekly = opts.kind === "weekly";
  const period: PeriodKey = weekly ? "last_week" : "yesterday";
  const r = await rollup(ctx, { period, allManagers: false, now });
  const d = await departmentRollup(ctx, { period, now });
  // Attention list
  const open = await prisma.task.findMany({
    where: { tenantId: ctx.tenant.id, isPrivate: false, status: { in: [...OPEN_STATUSES] }, dueAt: { lt: now }, AND: [COUNTABLE] },
    select: { id: true, title: true, dueAt: true, originalDueAt: true, assigneeEmployeeId: true, status: true, blockedAt: true, teamManagerIdSnapshot: true },
    orderBy: { originalDueAt: "asc" },
    take: 5,
  });
  const blocked = await prisma.task.findMany({
    where: { tenantId: ctx.tenant.id, status: "BLOCKED", blockedAt: { lt: new Date(now.getTime() - 24 * 3600_000) } },
    select: { id: true, title: true, assigneeEmployeeId: true, blockedAt: true, blockedReason: true, teamManagerIdSnapshot: true },
    orderBy: { blockedAt: "asc" },
    take: 10,
  });
  const yKey = istDateKey(new Date(now.getTime() - 86400_000));
  const snaps = await prisma.taskSummarySnapshot.findMany({ where: { tenantId: ctx.tenant.id, kind: "MANAGER_EOD", periodStart: new Date(`${yKey}T00:00:00Z`), actedAt: null } });
  const noAction = snaps.filter((s) => s.pendingTaskIds.length > 0).map((s) => s.recipientEmployeeId);
  const people = await peopleByIds(ctx.tenant.id, [...open.map((t) => t.assigneeEmployeeId), ...blocked.map((t) => t.assigneeEmployeeId), ...noAction]);
  return { ...r, departments: d.rows, attention: { oldestOverdue: open, blocked, noAction }, people, weekly };
}

export async function runMdDigests(tenantId: string, kind: "daily" | "weekly", now = new Date()) {
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: tenantId } });
  const mds = await prisma.userRole.findMany({ where: { tenantId, role: "MD", revokedAt: null }, include: { user: { select: { employeeId: true, email: true } } } });
  const { edges } = await loadEdges(tenantId);
  const settings = await getTaskSettings(tenantId);
  let sent = 0;
  for (const md of mds) {
    const empId = md.user.employeeId;
    if (!empId) continue;
    const ctx = await systemContextFor(tenant, empId, edges);
    ctx.roles = ["MD", ...ctx.roles.filter((r) => r !== "MD")];
    ctx.actor.roles = ctx.roles;
    const dg = await mdDigest(ctx, { kind, now });
    const key = dg.period.fromKey;
    const headline = `${kind === "weekly" ? "Last week" : "Yesterday"}: ${dg.company.assigned} tasks · ${dg.company.done} done · ${dg.company.pending} pending · ${dg.company.overdue} overdue${dg.company.onTimePct !== null ? ` · on time ${dg.company.onTimePct}%` : ""}`;
    await prisma.taskSummarySnapshot.upsert({
      where: { tenantId_kind_recipientEmployeeId_periodStart: { tenantId, kind: kind === "weekly" ? "MD_WEEKLY" : "MD_DAILY", recipientEmployeeId: empId, periodStart: new Date(`${key}T00:00:00Z`) } },
      update: { headline, metrics: { company: dg.company, rows: dg.rows.map((x) => ({ id: x.manager.id, name: x.manager.name, ...x.metrics })) } as unknown as Prisma.InputJsonValue, generatedAt: now, sentAt: now },
      create: { tenantId, kind: kind === "weekly" ? "MD_WEEKLY" : "MD_DAILY", recipientEmployeeId: empId, periodStart: new Date(`${key}T00:00:00Z`), periodEnd: new Date(`${dg.period.toKey}T00:00:00Z`), headline, metrics: { company: dg.company } as unknown as Prisma.InputJsonValue, sentAt: now },
    });
    await notify({ tenantId, to: empId, kind: "task.md_digest", title: kind === "weekly" ? "Weekly work digest" : "Daily work digest", body: headline, href: `/tasks/report/rollup?tab=digest&kind=${kind}`, urgent: true }, now);
    if (settings.eodEmailCopy) await deliverEmail(md.user.email, kind === "weekly" ? "Weekly work digest" : "Daily work digest", headline);
    sent++;
  }
  return { sent };
}

/** History of stored summaries for a recipient ("what the 7 pm summary said"). */
export async function summaryHistory(ctx: AppContext, limit = 14) {
  if (!ctx.employee) return [];
  return prisma.taskSummarySnapshot.findMany({ where: { tenantId: ctx.tenant.id, recipientEmployeeId: ctx.employee.id }, orderBy: { periodStart: "desc" }, take: limit });
}
