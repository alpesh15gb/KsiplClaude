import { ApiError, ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { prisma } from "@/lib/db";
import { deleteEntry, saveEntry } from "@/lib/services/tasks/timesheets";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { entryOut, minutesFrom } from "@/app/api/v1/tasks/_lib/timesheets";
import { TimesheetEntryPatchSchema } from "@/shared/tasks";

// PATCH /api/v1/tasks/timesheets/entries/:id: change an entry (send only what
// changed). The date can move only within the same week. 409 when the week is
// submitted or approved.
export const PATCH = authed<{ id: string }>(["timesheet.self", "timesheet.team"], async (req, { ctx, params }) => {
  const body = await readBody(req, TimesheetEntryPatchSchema);
  const cur = await prisma.timesheetEntry.findFirst({ where: { id: params.id, tenantId: ctx.tenant.id } });
  if (!cur) throw new ApiError(404, "not_found", "That entry no longer exists. Refresh and try again.");
  const pick = <K extends "taskId" | "projectId" | "activityTypeId" | "note" | "billable" | "qsKind" | "qsItemId" | "qsStage">(k: K) => (k in body ? (body[k] ?? null) : cur[k]);
  const minutes = body.minutes !== undefined || body.hours !== undefined ? minutesFrom(body) : cur.minutes;
  await call(() =>
    saveEntry(ctx, {
      id: cur.id,
      employeeId: cur.employeeId,
      workDate: body.workDate ?? cur.workDate.toISOString().slice(0, 10),
      minutes,
      taskId: pick("taskId"),
      projectId: pick("projectId"),
      activityTypeId: pick("activityTypeId"),
      note: pick("note"),
      billable: pick("billable"),
      qsKind: pick("qsKind"),
      qsItemId: pick("qsItemId"),
      qsStage: pick("qsStage"),
    }),
  );
  return ok({ entry: await entryOut(ctx, cur.id), message: "Saved." });
});

// DELETE /api/v1/tasks/timesheets/entries/:id
export const DELETE = authed<{ id: string }>(["timesheet.self", "timesheet.team"], async (_req, { ctx, params }) => {
  await call(() => deleteEntry(ctx, params.id));
  return ok({ deleted: true, message: "Entry removed." });
});
