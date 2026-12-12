import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { reassignTask } from "@/lib/services/tasks/tasks";
import { peopleByIds } from "@/lib/services/tasks/people";
import { call, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import { TaskReassignRequestSchema, type TaskMutationResponse } from "@/shared/tasks";

// POST /api/v1/tasks/:id/reassign {toEmployeeId, reason?}: moves an open task
// to someone else in my scope; status goes back to To do. Both people are told.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskReassignRequestSchema);
  await call(() => reassignTask(ctx, params.id, body.toEmployeeId, body.reason ?? null));
  const name = (await peopleByIds(ctx.tenant.id, [body.toEmployeeId])).get(body.toEmployeeId)?.name;
  const data: TaskMutationResponse = { task: await loadListItem(ctx, params.id), message: name ? `Moved to ${name}.` : "Reassigned." };
  return ok(data);
});
