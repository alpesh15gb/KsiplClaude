import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { listNotifications } from "@/lib/services/tasks/notify";
import { needEmployee } from "@/app/api/v1/tasks/_lib/api";
import { WorkNotificationsQuerySchema, type WorkNotification } from "@/shared/tasks";

// GET /api/v1/tasks/notifications?limit=30: the task & timesheet bell, newest
// first. Items held for quiet hours (21:00–08:00 IST) appear at 08:00.
// meta: { unread, limit }.
export const GET = authed(["tasks.self", "tasks.assign", "timesheet.self", "timesheet.team"], async (req, { ctx }) => {
  const me = needEmployee(ctx);
  const q = readQuery(req, WorkNotificationsQuerySchema);
  const r = await listNotifications(ctx.tenant.id, me, q.limit);
  const items: WorkNotification[] = r.items.map((n) => ({
    id: n.id,
    kind: n.kind,
    title: n.title,
    body: n.body,
    href: n.href,
    taskId: n.taskId,
    count: n.count,
    read: !!n.readAt,
    createdAt: n.createdAt.toISOString(),
  }));
  return ok(items, { unread: r.unread, limit: q.limit });
});
