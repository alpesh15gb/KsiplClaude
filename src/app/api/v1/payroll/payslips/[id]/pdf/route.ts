import { authed } from "@/lib/api/auth";
import { getPayslip } from "@/lib/services/payroll/outputs";
import { unwrap } from "@/lib/services/payroll/api-map";
import { payslipPdf } from "@/lib/services/payroll/pdf";

// GET /api/v1/payroll/payslips/{id}/pdf: the payslip as an A4 PDF.
export const GET = authed<{ id: string }>(null, async (_req, { ctx, params }) => {
  const v = unwrap(await getPayslip(ctx, params.id, { markViewed: true }));
  const bytes = payslipPdf(v.data);
  const name = `payslip-${v.data.month}-${(v.data.employee.code ?? "employee").replace(/[^A-Za-z0-9_-]/g, "")}.pdf`;
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${name}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
});
