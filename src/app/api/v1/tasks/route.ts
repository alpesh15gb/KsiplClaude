import { ApiError, ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { can } from "@/lib/rbac";
import { createTasks } from "@/lib/services/tasks/tasks";
import { peopleByIds } from "@/lib/services/tasks/people";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { CreateTaskRequestSchema, type CreateTaskResponse } from "@/shared/tasks";
import { TASKS_SETTINGS_MANAGE } from "@/lib/modules/tasks";

const UNDO_MS = 5 * 60_000;

// POST /api/v1/tasks: assign (one task per person), add a personal task
// (personal: true) or propose one to my manager (propose: true).
// 201 when created. 200 with created: false + warnings when someone is on
// leave / holiday / week off on the due date: send again with force: true.
export const POST = authed(["tasks.self", "tasks.assign"], async (req, { ctx }) => {
  const body = await readBody(req, CreateTaskRequestSchema);
  if (body.saveAsTemplate?.scope && body.saveAsTemplate.scope !== "PERSONAL" && !can(ctx.roles, TASKS_SETTINGS_MANAGE)) {
    throw new ApiError(403, "forbidden", "Only HR Admin can save department or company templates. Save it as your own template instead.");
  }
  const now = new Date();
  const r = await call(() => createTasks(ctx, body, now));
  const created = r.taskIds.length > 0 || !!r.recurrenceRuleId;
  const needsConfirmation = !created && r.warnings.length > 0;
  let message: string;
  if (needsConfirmation) message = "Some people are away on the due date. Assign anyway, change the date or pick someone else.";
  else if (body.propose) message = "Sent to your supervisor for approval.";
  else if (body.personal) message = "Added to your tasks.";
  else if (r.recurrenceRuleId) message = r.taskIds.length ? "Repeating task set up. Today's copy is assigned." : "Repeating task set up. The first copy is created on its next day.";
  else if (r.taskIds.length === 1) {
    const name = (await peopleByIds(ctx.tenant.id, body.assigneeIds)).get(body.assigneeIds[0])?.name;
    message = name ? `Assigned to ${name}.` : "Assigned.";
  } else message = `Assigned to ${r.taskIds.length} people.`;
  const data: CreateTaskResponse = {
    created,
    needsConfirmation,
    batchId: r.batchId,
    taskIds: r.taskIds,
    warnings: r.warnings,
    recurrenceRuleId: r.recurrenceRuleId ?? null,
    templateId: r.templateId ?? null,
    undoUntil: created && !r.recurrenceRuleId && !body.personal && !body.propose ? new Date(now.getTime() + UNDO_MS).toISOString() : null,
    message,
  };
  return ok(data, undefined, { status: created ? 201 : 200 });
});
