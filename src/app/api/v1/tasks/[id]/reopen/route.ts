import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { reopenTask } from "@/lib/services/tasks/tasks";
import { call, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import { TaskReopenRequestSchema, type TaskMutationResponse } from "@/shared/tasks";

// POST /api/v1/tasks/:id/reopen {reason, note?, due?}: verifier or manager sends
// a Done / Verified task back to To do (Verified only within 7 days).
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskReopenRequestSchema);
  await call(() => reopenTask(ctx, params.id, body));
  const data: TaskMutationResponse = { task: await loadListItem(ctx, params.id), message: "Reopened. They've been told why." };
  return ok(data);
});
