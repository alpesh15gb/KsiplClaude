import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { extendDue } from "@/lib/services/tasks/tasks";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TaskExtendDueRequestSchema, type TaskCountResponse } from "@/shared/tasks";

// POST /api/v1/tasks/extend-due {taskIds, date, time?}: new due date (IST);
// time defaults to the task's current due time.
export const POST = authed(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx }) => {
  const body = await readBody(req, TaskExtendDueRequestSchema);
  const count = await call(() => extendDue(ctx, body.taskIds, body.date, body.time ?? null));
  return ok<TaskCountResponse>({ count, message: `Due date changed for ${count} task${count === 1 ? "" : "s"}.` });
});
