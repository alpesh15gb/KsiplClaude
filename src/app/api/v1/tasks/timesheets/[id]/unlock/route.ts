import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unlockTimesheet } from "@/lib/services/tasks/timesheets";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TimesheetUnlockRequestSchema, type TimesheetStatusResponse } from "@/shared/tasks";

// POST /api/v1/tasks/timesheets/:id/unlock {reason}: HR Admin reopens an approved
// week (it goes back to the employee as Returned).
export const POST = authed<{ id: string }>("timesheet.team", async (req, { ctx, params }) => {
  const body = await readBody(req, TimesheetUnlockRequestSchema);
  await call(() => unlockTimesheet(ctx, params.id, body.reason));
  return ok<TimesheetStatusResponse>({ id: params.id, status: "RETURNED", message: "Unlocked. The employee can edit and resubmit it." });
});
