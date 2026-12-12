import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { decideTimesheet } from "@/lib/services/tasks/timesheets";
import { call } from "@/app/api/v1/tasks/_lib/api";
import { TimesheetDecisionRequestSchema, type TimesheetStatusResponse } from "@/shared/tasks";

// POST /api/v1/tasks/timesheets/:id/decision {decision: approve|return, comment?, entryComments?}
// The person's manager approves (locks the week) or returns it with a comment
// (required). Same effect as deciding it in the Approvals inbox. 409 when it
// isn't waiting any more.
export const POST = authed<{ id: string }>("timesheet.team", async (req, { ctx, params }) => {
  const body = await readBody(req, TimesheetDecisionRequestSchema);
  await call(() => decideTimesheet(ctx, params.id, body.decision, body.comment ?? null, new Date(), body.entryComments ?? {}));
  return ok<TimesheetStatusResponse>(
    body.decision === "approve"
      ? { id: params.id, status: "APPROVED", message: "Timesheet approved and locked." }
      : { id: params.id, status: "RETURNED", message: "Timesheet sent back with your comment." },
  );
});
