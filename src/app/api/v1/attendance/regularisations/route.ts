import { ok, readBody, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { createRegularisation, listRegularisations, regularisationRoute } from "@/lib/services/attendance/regularisation";
import {
  RegularisationListQuerySchema,
  RegularisationRequestSchema,
  type RegularisationCreated,
  type RegularisationListResponse,
} from "@/shared/attendance";
import { needEmployee, toApiRegularisation, unwrap } from "../_lib/map";

// GET /api/v1/attendance/regularisations?month=YYYY-MM&status=: my requests (newest first), with the monthly
// limit and who a new one goes to.
export const GET = authed("attendance.self", async (req, { ctx }) => {
  needEmployee(ctx);
  const q = readQuery(req, RegularisationListQuerySchema);
  const [rows, route] = await Promise.all([
    listRegularisations(ctx, { scope: "self", month: q.month, status: q.status }),
    regularisationRoute(ctx),
  ]);
  return ok<RegularisationListResponse>({
    items: unwrap(rows).map(toApiRegularisation),
    monthlyLimit: route.monthlyLimit,
    usedThisMonth: route.usedThisMonth,
    windowDays: route.windowDays,
    goesTo: route.label,
  });
});

// POST /api/v1/attendance/regularisations: raise a fix / on duty / WFH / exempt request (201). A manager marking
// their team, or HR, is applied at once (status APPROVED).
export const POST = authed(["attendance.self", "attendance.team", "attendance.manage"], async (req, { ctx }) => {
  const body = await readBody(req, RegularisationRequestSchema);
  needEmployee(ctx, body.employeeId);
  const r = await createRegularisation(ctx, body);
  const data = unwrap(r);
  return ok<RegularisationCreated>({ ...data, message: (r.ok && r.message) || (data.status === "APPROVED" ? "Saved." : `Sent to ${data.goesTo}.`) }, undefined, { status: 201 });
});
