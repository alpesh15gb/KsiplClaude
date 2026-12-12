import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { listNotifications, markRead } from "@/lib/services/tasks/notify";
import { needEmployee } from "@/app/api/v1/tasks/_lib/api";
import { WorkNotificationsReadRequestSchema } from "@/shared/tasks";

// POST /api/v1/tasks/notifications/read {ids?}: mark these (or, without ids, all) as read.
export const POST = authed(["tasks.self", "tasks.assign", "timesheet.self", "timesheet.team"], async (req, { ctx }) => {
  const me = needEmployee(ctx);
  const body = await readBody(req, WorkNotificationsReadRequestSchema);
  await markRead(ctx.tenant.id, me, body.ids);
  const { unread } = await listNotifications(ctx.tenant.id, me, 1);
  return ok({ unread, message: "Marked as read." });
});
