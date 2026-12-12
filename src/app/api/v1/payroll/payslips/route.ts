import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { myPayslips } from "@/lib/services/payroll/outputs";
import { unwrap } from "@/lib/services/payroll/api-map";
import type { ApiPayslipListItem } from "@/shared/payroll";

// GET /api/v1/payroll/payslips: the caller's own published payslips, newest first.
export const GET = authed("payroll.self", async (_req, { ctx }) => ok<ApiPayslipListItem[]>(unwrap(await myPayslips(ctx))));
