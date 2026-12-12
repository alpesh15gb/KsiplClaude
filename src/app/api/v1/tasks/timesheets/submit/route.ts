import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { prisma } from "@/lib/db";
import { istDateKey } from "@/lib/services/tasks/core";
import { periodFor, submitTimesheet } from "@/lib/services/tasks/timesheets";
import { call, needEmployee } from "@/app/api/v1/tasks/_lib/api";
import { TimesheetSubmitRequestSchema, type TimesheetStatusResponse } from "@/shared/tasks";

// POST /api/v1/tasks/timesheets/submit {date?, note?}: submit the week containing
// `date` (default today) to my reporting manager. With nobody to approve, it is
// approved at once. 409 when already submitted; note is required on red-flag
// days when the company asks for it.
export const POST = authed("timesheet.self", async (req, { ctx }) => {
  const me = needEmployee(ctx);
  const body = await readBody(req, TimesheetSubmitRequestSchema);
  const dateKey = body.date ?? istDateKey(new Date());
  const r = await call(() => submitTimesheet(ctx, dateKey, body.note ?? null));
  const emp = await prisma.employee.findFirst({ where: { id: me, tenantId: ctx.tenant.id }, select: { departmentId: true } });
  const range = await periodFor(ctx.tenant.id, dateKey, emp?.departmentId);
  const sheet = await prisma.timesheet.findUnique({ where: { tenantId_employeeId_periodStart: { tenantId: ctx.tenant.id, employeeId: me, periodStart: new Date(`${range.fromKey}T00:00:00Z`) } }, select: { id: true } });
  const status = r.status as TimesheetStatusResponse["status"];
  return ok<TimesheetStatusResponse>({ id: sheet?.id ?? null, status, message: status === "SUBMITTED" ? "Submitted for approval." : "Saved and approved (no approver is set for you)." });
});
