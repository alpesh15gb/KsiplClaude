import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { teamBoard } from "@/lib/services/tasks/report";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { call, listItem, metrics, period, person, personRow } from "@/app/api/v1/tasks/_lib/api";
import { TaskBoardQuerySchema, type TaskBoardResponse } from "@/shared/tasks";
import { TASKS_REPORT_VIEW } from "@/lib/modules/tasks";

// GET /api/v1/tasks/board?period=today&scope=direct|all&manager=&from=&to=
//   &projectId=&categoryId=&priority=&person=&assignedByMe=true&status=&page=&pageSize=
// The live done/pending board for my team (or a manager's board, read-only, for
// MD / HR / a manager above). Same numbers as the 7 pm summary. tasks are paged
// (meta: page, pageSize, total, hasMore); people and totals are always complete.
export const GET = authed(["tasks.assign", "tasks.viewAll", TASKS_REPORT_VIEW], async (req, { ctx }) => {
  const q = readQuery(req, TaskBoardQuerySchema);
  const now = new Date();
  const [b, settings] = await Promise.all([
    call(() =>
      teamBoard(ctx, {
        period: q.period,
        custom: q.from && q.to ? { from: q.from, to: q.to } : undefined,
        scope: q.scope,
        managerId: q.manager ?? null,
        filters: { projectId: q.projectId, categoryId: q.categoryId, priority: q.priority, personId: q.person, assignedByMe: q.assignedByMe, status: q.status },
        now,
      }),
    ),
    getTaskSettings(ctx.tenant.id),
  ]);
  const start = (q.page - 1) * q.pageSize;
  const page = b.tasks.slice(start, start + q.pageSize);
  const maps = { people: b.peopleMap, projects: b.projects };
  const data: TaskBoardResponse = {
    period: period(b.period),
    total: metrics(b.total),
    people: b.people.map(personRow),
    tasks: page.map((t) => listItem(t, maps, now, settings.dueSoonMinutes)),
    readOnly: b.readOnly,
    manager: person(b.manager),
    scopeSize: b.scopeSize,
    asAt: now.toISOString(),
  };
  return ok(data, { page: q.page, pageSize: q.pageSize, total: b.tasks.length, hasMore: start + page.length < b.tasks.length });
});
