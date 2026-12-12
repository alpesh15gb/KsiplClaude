// Screen-side glue for the done/pending report (spec §7.4 D, §7.6, §7.8):
// reads the URL, calls the report services in report.ts, and turns their
// rows into plain, serialisable view models for the client components. No new
// business rules live here; every number still comes from computeMetrics().
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { getReportingTree } from "@/lib/hierarchy";
import {
  BLOCKED_REASONS,
  PERIOD_LABEL,
  PRIORITY_LABEL,
  STATUS_LABEL,
  addDaysKey,
  computeMetrics,
  isDone,
  isOverdue,
  istDateKey,
  lateLabel,
  previousPeriod,
  type MetricTask,
  type Metrics,
  type Period,
  type PeriodKey,
  type TaskStatusKey,
} from "./core";
import { departmentRollup, loadEdges, mdDigest, rollup, teamBoard, type Board, type BoardFilters } from "./report";
import { hasDeeperTeam, punchedToday, seesAllTasks, type PersonLite } from "./people";
import { listActiveProjects, listCategories, type TaskListRow } from "./tasks";
import { getTaskSettings } from "./settings";
import type { BarCounts } from "@/components/tasks/shared";

// ─── URL parameters ──────────────────────────────────────────────────────

export const PERIOD_KEYS: PeriodKey[] = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "custom"];
export const STATUS_FILTERS = ["done", "pending", "in_progress", "blocked", "overdue", "awaiting"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export type ReportQuery = {
  period: PeriodKey;
  from?: string;
  to?: string;
  scope: "direct" | "all";
  manager?: string;
  project?: string;
  category?: string;
  priority?: "LOW" | "NORMAL" | "HIGH";
  person?: string;
  mine?: boolean;
  status?: StatusFilter;
  view?: "person" | "status";
};

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
const isId = (v: string | undefined) => (v && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : undefined);
const isKey = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined);

export function parseReportQuery(sp: SP, now = new Date()): ReportQuery {
  const p = one(sp.period) as PeriodKey | undefined;
  const period: PeriodKey = p && PERIOD_KEYS.includes(p) ? p : "today";
  const q: ReportQuery = { period, scope: one(sp.scope) === "all" ? "all" : "direct" };
  if (period === "custom") {
    const today = istDateKey(now);
    q.from = isKey(one(sp.from)) ?? today;
    q.to = isKey(one(sp.to)) ?? q.from;
  }
  q.manager = isId(one(sp.manager));
  q.project = isId(one(sp.project));
  q.category = isId(one(sp.category));
  q.person = isId(one(sp.person));
  const pr = one(sp.priority);
  if (pr === "LOW" || pr === "NORMAL" || pr === "HIGH") q.priority = pr;
  if (one(sp.mine) === "1") q.mine = true;
  const st = one(sp.status) as StatusFilter | undefined;
  if (st && STATUS_FILTERS.includes(st)) q.status = st;
  const v = one(sp.view);
  if (v === "person" || v === "status") q.view = v;
  return q;
}

/** The query as URL strings, defaults left out (for links and the client filters). */
export function queryRecord(q: ReportQuery): Record<string, string> {
  const r: Record<string, string> = {};
  if (q.period !== "today") r.period = q.period;
  if (q.period === "custom") {
    if (q.from) r.from = q.from;
    if (q.to) r.to = q.to;
  }
  if (q.scope === "all") r.scope = "all";
  if (q.manager) r.manager = q.manager;
  if (q.project) r.project = q.project;
  if (q.category) r.category = q.category;
  if (q.priority) r.priority = q.priority;
  if (q.person) r.person = q.person;
  if (q.mine) r.mine = "1";
  if (q.status) r.status = q.status;
  if (q.view) r.view = q.view;
  return r;
}

export function periodDescription(p: Period): string {
  const fmt = (k: string, year: boolean) =>
    new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  const wd = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
  const label = p.key === "custom" ? "" : `${PERIOD_LABEL[p.key]} · `;
  if (p.fromKey === p.toKey) return `${label}${wd(p.fromKey)}, ${fmt(p.fromKey, true)}`;
  return `${label}${fmt(p.fromKey, p.fromKey.slice(0, 4) !== p.toKey.slice(0, 4))} – ${fmt(p.toKey, true)}`;
}

// ─── Access ──────────────────────────────────────────────────────────────

/** Board, summary and export: supervisors, MD, and HR/Auditor read-only. */
export function canOpenReport(ctx: AppContext): boolean {
  return can(ctx.roles, "tasks.assign") || can(ctx.roles, "tasks.viewAll") || seesAllTasks(ctx);
}

/** Roll-up: MD/HR/Auditor, and managers who have managers under them. */
export async function canOpenRollup(ctx: AppContext): Promise<boolean> {
  if (seesAllTasks(ctx)) return true;
  if (!ctx.employee || !can(ctx.roles, "tasks.assign")) return false;
  if (hasDeeperTeam(ctx)) return true;
  const n = await prisma.employee.count({ where: { tenantId: ctx.tenant.id, reportingManagerId: { in: [...(ctx.actor.directIds ?? [])] }, status: { in: ["ACTIVE", "ON_NOTICE", "INVITED"] } } });
  return n > 0;
}

export function canAssignTasks(ctx: AppContext): boolean {
  return can(ctx.roles, "tasks.assign") && !!ctx.employee;
}

// ─── View models ─────────────────────────────────────────────────────────

export type TaskBucket = "todo" | "in_progress" | "blocked" | "done";

export type BoardTask = {
  id: string;
  title: string;
  status: TaskStatusKey;
  statusLabel: string;
  priority: "LOW" | "NORMAL" | "HIGH";
  dueAt: string | null;
  originalDueAt: string | null;
  doneAt: string | null;
  bucket: TaskBucket;
  overdue: boolean;
  awaiting: boolean;
  late: string | null;
  assigneeId: string;
  assigneeName: string;
  assigneePhoto: string | null;
  assignedByName: string | null;
  assignedByMe: boolean;
  project: string | null;
  category: string | null;
  carryForwardCount: number;
  reopenCount: number;
  blockedReason: string | null;
  blockedHours: number | null;
  checklist: { done: number; total: number } | null;
  olderOverdue: boolean;
};

export type PersonView = {
  id: string;
  name: string;
  code: string;
  photoUrl: string | null;
  designation: string | null;
  badges: ("not_punched" | "on_leave" | "week_off")[];
  isManager: boolean;
  metrics: Metrics;
  bar: BarCounts;
};

export type Option = { value: string; label: string };

function bucketOf(status: string): TaskBucket {
  if (status === "DONE" || status === "VERIFIED") return "done";
  if (status === "BLOCKED") return "blocked";
  if (status === "IN_PROGRESS") return "in_progress";
  return "todo";
}

export function toBoardTask(t: TaskListRow, board: Pick<Board, "peopleMap" | "projects" | "period">, now: Date, myId: string | null): BoardTask {
  const s = t.status as TaskStatusKey;
  const person = board.peopleMap.get(t.assigneeEmployeeId);
  const assigner = t.assignedByEmployeeId ? board.peopleMap.get(t.assignedByEmployeeId) : null;
  const total = t.checklist.length;
  const orig = t.originalDueAt ?? t.dueAt;
  return {
    id: t.id,
    title: t.title,
    status: s,
    statusLabel: STATUS_LABEL[s] ?? t.status,
    priority: t.priority as BoardTask["priority"],
    dueAt: t.dueAt?.toISOString() ?? null,
    originalDueAt: t.originalDueAt?.toISOString() ?? null,
    doneAt: t.doneAt?.toISOString() ?? null,
    bucket: bucketOf(t.status),
    overdue: isOverdue({ status: s, dueAt: t.dueAt }, now),
    awaiting: s === "DONE" && t.verificationRequired,
    late: t.doneAt && t.originalDueAt && isDone(s) ? lateLabel(t.doneAt, t.originalDueAt) : null,
    assigneeId: t.assigneeEmployeeId,
    assigneeName: person?.name ?? "Unknown person",
    assigneePhoto: person?.photoUrl ?? null,
    assignedByName: assigner?.name ?? null,
    assignedByMe: !!myId && t.assignedByEmployeeId === myId,
    project: t.projectId ? (board.projects.get(t.projectId)?.name ?? null) : null,
    category: t.category?.name ?? null,
    carryForwardCount: t.carryForwardCount,
    reopenCount: t.reopenCount,
    blockedReason: s === "BLOCKED" && t.blockedReason ? (BLOCKED_REASONS[t.blockedReason as keyof typeof BLOCKED_REASONS] ?? t.blockedReason) : null,
    blockedHours: s === "BLOCKED" && t.blockedAt ? Math.max(0, Math.round((now.getTime() - t.blockedAt.getTime()) / 3600_000)) : null,
    checklist: total ? { done: t.checklist.filter((c) => c.isDone).length, total } : null,
    olderOverdue: !isDone(s) && !!orig && orig < board.period.start,
  };
}

export function matchesStatus(t: BoardTask, status: StatusFilter | undefined): boolean {
  if (!status) return true;
  switch (status) {
    case "overdue":
      return t.overdue;
    case "awaiting":
      return t.awaiting;
    case "pending":
      return t.bucket !== "done";
    case "done":
      return t.bucket === "done";
    default:
      return t.bucket === status;
  }
}

export const STATUS_FILTER_LABEL: Record<StatusFilter, string> = {
  done: "Done",
  pending: "Pending",
  in_progress: "In progress",
  blocked: "Blocked",
  overdue: "Overdue",
  awaiting: "To check",
};

// ─── The live board ──────────────────────────────────────────────────────

export type BoardView = Awaited<ReturnType<typeof loadBoard>>;

function boardOptions(q: ReportQuery, now: Date) {
  const filters: BoardFilters = {
    projectId: q.project ?? null,
    categoryId: q.category ?? null,
    priority: q.priority ?? null,
    personId: q.person ?? null,
    assignedByMe: !!q.mine,
  };
  return {
    period: q.period,
    custom: q.period === "custom" ? { from: q.from!, to: q.to! } : undefined,
    scope: q.scope,
    managerId: q.manager ?? null,
    filters,
    now,
  };
}

/**
 * The board for the screen and the export. The status filter is applied here
 * (not in teamBoard) so the per-person bars always show the whole picture.
 * Throws Error("forbidden") when a drill-down is out of scope.
 */
export async function loadBoard(ctx: AppContext, q: ReportQuery, now = new Date()) {
  const board = await teamBoard(ctx, boardOptions(q, now));
  const myId = ctx.employee?.id ?? null;
  const all = board.tasks.map((t) => toBoardTask(t, board, now, myId));
  const tasks = all.filter((t) => matchesStatus(t, q.status));

  const pendingByPerson = new Map<string, BoardTask[]>();
  for (const t of all) {
    if (t.bucket === "done") continue;
    const arr = pendingByPerson.get(t.assigneeId) ?? [];
    arr.push(t);
    pendingByPerson.set(t.assigneeId, arr);
  }
  const today = istDateKey(now);
  const periodHasToday = board.period.fromKey <= today && today <= board.period.toKey;
  const people: PersonView[] = board.people.map((r) => {
    const open = pendingByPerson.get(r.person.id) ?? [];
    const overdue = open.filter((t) => t.overdue).length;
    const blocked = open.filter((t) => !t.overdue && t.bucket === "blocked").length;
    const inProgress = open.filter((t) => !t.overdue && t.bucket === "in_progress").length;
    const todo = open.filter((t) => !t.overdue && t.bucket === "todo").length;
    return {
      id: r.person.id,
      name: r.person.name,
      code: r.person.code,
      photoUrl: r.person.photoUrl,
      designation: r.person.designation,
      badges: periodHasToday ? r.badges : [],
      isManager: r.isManager,
      metrics: r.metrics,
      bar: { done: r.metrics.done, overdue, blocked, inProgress, todo },
    };
  });

  // Drill-down by MD / HR / Auditor is read-only (spec §7.6 B), even inside their own tree.
  const readOnly = board.readOnly || (!!q.manager && q.manager !== myId && seesAllTasks(ctx)) || (seesAllTasks(ctx) && !can(ctx.roles, "tasks.assign"));

  return {
    period: board.period,
    total: board.total,
    people: q.person ? people.filter((p) => p.id === q.person) : people,
    allPeople: people,
    tasks,
    allTaskCount: all.length,
    awaitingCount: all.filter((t) => t.awaiting).length,
    readOnly,
    manager: board.manager,
    scopeSize: board.scopeSize,
    hasSubManagers: board.people.some((r) => r.isManager),
    raw: board,
  };
}

export async function filterOptions(ctx: AppContext, people: PersonView[]) {
  const [projects, categories] = await Promise.all([listActiveProjects(ctx.tenant.id), listCategories(ctx.tenant.id)]);
  return {
    projects: projects.map((p) => ({ value: p.id, label: p.code ? `${p.name} (${p.code})` : p.name })) as Option[],
    categories: categories.map((c) => ({ value: c.id, label: c.name })) as Option[],
    people: [...people].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ value: p.id, label: p.name })) as Option[],
    priorities: (Object.keys(PRIORITY_LABEL) as (keyof typeof PRIORITY_LABEL)[]).map((k) => ({ value: k, label: PRIORITY_LABEL[k] })) as Option[],
  };
}

// ─── Export rows ─────────────────────────────────────────────────────────

type Row = (string | number | null | Date)[];

export function exportSheets(view: BoardView, meta: { scopeLabel: string; filtersLabel: string; generatedBy: string; now: Date }) {
  const pct = (v: number | null) => (v === null ? null : v);
  const summary: Row[] = [
    ["Person", "Employee code", "Designation", "Assigned", "Done", "Pending", "Overdue", "Blocked", "In progress", "Done on time", "On-time %", "Completion %", "Average delay (hours)", "Also completed"],
  ];
  for (const p of view.people) {
    const m = p.metrics;
    summary.push([p.name, p.code, p.designation, m.assigned, m.done, m.pending, m.overdue, m.blocked, m.inProgress, m.doneOnTime, pct(m.onTimePct), pct(m.completionPct), m.avgDelayHours, m.alsoCompleted]);
  }
  const t = view.total;
  summary.push(["Team total", null, null, t.assigned, t.done, t.pending, t.overdue, t.blocked, t.inProgress, t.doneOnTime, pct(t.onTimePct), pct(t.completionPct), t.avgDelayHours, t.alsoCompleted]);

  const list: Row[] = [
    ["Title", "Assignee", "Assigned by", "Project", "Category", "Priority", "Status", "Overdue", "Original due", "Due", "Done at", "Late by (hours)", "Carry forwards", "Blocked reason"],
  ];
  for (const x of view.tasks) {
    const lateHours = x.doneAt && x.originalDueAt ? Math.max(0, (Date.parse(x.doneAt) - Date.parse(x.originalDueAt)) / 3600_000) : null;
    list.push([
      x.title,
      x.assigneeName,
      x.assignedByName,
      x.project,
      x.category,
      PRIORITY_LABEL[x.priority],
      x.awaiting ? "Done · to check" : x.statusLabel,
      x.overdue ? "Yes" : null,
      x.originalDueAt ? new Date(x.originalDueAt) : null,
      x.dueAt ? new Date(x.dueAt) : null,
      x.doneAt ? new Date(x.doneAt) : null,
      lateHours && lateHours > 0 ? Math.round(lateHours * 100) / 100 : null,
      x.carryForwardCount,
      x.blockedReason,
    ]);
  }

  const info: Row[] = [
    ["Field", "Value"],
    ["Report", view.manager ? `Work report · ${view.manager.name}'s team` : "Work report"],
    ["Period", periodDescription(view.period)],
    ["From", new Date(`${view.period.fromKey}T00:00:00Z`)],
    ["To", new Date(`${view.period.toKey}T00:00:00Z`)],
    ["Team", meta.scopeLabel],
    ["Filters", meta.filtersLabel || "None"],
    ["Generated", meta.now],
    ["Generated by", meta.generatedBy],
    ["Note", "Times are IST. Pending = not done and due in the period or overdue from before. On-time % = done on time ÷ done."],
  ];

  return [
    { name: "Summary by person", rows: summary, widths: [28, 14, 22, 10, 8, 10, 10, 10, 12, 13, 11, 13, 20, 15] },
    { name: "Task list", rows: list, widths: [44, 24, 24, 24, 18, 10, 16, 9, 18, 18, 18, 15, 15, 28] },
    { name: "About this report", rows: info, widths: [16, 80] },
  ];
}

// ─── Roll-up (spec §7.6 A) ───────────────────────────────────────────────

export type RollupRowView = {
  id: string;
  name: string;
  photoUrl: string | null;
  designation: string | null;
  department: string | null;
  teamSize: number;
  subManagers: number;
  presentPct: number | null;
  metrics: Metrics;
  prevCompletion: number | null;
  trend: "up" | "down" | "flat" | null;
};

export type DeptRowView = { id: string; name: string; depth: number; headcount: number; metrics: Metrics; trend: "up" | "down" | "flat" | null };

export type KpiDelta = { current: Metrics; previous: Metrics; presentPct: number | null };

async function scopedKpis(ctx: AppContext, tasks: (MetricTask & { assigneeEmployeeId: string })[], period: Period, now: Date, presentAll: number | null): Promise<KpiDelta> {
  const settings = await getTaskSettings(ctx.tenant.id);
  const opts = { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime };
  let list = tasks;
  let presentPct = presentAll;
  if (!seesAllTasks(ctx)) {
    // Managers see their own tree only, never company figures.
    const { edges } = await loadEdges(ctx.tenant.id);
    const tree = ctx.employee ? getReportingTree(edges, ctx.employee.id) : new Set<string>();
    list = list.filter((t) => tree.has(t.assigneeEmployeeId));
    const ids = [...tree];
    const punched = ids.length ? await punchedToday(ctx.tenant.id, ids, now) : new Set<string>();
    presentPct = ids.length ? Math.round((ids.filter((id) => punched.has(id)).length / ids.length) * 100) : null;
  }
  return { current: computeMetrics(list, period, now, opts), previous: computeMetrics(list, previousPeriod(period), now, opts), presentPct };
}

function toRollupRow(r: { manager: PersonLite; teamSize: number; subManagers: number; presentPct: number | null; metrics: Metrics; prevCompletion: number | null; trend: RollupRowView["trend"] }): RollupRowView {
  return {
    id: r.manager.id,
    name: r.manager.name,
    photoUrl: r.manager.photoUrl,
    designation: r.manager.designation,
    department: r.manager.department,
    teamSize: r.teamSize,
    subManagers: r.subManagers,
    presentPct: r.presentPct,
    metrics: r.metrics,
    prevCompletion: r.prevCompletion,
    trend: r.trend,
  };
}

export async function loadRollup(ctx: AppContext, q: { period: PeriodKey; custom?: { from: string; to: string }; all: boolean }, now = new Date()) {
  const r = await rollup(ctx, { period: q.period, custom: q.custom, allManagers: q.all, now });
  const kpis = await scopedKpis(ctx, r.tasks as unknown as (MetricTask & { assigneeEmployeeId: string })[], r.period, now, r.presentPct);
  return { period: r.period, rows: r.rows.map(toRollupRow), kpis };
}

/** Company departments as an indented tree (MD / HR / Auditor only: the service is company-wide). */
export async function loadDepartments(ctx: AppContext, q: { period: PeriodKey; custom?: { from: string; to: string } }, now = new Date()): Promise<DeptRowView[]> {
  if (!seesAllTasks(ctx)) return [];
  const d = await departmentRollup(ctx, { period: q.period, custom: q.custom, now });
  const ids = new Set(d.rows.map((r) => r.id));
  const kids = new Map<string | null, typeof d.rows>();
  for (const row of d.rows) {
    const parent = row.parentId && ids.has(row.parentId) ? row.parentId : null;
    kids.set(parent, [...(kids.get(parent) ?? []), row]);
  }
  const out: DeptRowView[] = [];
  const walk = (parent: string | null, depth: number) => {
    const list = (kids.get(parent) ?? []).sort((a, b) => b.metrics.overdue - a.metrics.overdue || a.name.localeCompare(b.name));
    for (const row of list) {
      out.push({ id: row.id, name: row.name, depth: Math.min(depth, 6), headcount: row.headcount, metrics: row.metrics, trend: row.trend });
      walk(row.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export type DigestTask = { id: string; title: string; person: string; personId: string; since: string | null; days: number | null; note: string | null };

/** What the 8:30 am MD digest says (spec §7.8). Company-wide, so MD / HR / Auditor only. */
export async function loadDigest(ctx: AppContext, kind: "daily" | "weekly", now = new Date()) {
  const dg = await mdDigest(ctx, { kind, now });
  const settings = await getTaskSettings(ctx.tenant.id);
  const opts = { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime };
  const previous = computeMetrics(dg.tasks as unknown as MetricTask[], previousPeriod(dg.period), now, opts);
  // The service's blocked list doesn't exclude personal tasks; drop them here.
  const blockedIds = dg.attention.blocked.map((t) => t.id);
  const publicIds = blockedIds.length
    ? new Set((await prisma.task.findMany({ where: { tenantId: ctx.tenant.id, id: { in: blockedIds }, isPrivate: false }, select: { id: true } })).map((t) => t.id))
    : new Set<string>();
  const name = (id: string) => dg.people.get(id)?.name ?? "Unknown person";
  const today = istDateKey(now);
  const daysSince = (d: Date | null) => (d ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${istDateKey(d)}T00:00:00Z`)) / 86400_000)) : null);
  const oldest: DigestTask[] = dg.attention.oldestOverdue.map((t) => ({
    id: t.id,
    title: t.title,
    person: name(t.assigneeEmployeeId),
    personId: t.assigneeEmployeeId,
    since: (t.originalDueAt ?? t.dueAt)?.toISOString() ?? null,
    days: daysSince(t.originalDueAt ?? t.dueAt),
    note: t.status === "BLOCKED" ? "Blocked" : null,
  }));
  const blocked: DigestTask[] = dg.attention.blocked
    .filter((t) => publicIds.has(t.id))
    .map((t) => ({
      id: t.id,
      title: t.title,
      person: name(t.assigneeEmployeeId),
      personId: t.assigneeEmployeeId,
      since: t.blockedAt?.toISOString() ?? null,
      days: daysSince(t.blockedAt),
      note: t.blockedReason ? (BLOCKED_REASONS[t.blockedReason as keyof typeof BLOCKED_REASONS] ?? t.blockedReason) : null,
    }));
  const noAction = dg.attention.noAction.map((id) => ({ id, name: name(id), photoUrl: dg.people.get(id)?.photoUrl ?? null }));
  const c = dg.company;
  const headline = `${kind === "weekly" ? "Last week" : "Yesterday"}: ${c.assigned} tasks · ${c.done} done · ${c.pending} pending · ${c.overdue} overdue${c.onTimePct !== null ? ` · on time ${c.onTimePct}%` : ""}`;
  return { period: dg.period, company: c, previous, headline, rows: dg.rows.map(toRollupRow), oldest, blocked, noAction };
}

/** Stored summaries for the viewer, as plain rows. */
export function snapshotView(s: { id: string; kind: string; periodStart: Date; periodEnd: Date; headline: string; sentAt: Date | null; actedAt: Date | null; generatedAt: Date }) {
  const dateKey = s.periodStart.toISOString().slice(0, 10);
  return { id: s.id, kind: s.kind, dateKey, endKey: s.periodEnd.toISOString().slice(0, 10), headline: s.headline, sent: !!s.sentAt, acted: !!s.actedAt, generatedAt: s.generatedAt.toISOString() };
}

export { addDaysKey, istDateKey };

// ─── Report sub-navigation ───────────────────────────────────────────────

export type NavItem = { key: "board" | "summary" | "rollup" | "proposals"; label: string; href: string; count?: number };

export async function reportNav(ctx: AppContext): Promise<NavItem[]> {
  const items: NavItem[] = [{ key: "board", label: "Board", href: "/tasks/report" }];
  const hasTeam = !!ctx.employee && (ctx.actor.directIds?.size ?? ctx.actor.teamIds.size) > 0;
  if (hasTeam) items.push({ key: "summary", label: "End-of-day summary", href: "/tasks/report/summary" });
  if (await canOpenRollup(ctx)) items.push({ key: "rollup", label: "Roll-up", href: "/tasks/report/rollup" });
  if (canAssignTasks(ctx) && ctx.actor.teamIds.size > 0) {
    const count = await prisma.task.count({
      where: { tenantId: ctx.tenant.id, origin: "PROPOSED", proposalStatus: "PENDING", assigneeEmployeeId: { in: [...ctx.actor.teamIds] } },
    });
    items.push({ key: "proposals", label: "Proposals", href: "/tasks/report/proposals", count });
  }
  return items;
}
