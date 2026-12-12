import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { changeStatus } from "@/lib/services/tasks/tasks";
import { call, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import { TaskStatusRequestSchema, type TaskMutationResponse } from "@/shared/tasks";

const MESSAGE = {
  TODO: "Moved back to To do.",
  IN_PROGRESS: "Started.",
  BLOCKED: "Marked blocked. Your supervisor has been told.",
  DONE: "Marked done.",
} as const;

// POST /api/v1/tasks/:id/status {to, blockedReason?, note?, clientAt?, logMinutes?}
// Start, block (reason required; note for OTHER), done (checklist / proof rules
// apply: 422), undo Done within 15 minutes (to: TODO). 403 when not allowed.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskStatusRequestSchema);
  await call(() => changeStatus(ctx, params.id, body));
  const data: TaskMutationResponse = { task: await loadListItem(ctx, params.id), message: MESSAGE[body.to] };
  return ok(data);
});
