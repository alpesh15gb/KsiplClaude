import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { restoreTask } from "@/lib/services/tasks/tasks";
import { call, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import type { TaskMutationResponse } from "@/shared/tasks";

// POST /api/v1/tasks/:id/restore: undo a cancel (within 7 days) back to the previous status.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (_req, { ctx, params }) => {
  await call(() => restoreTask(ctx, params.id));
  const data: TaskMutationResponse = { task: await loadListItem(ctx, params.id), message: "Restored." };
  return ok(data);
});
