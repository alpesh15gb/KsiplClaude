import Link from "next/link";
import { CheckCircle2, Circle, Rocket, ShieldOff } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BackLink, RunStatusPill, rupees } from "@/components/payroll/ui";
import { listRuns, openingYtdCount, parallelComparison, readiness } from "@/lib/services/payroll/run";
import { listTemplates } from "@/lib/services/payroll/structures";
import { currentMonth, fiscalYear, payrollAccess, SALARY_HIDDEN } from "@/lib/services/payroll/common";
import { OpeningImport } from "./opening-import";

export const metadata = { title: "Go-live" };

export default async function GoLivePage() {
  const ctx = await requirePermission(["payroll.run"]);
  if (payrollAccess(ctx).salaryHidden) return <Card><EmptyState icon={ShieldOff} title={SALARY_HIDDEN} /></Card>;
  const month = currentMonth();
  const fy = fiscalYear(month);
  const [runs, tpl, ready, opening] = await Promise.all([listRuns(ctx), listTemplates(ctx), readiness(ctx, month), openingYtdCount(ctx, fy)]);
  const all = runs.ok ? runs.data : [];
  const parallel = all.filter((r) => r.isParallel);
  const live = all.filter((r) => !r.isParallel);
  const lastParallel = parallel[0];
  const cmp = lastParallel ? await parallelComparison(ctx, lastParallel.id) : null;
  const c = cmp?.ok ? cmp.data : null;
  const r = ready.ok ? ready.data : null;
  const steps = [
    { done: tpl.ok && tpl.data.length > 0, title: "Set up salary structures", text: tpl.ok ? `${tpl.data.length} structures` : "", href: "/payroll/structures" },
    { done: !!r && r.missingSalary.length === 0, title: "Give everyone a salary", text: r ? (r.missingSalary.length ? `${r.missingSalary.length} of ${r.people} still to do` : `All ${r.people} people`) : "", href: "/payroll/employees?filter=missing" },
    { done: opening > 0, title: `Load opening figures for ${fy}`, text: opening ? `${opening} people loaded` : "Gross, TDS, PT and PF paid so far this year, from your current payroll", href: null },
    { done: !!c && c.matched + c.differ > 0, title: "Run one month alongside your current payroll", text: c ? `${lastParallel!.monthLabel}: ${c.matched} match, ${c.differ} differ${c.missing ? `, ${c.missing} not compared` : ""}${c.differ ? ". Open it to see where." : ""}` : "Start a parallel run and compare person by person", href: lastParallel ? `/payroll/runs/${lastParallel.id}?tab=parallel` : null },
    { done: !!r && r.caConfirmed, title: "Have your CA confirm the rates", text: r?.caConfirmed ? "Confirmed" : "PF, ESI, PT and LWF settings are waiting for the CA's sign-off", href: null },
    { done: live.length > 0, title: "Run the first live payroll", text: live[0] ? `${live[0].monthLabel}: ${live[0].statusLabel}` : "Once the comparison is clean", href: live[0] ? `/payroll/runs/${live[0].id}` : null },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader back={<BackLink href="/payroll" label="Payroll" />} title="Go-live" description="Move from your current payroll one step at a time." actions={<OpeningImport fiscalYear={fy} />} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={`${doneCount} of ${steps.length} done`} />
          <CardBody>
            <div className="mb-4 h-2 rounded-full bg-subtle"><div className="h-2 rounded-full bg-primary" style={{ width: `${(doneCount / steps.length) * 100}%` }} /></div>
            <ol className="flex flex-col divide-y divide-border">
              {steps.map((s) => {
                const Icon = s.done ? CheckCircle2 : Circle;
                const body = (
                  <div className="flex items-start gap-3 py-3">
                    <Icon className={`mt-0.5 size-5 shrink-0 ${s.done ? "text-primary" : "text-fg-muted"}`} aria-hidden />
                    <div>
                      <p className="font-medium">{s.title}<span className="sr-only">{s.done ? " (done)" : " (to do)"}</span></p>
                      {s.text && <p className="text-sm text-fg-muted">{s.text}</p>}
                    </div>
                  </div>
                );
                return <li key={s.title}>{s.href ? <Link href={s.href} className="block hover:text-primary">{body}</Link> : body}</li>;
              })}
            </ol>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Parallel runs" />
          <CardBody>
            {parallel.length === 0 ? (
              <div className="flex flex-col items-start gap-3 text-sm text-fg-muted">
                <Rocket className="size-8 text-muted" strokeWidth={1.5} aria-hidden />
                Your first payroll here runs alongside your current one automatically. Start it from the Payroll page.
                <Button asChild variant="secondary" size="sm"><Link href="/payroll">Go to Payroll</Link></Button>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {parallel.map((p) => (
                  <li key={p.id}>
                    <Link href={`/payroll/runs/${p.id}?tab=parallel`} className="flex items-center justify-between gap-2 hover:text-primary">
                      <span className="font-medium">{p.monthLabel}</span>
                      <RunStatusPill status={p.status} label={p.statusLabel} />
                    </Link>
                    <p className="text-xs text-fg-muted">{p.headcount} people · {rupees(p.net)} take-home</p>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
