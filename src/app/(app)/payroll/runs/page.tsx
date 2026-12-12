import Link from "next/link";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody } from "@/components/ui/card";
import { BackLink, RunStatusPill, rupees } from "@/components/payroll/ui";
import { listRuns } from "@/lib/services/payroll/run";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Payroll history" };

export default async function RunsPage() {
  const ctx = await requirePermission(["payroll.view", "payroll.approve", "reports.payroll"]);
  const res = await listRuns(ctx);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader back={<BackLink href="/payroll" label="Payroll" />} title="Payroll history" description="Every month, with its files and payslips." />
      <Card>
        <CardBody>
          {res.data.length === 0 ? (
            <EmptyState icon={CalendarClock} title="No payroll has been run yet." />
          ) : (
            <ul className="divide-y divide-border">
              {res.data.map((r) => (
                <li key={r.id}>
                  <Link href={`/payroll/runs/${r.id}`} className="flex items-center justify-between gap-3 py-3 hover:text-primary">
                    <div className="min-w-0">
                      <p className="font-medium">{r.monthLabel}</p>
                      <p className="text-xs text-fg-muted">{r.headcount} people{r.payDate ? ` · pay date ${formatDate(r.payDate)}` : ""}</p>
                      <div className="mt-1"><RunStatusPill status={r.status} label={r.statusLabel} parallel={r.isParallel} /></div>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tnum">{rupees(r.net)}</p>
                      <p className="text-xs text-fg-muted tnum">cost {rupees(r.employerCost)}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
