import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { verifyTasks } from "@/lib/services/tasks/tasks";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TaskIdsRequestSchema, type TaskCountResponse } from "@/shared/tasks";

// POST /api/v1/tasks/verify {taskIds}: bulk "checked". Tasks not in Done are skipped.
export const POST = authed(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx }) => {
  const body = await readBody(req, TaskIdsRequestSchema);
  const count = await call(() => verifyTasks(ctx, body.taskIds));
  return ok<TaskCountResponse>({ count, message: count ? `${count} task${count === 1 ? "" : "s"} marked checked.` : "Nothing to check: none of those tasks are waiting for a check." });
});
