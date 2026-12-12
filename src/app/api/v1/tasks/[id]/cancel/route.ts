import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { cancelTask } from "@/lib/services/tasks/tasks";
import { call, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import { TaskCancelRequestSchema, type TaskMutationResponse } from "@/shared/tasks";

// POST /api/v1/tasks/:id/cancel {reason, note?}: assigner or manager in scope
// (or the owner of a personal task). Can be restored within 7 days.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskCancelRequestSchema);
  await call(() => cancelTask(ctx, params.id, body.reason, body.note ?? null));
  const data: TaskMutationResponse = { task: await loadListItem(ctx, params.id), message: "Cancelled. You can restore it within 7 days." };
  return ok(data);
});
