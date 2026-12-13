import { AlertTriangle, Receipt } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { BackLink, Figure, rupees } from "@/components/payroll/ui";
import { myTax } from "@/lib/services/payroll/outputs";
import { DeclarationForm } from "./declaration-form";

export const metadata = { title: "My income tax" };

const STATUS: Record<string, { label: string; tone: "neutral" | "info" | "success" }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  SUBMITTED: { label: "Submitted", tone: "info" },
  VERIFIED: { label: "Checked by payroll", tone: "success" },
};

export default async function TaxPage() {
  const ctx = await requirePermission(["payroll.self"]);
  const res = await myTax(ctx);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const t = res.data;
  const p = t.projection;
  const c = t.comparison;
  const max = p ? Math.max(1, ...p.monthly.map((m) => m.tds)) : 1;
  const st = STATUS[t.status] ?? STATUS.DRAFT;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader back={<BackLink href="/payroll" label="Payroll" />} title="My income tax" description={`Financial year ${t.fiscalYear}`} />
      {!t.hasSalary ? (
        <Card><EmptyState icon={Receipt} title="Your tax estimate shows here once payroll sets up your salary." /></Card>
      ) : (
        <>
          {c && (
            <Card className="overflow-hidden">
              <div className="flex flex-col gap-1 border-l-4 border-accent px-4 py-3 sm:px-6">
                <p className="font-semibold">
                  {c.saving < 1 ? "Both regimes come to the same tax for you." : `The ${c.better} regime saves you about ${rupees(c.saving)} this year.`}
                </p>
                <p className="text-sm text-fg-muted">New regime {rupees(c.newTax)} · Old regime {rupees(c.oldTax)}, with what you&apos;ve declared below.</p>
              </div>
            </Card>
          )}
          {p && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Figure label="Tax for the year" value={rupees(p.annualTax)} tone="primary" hint={t.regime === "OLD" ? "Old regime" : "New regime"} />
              <Figure label="Deducted so far" value={rupees(p.deducted)} />
              <Figure label="Still to deduct" value={rupees(p.remaining)} tone="accent" />
              <Figure label="Taxable income" value={rupees(p.annualTaxable)} hint={`on ${rupees(p.annualGross)} gross`} />
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Declarations" description="Payroll uses these to work out monthly tax. Keep proofs ready for January." action={<StatusPill tone={st.tone}>{st.label}</StatusPill>} />
              <CardBody>
                <DeclarationForm regime={t.regime} metro={t.metro} items={t.items} locked={t.status === "VERIFIED"} better={c && c.saving >= 1 ? c.better : null} />
              </CardBody>
            </Card>
            {p && (
              <Card>
                <CardHeader title="Tax each month" />
                <CardBody>
                  <ul className="flex flex-col gap-2" aria-label="Income tax by month">
                    {p.monthly.map((m) => (
                      <li key={m.month} className="grid grid-cols-[3rem_1fr_auto] items-center gap-2 text-xs">
                        <span className="text-fg-muted">{m.label}</span>
                        <span className="h-2 rounded-full bg-subtle"><span className="block h-2 rounded-full bg-primary" style={{ width: `${(m.tds / max) * 100}%` }} /></span>
                        <span className="tnum">{rupees(m.tds)}</span>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            )}
          </div>
        </>
      )}
    </div>
  );
}
