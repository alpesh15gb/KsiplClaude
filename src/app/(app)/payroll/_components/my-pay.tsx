import Link from "next/link";
import { ArrowRight, Download, FileText, Landmark, Wallet } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { Money, rupees } from "@/components/payroll/ui";
import type { PayslipListItem } from "@/lib/services/payroll/outputs";
import { formatDate } from "@/lib/utils";

/** The employee's own pay: latest payslip up front, the rest as a list. */
export function MyPay({ slips, showTax = true }: { slips: PayslipListItem[]; showTax?: boolean }) {
  const latest = slips[0];
  if (!latest)
    return (
      <Card>
        <EmptyState icon={Wallet} title="Your payslips show here once payroll publishes them." action={showTax ? <Button variant="secondary" asChild><Link href="/payroll/tax">See your tax</Link></Button> : undefined} />
      </Card>
    );
  return (
    <div className="flex flex-col gap-4">
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div>
            <p className="flex items-center gap-2 text-sm text-fg-muted">
              {latest.monthLabel}
              {latest.isNew && <StatusPill tone="accent">New</StatusPill>}
              {latest.held && <StatusPill tone="warning">Payout on hold</StatusPill>}
            </p>
            <p className="mt-1 text-xs text-fg-muted">Net pay</p>
            <p className="text-[32px] leading-10 font-semibold tnum">{rupees(latest.net)}</p>
            <p className="mt-1 text-sm text-fg-muted">
              Gross {rupees(latest.gross)} · Deductions {rupees(latest.deductions)}
              {latest.payDate ? ` · Paid ${formatDate(latest.payDate)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={`/payroll/payslips/${latest.id}`}>
                <FileText aria-hidden /> View payslip
              </Link>
            </Button>
            <Button variant="secondary" asChild>
              <a href={`/payroll/payslips/${latest.id}/pdf`}>
                <Download aria-hidden /> PDF
              </a>
            </Button>
          </div>
        </div>
        <div className="h-1.5 bg-accent" aria-hidden />
      </Card>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="All payslips" />
          <ul className="mt-2 divide-y divide-border">
            {slips.map((s) => (
              <li key={s.id}>
                <Link href={`/payroll/payslips/${s.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
                    <FileText className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{s.monthLabel}</span>
                    <span className="block text-xs text-fg-muted">Gross {rupees(s.gross)}</span>
                  </span>
                  <span className="text-sm font-semibold"><Money value={s.net} /></span>
                  <ArrowRight className="size-4 text-fg-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        {showTax && (
          <Link href="/payroll/tax" className="group rounded-[10px] border border-border bg-surface shadow-card p-4 hover:border-primary/40 hover:bg-primary-soft">
            <Landmark className="size-5 text-primary" aria-hidden />
            <p className="mt-2 text-sm font-semibold group-hover:text-primary">Income tax</p>
            <p className="mt-0.5 text-xs text-fg-muted">Pick your tax regime, declare investments and see how much TDS is left this year.</p>
          </Link>
        )}
      </div>
    </div>
  );
}
