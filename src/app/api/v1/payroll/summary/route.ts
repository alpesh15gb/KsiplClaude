import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { myPayslips, myTax } from "@/lib/services/payroll/outputs";
import { unwrap } from "@/lib/services/payroll/api-map";
import type { ApiPayrollSummary } from "@/shared/payroll";

// GET /api/v1/payroll/summary: for the phone home screen. Latest payslip, unread count, tax at a glance.
export const GET = authed("payroll.self", async (_req, { ctx }) => {
  const slips = unwrap(await myPayslips(ctx));
  const tax = await myTax(ctx);
  const t = tax.ok && tax.data.projection ? tax.data : null;
  return ok<ApiPayrollSummary>({
    latest: slips[0] ?? null,
    unread: slips.filter((s) => s.isNew).length,
    tax: t && t.projection ? { fiscalYear: t.fiscalYear, regime: t.regime, annualTax: t.projection.annualTax, remaining: t.projection.remaining, declarationStatus: t.status as "DRAFT" | "SUBMITTED" | "VERIFIED" } : null,
  });
});
