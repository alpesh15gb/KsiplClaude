import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { saveEntry } from "@/lib/services/tasks/timesheets";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { entryOut, minutesFrom } from "@/app/api/v1/tasks/_lib/timesheets";
import { TimesheetEntryRequestSchema } from "@/shared/tasks";

// POST /api/v1/tasks/timesheets/entries {workDate, minutes | hours, taskId?, projectId?,
// activityTypeId?, note?, billable?, employeeId?}: log time (min 15 minutes, max
// 24 h a day, no future dates). employeeId = a manager logging for a team member. 201.
export const POST = authed(["timesheet.self", "timesheet.team"], async (req, { ctx }) => {
  const body = await readBody(req, TimesheetEntryRequestSchema);
  const minutes = minutesFrom(body);
  const e = await call(() =>
    saveEntry(ctx, {
      workDate: body.workDate,
      minutes,
      taskId: body.taskId ?? null,
      projectId: body.projectId ?? null,
      activityTypeId: body.activityTypeId ?? null,
      note: body.note ?? null,
      billable: body.billable ?? null,
      qsKind: body.qsKind ?? null,
      qsItemId: body.qsItemId ?? null,
      qsStage: body.qsStage ?? null,
      employeeId: body.employeeId ?? null,
    }),
  );
  return ok({ entry: await entryOut(ctx, e.id), message: "Saved." }, undefined, { status: 201 });
});
