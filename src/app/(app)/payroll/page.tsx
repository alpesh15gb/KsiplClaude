import Link from "next/link";
import { AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, FileText, Layers, ReceiptIndianRupee, Rocket, Scale, ShieldOff, UserMinus, Users, Wallet } from "lucide-react";
import type { PayrollRunStatus } from "@prisma/client";
import { requirePermission } from "@/lib/auth/session";
import { canAny } from "@/lib/rbac";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
  // Employee pay opens for payroll view or approve; reports-only logins (auditor) see the counts without links.
  const payList = a.view || a.approve;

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
        description={open ? `${open.monthLabel}: ${open.statusLabel}.` : "No payroll is open right now."}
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
          <div className="bg-navy px-4 py-4 text-white sm:px-6">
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

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        {r && (
          <PayrollChecklist
            monthText={monthLabel(r.month, true)}
            people={r.people}
            status={ov?.status ?? null}
            runHref={ov ? `/payroll/runs/${ov.id}` : null}
            canRun={a.run}
            issues={[
              { n: r.missingSalary.length, text: `${r.missingSalary.length} without a salary`, href: payList ? "/payroll/employees?filter=missing" : null },
              { n: r.pendingRevisions, text: `${r.pendingRevisions} pay ${r.pendingRevisions === 1 ? "change waits" : "changes wait"} for the MD`, href: payList ? "/payroll/employees?filter=pending" : null },
              { n: r.missingBank, text: `${r.missingBank} without a bank account`, href: payList ? "/payroll/employees" : null },
              { n: r.missingPan, text: `${r.missingPan} without PAN (TDS at 20%)`, href: payList ? "/payroll/employees" : null },
              { n: r.missingUan, text: `${r.missingUan} PF members without UAN`, href: payList ? "/payroll/employees" : null },
              { n: r.belowMinimumWage, text: `${r.belowMinimumWage} paid below the minimum wage`, href: `/payroll/minimum-wage?month=${r.month}` },
              { n: r.caConfirmed ? 0 : 1, text: "CA hasn't confirmed payroll settings", href: canAny(ctx.roles, ["payroll.run", "settings.manage"]) ? "/organization/payroll" : null },
            ]}
            note={r.joiners > 0 || r.exits > 0 ? `${r.joiners} joining and ${r.exits} leaving this month` : null}
          />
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
        {(a.view || a.approve) && <Tile href="/payroll/settlements" icon={UserMinus} title="Final settlements" text="Dues for people leaving" />}
        <Tile href="/payroll/minimum-wage" icon={Scale} title="Minimum wage" text="Pay against state rates" />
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

type Issue = { n: number; text: string; href: string | null };

/**
 * The month's payroll as four plain steps. Each step ticks itself off from the
 * run's status, and step 2 lists exactly what still needs fixing.
 */
function PayrollChecklist({
  monthText,
  people,
  status,
  runHref,
  canRun,
  issues,
  note,
}: {
  monthText: string;
  people: number;
  status: PayrollRunStatus | null;
  runHref: string | null;
  canRun: boolean;
  issues: Issue[];
  note: string | null;
}) {
  const at = status ? statusIndex(status) : -1;
  const open = issues.filter((i) => i.n > 0);
  const steps: { title: string; text: string; done: boolean; href?: string | null; items?: Issue[] }[] = [
    { title: "Lock attendance", text: "Freeze the month so pay uses final attendance.", done: at >= statusIndex("ATTENDANCE_LOCKED"), href: runHref },
    { title: "Fix what's missing", text: open.length ? "These stop pay from being right:" : "Salaries, bank, PAN and UAN are all on file.", done: open.length === 0, items: open },
    { title: "Add one-off pay", text: "Bonus, arrears, deductions and loans for this month.", done: at >= statusIndex("COMPUTED"), href: runHref },
    { title: "Compute, approve and pay", text: "Check the totals, send to the MD, then publish payslips.", done: at >= statusIndex("PAID"), href: runHref },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const current = steps.findIndex((s) => !s.done);
  return (
    <Card className="lg:col-span-1">
      <CardHeader title={`${monthText} checklist`} description={`${doneCount} of 4 done · ${people} people on payroll`} />
      <CardBody>
        <ol className="flex flex-col">
          {steps.map((st, i) => (
            <li key={st.title} className="relative flex gap-3 pb-5 last:pb-0">
              {i < steps.length - 1 && <span aria-hidden className={`absolute top-8 bottom-0 left-[13px] w-0.5 ${st.done ? "bg-success" : "bg-border"}`} />}
              <span
                className={`relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  st.done ? "bg-success text-white" : i === current ? "bg-primary text-white ring-4 ring-primary-soft" : "bg-subtle text-fg-muted"
                }`}
              >
                {st.done ? <CheckCircle2 className="size-4" aria-hidden /> : i + 1}
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className={`text-sm font-semibold ${st.done ? "text-fg-muted line-through decoration-fg-muted/40" : ""}`}>
                  {st.title}
                  <span className="sr-only">{st.done ? " (done)" : i === current ? " (next)" : ""}</span>
                </p>
                <p className="mt-0.5 text-xs text-fg-muted">{st.text}</p>
                {st.items && st.items.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1.5">
                    {st.items.map((it) => (
                      <li key={it.text}>
                        {it.href ? (
                          <Link href={it.href} className="flex items-center gap-2 rounded-[6px] bg-warning-soft px-2.5 py-1.5 text-xs font-medium text-warning hover:underline">
                            <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> {it.text}
                          </Link>
                        ) : (
                          <span className="flex items-center gap-2 rounded-[6px] bg-warning-soft px-2.5 py-1.5 text-xs font-medium text-warning">
                            <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> {it.text}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {i === current && st.href && canRun && (
                  <Link href={st.href} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
                    Do this now <ArrowRight className="size-3.5" aria-hidden />
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ol>
        {note && <p className="mt-4 border-t border-border pt-3 text-xs text-fg-muted">{note}</p>}
      </CardBody>
    </Card>
  );
}

function Tile({ href, icon: Icon, title, text }: { href: string; icon: typeof Layers; title: string; text: string }) {
  return (
    <Link href={href} className="group rounded-[10px] border border-border bg-surface p-4 shadow-card transition-colors hover:border-primary/40">
      <span className="flex size-10 items-center justify-center rounded-full bg-primary-soft text-primary">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="mt-2 text-sm font-semibold group-hover:text-primary">{title}</p>
      <p className="mt-0.5 text-xs text-fg-muted">{text}</p>
    </Link>
  );
}
