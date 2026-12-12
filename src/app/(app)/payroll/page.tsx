import Link from "next/link";
import { ArrowRight, CalendarClock, FileText, Layers, ReceiptIndianRupee, Rocket, ShieldOff, Users, Wallet } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Figure, Money, RunStatusPill, RunStepper, SplitBar, rupees, rupeesShort } from "@/components/payroll/ui";
import { canSeeCompanyPay, currentMonth, addMonths, monthLabel, payrollAccess, SALARY_HIDDEN } from "@/lib/services/payroll/common";
import { getRun, listRuns, readiness, RUN_STEPS, statusIndex } from "@/lib/services/payroll/run";
import { myPayslips } from "@/lib/services/payroll/outputs";
import { StartRunButton } from "./_components/start-run";
import { MyPay } from "./_components/my-pay";

export const metadata = { title: "Payroll" };

export default async function PayrollHome() {
  const ctx = await requirePermission(["payroll.self", "payroll.view", "payroll.approve", "reports.payroll"]);
  const a = payrollAccess(ctx);
  const company = canSeeCompanyPay(a);

  if (!company) {
    const slips = a.self ? await myPayslips(ctx) : null;
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="My pay" description="Your payslips, tax and salary in one place." />
        {a.salaryHidden && (
          <Card>
            <CardBody className="flex items-start gap-3">
              <ShieldOff className="mt-0.5 size-5 shrink-0 text-fg-muted" aria-hidden />
              <p className="text-sm text-fg-muted">{SALARY_HIDDEN} You can still see your own payslips below.</p>
            </CardBody>
          </Card>
        )}
        {slips?.ok ? <MyPay slips={slips.data} /> : <Card><EmptyState icon={Wallet} title={slips && !slips.ok ? slips.error : "Payslips show here for people with an employee record."} /></Card>}
      </div>
    );
  }

  const runsRes = await listRuns(ctx);
  const runs = runsRes.ok ? runsRes.data : [];
  const open = runs.find((r) => r.status !== "LOCKED") ?? null;
  const lastLocked = runs.find((r) => r.status === "LOCKED") ?? null;
  const nextMonth = open ? null : lastLocked ? addMonths(lastLocked.month, 1) : currentMonth();
  const [openView, ready, mine] = await Promise.all([
    open ? getRun(ctx, open.id) : null,
    readiness(ctx, open?.month ?? nextMonth ?? currentMonth()),
    a.self ? myPayslips(ctx) : null,
  ]);
  const ov = openView?.ok ? openView.data : null;
  const r = ready.ok ? ready.data : null;
  const t = ov?.totals;
  const stepIdx = ov ? Math.max(0, RUN_STEPS.findIndex((s) => s.statuses.includes(ov.status))) : 0;
  const waitingOnMe = a.approve && ov?.status === "IN_APPROVAL";
  const latestSlip = mine?.ok ? mine.data[0] : undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Payroll"
        description={open ? `${open.monthLabel} is ${open.statusLabel.toLowerCase()}.` : "No payroll is open right now."}
        actions={
          <>
            {a.self && (
              <Button variant="secondary" asChild>
                <Link href="/payroll/payslips">My payslips</Link>
              </Button>
            )}
            {a.run && nextMonth && <StartRunButton month={nextMonth} label={`Start ${monthLabel(nextMonth)} payroll`} />}
          </>
        }
      />

      {ov ? (
        <Card className="overflow-hidden">
          <div className="bg-primary px-4 py-4 text-white sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-white/75">{ov.isParallel ? "Parallel run beside your current payroll" : "This month"}</p>
                <h2 className="text-[20px] leading-7 font-semibold">{ov.monthLabel}</h2>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium">{ov.statusLabel}</span>
                {ov.isParallel && <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-[#3b2600]">Parallel</span>}
              </div>
            </div>
          </div>
          <CardBody className="flex flex-col gap-5">
            <RunStepper steps={RUN_STEPS} current={statusIndex(ov.status) >= statusIndex("LOCKED") ? RUN_STEPS.length : stepIdx} />
            {t ? (
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Figure label="Net pay" value={rupeesShort(t.net)} tone="accent" hint={ov.previous ? delta(t.net, ov.previous.net, ov.previous.month) : undefined} />
                <Figure label="Gross pay" value={rupeesShort(t.gross)} hint={`${t.headcount} people`} />
                <Figure label="Cost to company" value={rupeesShort(t.employerCost)} hint="Gross plus employer PF, ESI, LWF" />
                <Figure label="Needs a look" value={t.flagged} hint={t.held ? `${t.held} on hold` : "Flags to check before approval"} />
              </div>
            ) : (
              <p className="text-sm text-fg-muted">Pay isn&apos;t worked out yet. Lock attendance, add any one-off pay, then compute.</p>
            )}
            {t && (
              <SplitBar
                parts={[
                  { label: "Net pay", value: t.net, className: "bg-primary" },
                  { label: "PF and ESI", value: t.pfEe + t.esiEe + t.pfEr + t.esiEr, className: "bg-accent" },
                  { label: "TDS", value: t.tds, className: "bg-info" },
                  { label: "PT, LWF, other", value: t.employerCost - t.net - t.pfEe - t.esiEe - t.pfEr - t.esiEr - t.tds, className: "bg-fg-muted/40" },
                ]}
              />
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild>
                <Link href={`/payroll/runs/${ov.id}`}>
                  {waitingOnMe ? "Review payroll" : "Open payroll"} <ArrowRight aria-hidden />
                </Link>
              </Button>
              {waitingOnMe && ov.approval && (
                <Button variant="secondary" asChild>
                  <Link href="/approvals">Approve in Approvals</Link>
                </Button>
              )}
              {ov.status === "IN_APPROVAL" && !a.approve && ov.approval && <p className="text-sm text-fg-muted">With {ov.approval.approvers.join(", ")} for approval.</p>}
            </div>
          </CardBody>
        </Card>
      ) : (
        <Card>
          <EmptyState
            icon={CalendarClock}
            title={nextMonth ? `${monthLabel(nextMonth, true)} payroll isn't started yet.` : "No payroll is open."}
            action={a.run && nextMonth ? <StartRunButton month={nextMonth} label={`Start ${monthLabel(nextMonth)} payroll`} /> : undefined}
          />
        </Card>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-3">
        {r && (
          <Card className="lg:col-span-1">
            <CardHeader title={`Ready for ${monthLabel(r.month)}?`} description={`${r.people} people on payroll`} />
            <CardBody>
              <ul className="flex flex-col divide-y divide-border text-sm">
                <Check ok={!r.missingSalary.length} text={r.missingSalary.length ? `${r.missingSalary.length} without a salary` : "Everyone has a salary"} href="/payroll/employees?filter=missing" />
                <Check ok={!r.pendingRevisions} text={r.pendingRevisions ? `${r.pendingRevisions} pay ${r.pendingRevisions === 1 ? "change waits" : "changes wait"} for the MD` : "No pay changes waiting"} href="/payroll/employees?filter=pending" />
                <Check ok={!r.missingBank} text={r.missingBank ? `${r.missingBank} without a bank account` : "Bank accounts on file"} />
                <Check ok={!r.missingPan} text={r.missingPan ? `${r.missingPan} without PAN (TDS at 20%)` : "PAN on file for all"} />
                <Check ok={!r.missingUan} text={r.missingUan ? `${r.missingUan} without UAN` : "UAN on file for PF members"} />
                <Check ok={r.caConfirmed} text={r.caConfirmed ? "CA has confirmed payroll settings" : "CA hasn't confirmed payroll settings yet"} href="/organization/payroll" />
                {(r.joiners > 0 || r.exits > 0) && <li className="py-2.5 text-fg-muted">{r.joiners} joining and {r.exits} leaving this month</li>}
              </ul>
            </CardBody>
          </Card>
        )}

        <Card className="lg:col-span-2">
          <CardHeader title="Payroll history" />
          {runs.length ? (
            <ul className="mt-2 divide-y divide-border">
              {runs.map((x) => (
                <li key={x.id}>
                  <Link href={`/payroll/runs/${x.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{x.monthLabel}</p>
                      <div className="mt-0.5"><RunStatusPill status={x.status} label={x.statusLabel} parallel={x.isParallel} /></div>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold"><Money value={x.net} /></p>
                      <p className="text-xs text-fg-muted">{x.headcount} people</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={ReceiptIndianRupee} title="Your first payroll will show here." />
          )}
        </Card>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile href="/payroll/structures" icon={Layers} title="Salary structures" text="Components and how CTC splits" />
        {(a.view || a.run) && <Tile href="/payroll/employees" icon={Users} title="Employee pay" text="Salaries, revisions, loans" />}
        {a.run && <Tile href="/payroll/go-live" icon={Rocket} title="Go-live" text="Opening YTD and parallel run" />}
        {a.self && <Tile href={latestSlip ? `/payroll/payslips/${latestSlip.id}` : "/payroll/payslips"} icon={FileText} title="My payslip" text={latestSlip ? `${latestSlip.monthLabel}: ${rupees(latestSlip.net)}` : "Your payslips"} />}
      </div>
    </div>
  );
}

function delta(now: number, before: number, month: string) {
  if (!before) return undefined;
  const pct = ((now - before) / before) * 100;
  return `${pct >= 0 ? "Up" : "Down"} ${Math.abs(pct).toFixed(1)}% from ${monthLabel(month)}`;
}

function Check({ ok, text, href }: { ok: boolean; text: string; href?: string }) {
  const body = (
    <span className="flex items-center gap-2.5">
      <span className={`size-2 shrink-0 rounded-full ${ok ? "bg-success" : "bg-warning"}`} aria-hidden />
      <span className={ok ? "text-fg-muted" : "font-medium"}>{text}</span>
      {!ok && <StatusPill tone="warning" className="ml-auto">Check</StatusPill>}
    </span>
  );
  return <li className="py-2.5">{href && !ok ? <Link href={href} className="block hover:text-primary">{body}</Link> : body}</li>;
}

function Tile({ href, icon: Icon, title, text }: { href: string; icon: typeof Layers; title: string; text: string }) {
  return (
    <Link href={href} className="group rounded-[12px] border border-border bg-surface p-4 transition-colors hover:border-primary/40 hover:bg-primary-soft">
      <Icon className="size-5 text-primary" aria-hidden />
      <p className="mt-2 text-sm font-semibold group-hover:text-primary">{title}</p>
      <p className="mt-0.5 text-xs text-fg-muted">{text}</p>
    </Link>
  );
}
