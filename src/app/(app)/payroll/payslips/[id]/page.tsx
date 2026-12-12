import { notFound } from "next/navigation";
import { AlertTriangle, Download } from "lucide-react";
import { getContext } from "@/lib/auth/session";
import { redirect } from "next/navigation";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { BackLink } from "@/components/payroll/ui";
import { PayslipView } from "@/components/payroll/payslip-view";
import { getPayslip } from "@/lib/services/payroll/outputs";

export const metadata = { title: "Payslip" };

export default async function PayslipPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx) redirect("/login");
  const { id } = await params;
  const res = await getPayslip(ctx, id, { markViewed: true });
  if (!res.ok) {
    if (res.status === 404) notFound();
    return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  }
  const p = res.data;
  const back = p.isOwn ? { href: "/payroll/payslips", label: "My payslips" } : { href: `/payroll/runs/${p.runId}?tab=people`, label: "People in this payroll" };
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        back={<BackLink {...back} />}
        title={p.isOwn ? `Payslip, ${p.data.monthLabel}` : `${p.data.employee.name}, ${p.data.monthLabel}`}
        description={
          !p.isOwn || p.isParallel ? (
            <span className="inline-flex flex-wrap gap-1.5">
              {p.isParallel && <StatusPill tone="accent">Parallel run, not sent to the employee</StatusPill>}
              {!p.isParallel && ["COMPUTED", "IN_APPROVAL", "APPROVED", "ATTENDANCE_LOCKED", "DRAFT"].includes(p.status) && <StatusPill tone="warning">Not published yet</StatusPill>}
            </span>
          ) : undefined
        }
        actions={
          <Button asChild variant="secondary">
            <a href={`/payroll/payslips/${id}/pdf`} target="_blank" rel="noopener">
              <Download aria-hidden /> PDF
            </a>
          </Button>
        }
      />
      <PayslipView data={p.data} held={p.held} />
      {p.isOwn && (
        <p className="text-center text-xs text-fg-muted">
          Something looks wrong? Tell your HR or payroll team and they can correct it in next month&apos;s pay.
        </p>
      )}
    </div>
  );
}
