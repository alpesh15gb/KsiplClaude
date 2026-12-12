import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { withdrawTimesheet } from "@/lib/services/tasks/timesheets";
import { call } from "@/app/api/v1/tasks/_lib/api";
import type { TimesheetStatusResponse } from "@/shared/tasks";

// POST /api/v1/tasks/timesheets/:id/withdraw: take back a submitted week to edit it.
export const POST = authed<{ id: string }>("timesheet.self", async (_req, { ctx, params }) => {
  await call(() => withdrawTimesheet(ctx, params.id));
  return ok<TimesheetStatusResponse>({ id: params.id, status: "WITHDRAWN", message: "Withdrawn. You can edit and submit it again." });
});
