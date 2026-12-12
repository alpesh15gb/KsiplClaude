import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { undoCreate } from "@/lib/services/tasks/tasks";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TaskUndoRequestSchema, type TaskCountResponse } from "@/shared/tasks";

// POST /api/v1/tasks/undo {taskIds}: within 5 minutes of assigning, deletes
// the tasks (still To do) without notifying anyone. 409 when it's too late.
export const POST = authed(["tasks.self", "tasks.assign"], async (req, { ctx }) => {
  const body = await readBody(req, TaskUndoRequestSchema);
  const count = await call(() => undoCreate(ctx, body.taskIds));
  return ok<TaskCountResponse>({ count, message: count === 1 ? "Undone." : `Undone: ${count} tasks removed.` });
});
