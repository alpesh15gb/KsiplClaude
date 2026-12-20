// Full and final settlement statement as a PDF (web, cookie session).
import { getContext } from "@/lib/auth/session";
import { settlementForPdf } from "@/lib/services/payroll/settlement";
import { settlementPdf } from "@/lib/services/payroll/settlement-pdf";

export async function GET(_req: Request, { params }: { params: Promise<{ employeeId: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in again.", { status: 401 });
  const { employeeId } = await params;
  const res = await settlementForPdf(ctx, employeeId);
  if (!res.ok) return new Response(res.error, { status: res.status, headers: { "content-type": "text/plain; charset=utf-8" } });
  const bytes = settlementPdf(res.data);
  const name = `Final_settlement_${res.data.employee.code}.pdf`;
  return new Response(Buffer.from(bytes), {
    headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${name}"`, "cache-control": "private, no-store" },
  });
}
