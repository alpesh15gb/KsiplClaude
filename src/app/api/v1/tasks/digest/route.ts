import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { BLOCKED_REASONS, daysOverdue } from "@/lib/services/tasks/core";
import { mdDigest } from "@/lib/services/tasks/report";
import { call, iso, metrics, period, person, rollupRow } from "@/app/api/v1/tasks/_lib/api";
import { TaskDigestQuerySchema, type TaskDigestResponse } from "@/shared/tasks";
import { TASKS_REPORT_VIEW } from "@/lib/modules/tasks";

// GET /api/v1/tasks/digest?kind=daily|weekly: the MD digest (yesterday / last
// week): company line, per-supervisor and per-department tables, attention list.
export const GET = authed(["tasks.viewAll", TASKS_REPORT_VIEW], async (req, { ctx }) => {
  const q = readQuery(req, TaskDigestQuerySchema);
  const now = new Date();
  const d = await call(() => mdDigest(ctx, { kind: q.kind, now }));
  const c = d.company;
  const p = (id: string) => person(d.people.get(id));
  const data: TaskDigestResponse = {
    kind: q.kind,
    period: period(d.period),
    headline: `${q.kind === "weekly" ? "Last week" : "Yesterday"}: ${c.assigned} tasks · ${c.done} done · ${c.pending} pending · ${c.overdue} overdue${c.onTimePct !== null ? ` · on time ${c.onTimePct}%` : ""}`,
    company: metrics(c),
    companyTrend: d.companyTrend,
    managers: d.rows.map(rollupRow),
    departments: d.departments.map((r) => ({ id: r.id, name: r.name, parentId: r.parentId, depth: r.depth, headcount: r.headcount, metrics: metrics(r.metrics), trend: r.trend })),
    attention: {
      oldestOverdue: d.attention.oldestOverdue.map((t) => ({
        id: t.id,
        title: t.title,
        dueAt: iso(t.dueAt),
        originalDueAt: iso(t.originalDueAt),
        status: t.status,
        daysOverdue: t.dueAt ? daysOverdue(t.dueAt, now) : 0,
        assignee: p(t.assigneeEmployeeId),
      })),
      blocked: d.attention.blocked.map((t) => ({
        id: t.id,
        title: t.title,
        blockedAt: iso(t.blockedAt),
        blockedReason: t.blockedReason,
        blockedReasonLabel: t.blockedReason ? BLOCKED_REASONS[t.blockedReason] : null,
        assignee: p(t.assigneeEmployeeId),
      })),
      noAction: d.attention.noAction.map(p).filter((x): x is NonNullable<typeof x> => !!x),
    },
  };
  return ok(data);
});
