import { ApiError, ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { verifyTasks } from "@/lib/services/tasks/tasks";
import { call, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import type { TaskMutationResponse } from "@/shared/tasks";

// POST /api/v1/tasks/:id/verify: the verifier marks a Done task as checked.
// 409 when the task isn't in Done.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (_req, { ctx, params }) => {
  const n = await call(() => verifyTasks(ctx, [params.id]));
  if (!n) throw new ApiError(409, "conflict", "Only tasks marked Done can be checked.");
  const data: TaskMutationResponse = { task: await loadListItem(ctx, params.id), message: "Marked checked." };
  return ok(data);
});
