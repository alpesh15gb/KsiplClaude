import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { getPayslip } from "@/lib/services/payroll/outputs";
import { toApiPayslip, unwrap } from "@/lib/services/payroll/api-map";
import type { ApiPayslip } from "@/shared/payroll";

// GET /api/v1/payroll/payslips/{id}: one payslip. Employees see only their own published ones;
// opening your own marks it read.
export const GET = authed<{ id: string }>(null, async (_req, { ctx, params }) => {
  const v = unwrap(await getPayslip(ctx, params.id, { markViewed: true }));
  return ok<ApiPayslip>(toApiPayslip(params.id, v));
});
