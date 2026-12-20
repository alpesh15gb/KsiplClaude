import Link from "next/link";
import { AlertTriangle, UserMinus } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { BackLink, rupees } from "@/components/payroll/ui";
import { listSettlements } from "@/lib/services/payroll/settlement";
import { formatDate } from "@/lib/utils";

export const metadata = { title: "Final settlements" };

const TONE = { DRAFT: "info", APPROVED: "warning", PAID: "success", CANCELLED: "neutral" } as const;

export default async function SettlementsPage() {
  const ctx = await requirePermission(["payroll.view", "payroll.approve"]);
  const res = await listSettlements(ctx);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const rows = res.data;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href="/payroll" label="Payroll" />}
        title="Final settlements"
        description="Full and final dues for people on notice or who left in the last year: leave encashment, gratuity, notice pay, recoveries."
      />
      <Card>
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState icon={UserMinus} title="No one is on notice or has left in the last year. When HR puts someone on notice in People, they show here." />
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => {
                const overdue = r.settlementStatus !== "PAID" && r.wagesDue && r.wagesDue < today;
                return (
                  <li key={r.employeeId}>
                    <Link href={`/payroll/settlements/${r.employeeId}`} className="flex items-center justify-between gap-3 py-3 hover:text-primary">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{r.name}</p>
                        <p className="truncate text-xs text-fg-muted">
                          {r.code}{r.department ? ` · ${r.department}` : ""} · {r.employeeStatus}{r.lastWorkingDay ? `, last day ${formatDate(r.lastWorkingDay)}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        {r.net != null && <p className="font-semibold tnum">{rupees(r.net)}</p>}
                        <div className="mt-0.5 flex justify-end gap-1">
                          {overdue && <StatusPill tone="danger">Past due {formatDate(r.wagesDue!)}</StatusPill>}
                          <StatusPill tone={r.settlementStatus ? TONE[r.settlementStatus] : "neutral"}>{r.statusLabel}</StatusPill>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
