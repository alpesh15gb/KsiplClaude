import { ApiError, ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { prisma } from "@/lib/db";
import { taskAccess, toggleChecklistItem } from "@/lib/services/tasks/tasks";
import { call, iso, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import { TaskChecklistToggleRequestSchema, type TaskChecklistItem } from "@/shared/tasks";

// POST /api/v1/tasks/:id/checklist/:itemId {done?}: tick / untick (toggles when
// `done` is left out). The first tick by the assignee starts a To do task.
export const POST = authed<{ id: string; itemId: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskChecklistToggleRequestSchema);
  const item = await prisma.taskChecklistItem.findFirst({ where: { id: params.itemId, taskId: params.id, task: { tenantId: ctx.tenant.id } }, include: { task: true } });
  // Hide items of tasks I may not see (e.g. someone's personal task) as "not found".
  if (!item || !taskAccess(ctx, item.task).canView) throw new ApiError(404, "not_found", "That item wasn't found.");
  await call(() => toggleChecklistItem(ctx, params.itemId, body.done));
  const c = await prisma.taskChecklistItem.findUniqueOrThrow({ where: { id: params.itemId } });
  const data: { item: TaskChecklistItem; task: Awaited<ReturnType<typeof loadListItem>>; message: string } = {
    item: { id: c.id, text: c.text, position: c.position, isDone: c.isDone, doneAt: iso(c.doneAt) },
    task: await loadListItem(ctx, params.id),
    message: c.isDone ? "Ticked." : "Unticked.",
  };
  return ok(data);
});
