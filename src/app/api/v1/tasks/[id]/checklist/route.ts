import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { addChecklistItem } from "@/lib/services/tasks/tasks";
import { call, iso } from "@/app/api/v1/tasks/_lib/api";
import { TaskChecklistAddRequestSchema, type TaskChecklistItem } from "@/shared/tasks";

// POST /api/v1/tasks/:id/checklist {text}: add an item (max 30). 201.
export const POST = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskChecklistAddRequestSchema);
  const c = await call(() => addChecklistItem(ctx, params.id, body.text));
  const item: TaskChecklistItem = { id: c.id, text: c.text, position: c.position, isDone: c.isDone, doneAt: iso(c.doneAt) };
  return ok({ item, message: "Item added." }, undefined, { status: 201 });
});
