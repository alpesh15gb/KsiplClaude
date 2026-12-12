// Tasks done vs pending (spec §11.4 Tasks: Task done / pending, Overdue tasks). Counts go
// through the tasks module's computeMetrics(), so they match the Work report board.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { OPEN_STATUSES, computeMetrics, daysOverdue, isOverdue, resolvePeriod, STATUS_LABEL, type MetricTask, type Metrics, type TaskStatusKey } from "@/lib/services/tasks/core";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { fmtCount, fmtRange, isoOf, peopleInScope, scopeLabel, type ReportAccess } from "./common";
import type { ReportColumn, ReportData, ReportFilters, ReportRow } from "./types";

/** Same rule as the Work report: pending and rejected proposals don't count. */
const COUNTABLE: Prisma.TaskWhereInput = { OR: [{ proposalStatus: null }, { proposalStatus: "APPROVED" }] };

const metricCols: ReportColumn[] = [
  { key: "assigned", label: "Due in period", kind: "int" },
  { key: "done", label: "Done", kind: "int" },
  { key: "pending", label: "Pending", kind: "int" },
  { key: "overdue", label: "Overdue", kind: "int" },
  { key: "inProgress", label: "In progress", kind: "int", wide: true },
  { key: "blocked", label: "Blocked", kind: "int", wide: true },
  { key: "completion", label: "Done %", kind: "percent" },
  { key: "onTime", label: "On time %", kind: "percent", wide: true },
];

function metricRow(m: Metrics): ReportRow {
  return { assigned: m.assigned, done: m.done, pending: m.pending, overdue: m.overdue, inProgress: m.inProgress, blocked: m.blocked, completion: m.completionPct, onTime: m.onTimePct };
}

export async function tasksReport(ctx: AppContext, a: ReportAccess, f: ReportFilters, now = new Date()): Promise<Omit<ReportData, "filtersUsed" | "key" | "title">> {
  const T = ctx.tenant.id;
  const period = resolvePeriod("custom", now, { from: f.from, to: f.to });
  const people = await peopleInScope(ctx, a, f, { from: f.from, to: f.to });
  const ids = people.map((p) => p.id);
  const byId = new Map(people.map((p) => [p.id, p]));
  const settings = await getTaskSettings(T);
  const opts = { excludeLeaveFromOnTime: settings.excludeLeaveDaysFromOnTime };

  const tasks = ids.length
    ? await prisma.task.findMany({
        where: {
          tenantId: T,
          assigneeEmployeeId: { in: ids },
          isPrivate: false,
          AND: [COUNTABLE],
          OR: [
            { originalDueAt: { gte: period.start, lt: period.end } },
            { status: { in: [...OPEN_STATUSES] }, originalDueAt: { lt: period.start } },
            { doneAt: { gte: period.start, lt: period.end } },
          ],
        },
        select: { id: true, title: true, status: true, dueAt: true, originalDueAt: true, doneAt: true, isPrivate: true, cancelReason: true, verifiedAt: true, verificationRequired: true, assigneeEmployeeId: true, teamManagerIdSnapshot: true, priority: true },
        take: 50_000,
      })
    : [];
  const asMetric = (t: (typeof tasks)[number]) => ({ ...t, status: t.status as TaskStatusKey }) as MetricTask;

  // ── By person ──
  const byPerson = new Map<string, typeof tasks>();
  const bySup = new Map<string, typeof tasks>();
  for (const t of tasks) {
    byPerson.set(t.assigneeEmployeeId, [...(byPerson.get(t.assigneeEmployeeId) ?? []), t]);
    // The supervisor the task was given under (kept on the task), else today's manager.
    const sup = t.teamManagerIdSnapshot ?? byId.get(t.assigneeEmployeeId)?.managerId ?? "none";
    bySup.set(sup, [...(bySup.get(sup) ?? []), t]);
  }
  const nameIds = new Set([...bySup.keys(), ...people.map((p) => p.managerId ?? "none")]);
  nameIds.delete("none");
  const supNames = new Map(
    (await prisma.employee.findMany({ where: { tenantId: T, id: { in: [...nameIds] } }, select: { id: true, fullName: true, code: true } })).map((e) => [e.id, e]),
  );

  let personRows: ReportRow[] = [];
  for (const [pid, list] of byPerson) {
    const p = byId.get(pid);
    if (!p) continue;
    const m = computeMetrics(list.map(asMetric), period, now, opts);
    if (!m.assigned && !m.pending && !m.alsoCompleted) continue;
    personRows.push({ name: p.name, code: p.code, department: p.department, supervisor: p.managerId ? (supNames.get(p.managerId)?.fullName ?? null) : null, ...metricRow(m) });
  }
  if (f.status === "OVERDUE") personRows = personRows.filter((r) => Number(r.overdue) > 0);
  if (f.status === "PENDING") personRows = personRows.filter((r) => Number(r.pending) > 0);
  personRows.sort((x, y) => Number(y.overdue) - Number(x.overdue) || Number(y.pending) - Number(x.pending) || String(x.name).localeCompare(String(y.name)));

  // ── By supervisor ──
  const supRows: ReportRow[] = [...bySup.entries()]
    .map(([sid, list]): ReportRow => {
      const m = computeMetrics(list.map(asMetric), period, now, opts);
      const s = supNames.get(sid);
      return { group: s?.fullName ?? "No supervisor", code: s?.code ?? null, people: new Set(list.map((t) => t.assigneeEmployeeId)).size, ...metricRow(m) };
    })
    .filter((r) => Number(r.assigned) || Number(r.pending))
    .sort((x, y) => Number(y.overdue) - Number(x.overdue) || Number(y.pending) - Number(x.pending) || String(x.group).localeCompare(String(y.group)));

  const total = computeMetrics(tasks.map(asMetric), period, now, opts);

  // ── Overdue list ──
  const overdue = tasks
    .filter((t) => isOverdue({ status: t.status as TaskStatusKey, dueAt: t.dueAt }, now))
    .sort((x, y) => (x.dueAt?.getTime() ?? 0) - (y.dueAt?.getTime() ?? 0))
    .slice(0, 1000)
    .map((t) => {
      const p = byId.get(t.assigneeEmployeeId);
      return {
        title: t.title,
        name: p?.name ?? "Unknown",
        code: p?.code ?? "",
        due: isoOf(new Date(t.dueAt!.getTime() + 5.5 * 3600_000)),
        days: daysOverdue(t.dueAt!, now),
        status: STATUS_LABEL[t.status as TaskStatusKey] ?? t.status,
        priority: t.priority === "HIGH" ? "High" : t.priority === "LOW" ? "Low" : "Normal",
      };
    });

  return {
    periodLabel: fmtRange(f.from, f.to),
    scopeLabel: scopeLabel(a, people.length),
    tiles: [
      { label: "Due in period", value: fmtCount(total.assigned), hint: total.alsoCompleted ? `${total.alsoCompleted} older tasks also finished` : undefined, tone: "primary" },
      { label: "Done", value: fmtCount(total.done), hint: total.completionPct === null ? undefined : `${total.completionPct}% of what was due`, tone: total.done ? "success" : undefined },
      { label: "Pending", value: fmtCount(total.pending), hint: total.blocked ? `${total.blocked} blocked` : "Includes older open tasks", tone: total.pending ? "warning" : undefined },
      { label: "Overdue", value: fmtCount(total.overdue), tone: total.overdue ? "danger" : undefined },
      { label: "On time", value: total.onTimePct === null ? "—" : `${total.onTimePct}%`, hint: "Done by the original due date" },
    ],
    tables: [
      {
        key: "supervisors",
        title: "By supervisor",
        description: "Tasks count under the supervisor they were given under. Most overdue first.",
        columns: [{ key: "group", label: "Supervisor", sub: { key: "code", label: "Employee code" } }, { key: "people", label: "People", kind: "int" }, ...metricCols],
        rows: supRows,
        totals: supRows.length ? { group: "Total", ...metricRow(total) } : undefined,
        empty: "No tasks were due or open in this period.",
      },
      {
        key: "people",
        title: "By person",
        description: "Most overdue first.",
        columns: [
          { key: "name", label: "Employee", sub: { key: "code", label: "Employee code" } },
          { key: "supervisor", label: "Supervisor", wide: true },
          { key: "department", label: "Department", wide: true },
          ...metricCols,
        ],
        rows: personRows,
        empty: f.status === "OVERDUE" ? "No one has overdue work. Nice." : f.status === "PENDING" ? "No one has pending work." : "No tasks were due or open in this period.",
      },
      {
        key: "overdue",
        title: "Overdue tasks",
        description: "Still open past the due date, oldest first.",
        columns: [
          { key: "title", label: "Task" },
          { key: "name", label: "Assigned to", sub: { key: "code", label: "Employee code" } },
          { key: "due", label: "Due", kind: "date" },
          { key: "days", label: "Days overdue", kind: "int" },
          { key: "status", label: "Status", wide: true },
          { key: "priority", label: "Priority", wide: true },
        ],
        rows: overdue,
        empty: "Nothing is overdue.",
      },
    ],
    notes: ["Personal tasks aren't counted. Pending includes tasks from before the period that are still open."],
  };
}
