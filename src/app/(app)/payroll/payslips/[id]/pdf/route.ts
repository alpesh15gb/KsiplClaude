// Payslip as a PDF (web, cookie session).
import { getContext } from "@/lib/auth/session";
import { getPayslip } from "@/lib/services/payroll/outputs";
import { payslipPdf } from "@/lib/services/payroll/pdf";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in again.", { status: 401 });
  const { id } = await params;
  const res = await getPayslip(ctx, id, { markViewed: true });
  if (!res.ok) return new Response(res.error, { status: res.status, headers: { "content-type": "text/plain; charset=utf-8" } });
  const bytes = payslipPdf(res.data.data);
  const name = `Payslip_${res.data.data.employee.code ?? "employee"}_${res.data.data.month}.pdf`;
  return new Response(Buffer.from(bytes), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "private, no-store" },
  });
}
