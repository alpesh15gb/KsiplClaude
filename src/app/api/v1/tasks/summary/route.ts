import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { prisma } from "@/lib/db";
import { daysOverdue } from "@/lib/services/tasks/core";
import { endOfDaySummary } from "@/lib/services/tasks/report";
import { call, iso, listItem, metrics, person, personRow, rollupRow } from "@/app/api/v1/tasks/_lib/api";
import { TaskSummaryQuerySchema, type TaskSummaryResponse } from "@/shared/tasks";
import { TASKS_REPORT_VIEW } from "@/lib/modules/tasks";

// GET /api/v1/tasks/summary?date=YYYY-MM-DD&manager=
// The end-of-day summary for my direct team (or a manager's, read-only):
// headline, pending grouped by person (today / older), done list, per-person
// table, one line per sub-manager's team, and the stored 7 pm snapshot.
export const GET = authed(["tasks.assign", "tasks.viewAll", TASKS_REPORT_VIEW], async (req, { ctx }) => {
  const q = readQuery(req, TaskSummaryQuerySchema);
  const now = new Date();
  const s = await call(() => endOfDaySummary(ctx, { dateKey: q.date, managerId: q.manager, now }));
  const maps = { people: s.peopleMap, projects: s.projects };
  const withDays = (t: (typeof s.tasks)[number]) => ({ ...listItem(t, maps, now), daysOverdue: t.dueAt ? daysOverdue(t.dueAt, now) : 0 });
  const recipient = q.manager ?? ctx.employee?.id ?? null;
  const snap = recipient
    ? await prisma.taskSummarySnapshot.findUnique({
        where: { tenantId_kind_recipientEmployeeId_periodStart: { tenantId: ctx.tenant.id, kind: "MANAGER_EOD", recipientEmployeeId: recipient, periodStart: new Date(`${s.dateKey}T00:00:00Z`) } },
      })
    : null;
  if (snap && !snap.readAt && recipient === ctx.employee?.id) {
    await prisma.taskSummarySnapshot.update({ where: { id: snap.id }, data: { readAt: now } });
  }
  const data: TaskSummaryResponse = {
    date: s.dateKey,
    headline: s.headline,
    allClear: s.total.assigned === 0 && s.total.pending === 0,
    total: metrics(s.total),
    people: s.people.map(personRow),
    pendingGroups: s.pendingGroups.map((g) => ({ person: person(g.person)!, today: g.today.map(withDays), older: g.older.map(withDays) })),
    done: s.done.map((t) => listItem(t, maps, now)),
    subTeams: s.subLines.map(rollupRow),
    readOnly: s.readOnly,
    snapshot: snap ? { id: snap.id, headline: snap.headline, generatedAt: snap.generatedAt.toISOString(), sentAt: iso(snap.sentAt), actedAt: iso(snap.actedAt) } : null,
  };
  return ok(data);
});
