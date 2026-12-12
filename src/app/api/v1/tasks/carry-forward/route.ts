import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { carryForward } from "@/lib/services/tasks/tasks";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TaskIdsRequestSchema, type TaskCountResponse } from "@/shared/tasks";

// POST /api/v1/tasks/carry-forward {taskIds}: moves open tasks to each
// assignee's next working day at the same time (original due is kept for KPIs).
export const POST = authed(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx }) => {
  const body = await readBody(req, TaskIdsRequestSchema);
  const count = await call(() => carryForward(ctx, body.taskIds));
  return ok<TaskCountResponse>({ count, message: count ? `${count} task${count === 1 ? "" : "s"} moved to the next working day.` : "Nothing to move: those tasks are no longer open." });
});
