import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Inbox, Search } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusPill } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { BackLink, Figure, KeyValues, LinkTabs, Money, RunStatusPill, RunStepper, SplitBar, rupees, rupeesShort } from "@/components/payroll/ui";
import { getRun, INPUT_CODES, listAttendance, listInputs, listResults, parallelComparison, RUN_STEPS, type RunView } from "@/lib/services/payroll/run";
import { statutorySummary } from "@/lib/services/payroll/outputs";
import { formatDate } from "@/lib/utils";
import {
  AddInput, AttendanceEdit, AttendanceImport, DeleteInput, FlagToggle, InputsImport, MarkFiled, ParallelImport, PayActionButton, PayDateButton, RunNextStep,
} from "./_components/run-client";

export const metadata = { title: "Payroll run" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const PAY_ACTION_TEXT: Record<string, { label: string; tone: "warning" | "danger" | "info" }> = {
  HOLD_PAYOUT: { label: "Payment on hold", tone: "warning" },
  HOLD_PROCESSING: { label: "Fully on hold", tone: "danger" },
  PAID_OUTSIDE: { label: "Paid outside bank file", tone: "info" },
};

const ACTION_TEXT: Record<string, string> = {
  CREATED: "Started the payroll",
  ATTENDANCE_LOCKED: "Locked attendance",
  ATTENDANCE_UNLOCKED: "Unlocked attendance",
  COMPUTED: "Computed pay",
  SUBMITTED: "Sent to the MD",
  WITHDRAWN: "Took it back from the MD",
  APPROVED: "Approved",
  REJECTED: "Sent back",
  PUBLISHED: "Published payslips",
  PAID: "Marked as paid",
  LOCKED: "Locked the month",
  REOPENED: "Reopened",
  PAY_DATE: "Changed the pay date",
  PARALLEL_IMPORTED: "Loaded the current payroll's figures",
};

export default async function RunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const ctx = await requirePermission(["payroll.view", "payroll.approve", "reports.payroll"]);
  const { id } = await params;
  const sp = await searchParams;
  const res = await getRun(ctx, id);
  if (!res.ok) {
    if (res.status === 404) notFound();
    return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  }
  const run = res.data;
  const computed = !!run.totals;
  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "attendance", label: "Days" },
    { key: "inputs", label: "One-off pay" },
    ...(computed ? [{ key: "people", label: "People", count: run.totals?.flagged || undefined }] : []),
    ...(computed ? [{ key: "outputs", label: "Filings and files" }] : []),
    ...(run.isParallel ? [{ key: "parallel", label: "Comparison" }] : []),
  ];
  const tab = tabs.some((t) => t.key === one(sp.tab)) ? one(sp.tab) : "overview";
  const base = `/payroll/runs/${run.id}`;
  const stepIdx = Math.max(0, RUN_STEPS.findIndex((s) => s.statuses.includes(run.status)));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<BackLink href="/payroll" label="Payroll" />}
        title={`${run.monthLabel} payroll`}
        description={<RunStatusPill status={run.status} label={run.statusLabel} parallel={run.isParallel} />}
        actions={
          <RunNextStep
            runId={run.id}
            status={run.status}
            isParallel={run.isParallel}
            canEdit={run.can.edit}
            needsRecompute={run.needsRecompute}
            monthLabel={run.monthLabel}
            held={run.totals?.held ?? 0}
          />
        }
      />
      {run.isParallel && (
        <div className="rounded-[10px] border border-[color-mix(in_srgb,var(--accent-500)_40%,transparent)] bg-[color-mix(in_srgb,var(--accent-500)_10%,var(--color-surface))] px-4 py-3 text-sm">
          This is a parallel run. Your current payroll still pays everyone this month; this one is for comparing the figures. Employees don&apos;t see these payslips and there is no bank file.
        </div>
      )}
      {run.needsRecompute && run.can.edit && (
        <div className="flex items-start gap-2 rounded-[10px] border border-[color-mix(in_srgb,var(--warning-500,#d97706)_40%,transparent)] bg-[color-mix(in_srgb,#d97706_8%,var(--color-surface))] px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          Days, one-off pay or salaries changed after pay was computed. Compute again before sending it to the MD.
        </div>
      )}
      {one(sp.notice) && (
        <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-sm text-[#991b1b]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {one(sp.notice)}
        </div>
      )}
      <Card>
        <CardBody>
          <RunStepper steps={RUN_STEPS} current={stepIdx} />
        </CardBody>
      </Card>
      <LinkTabs label="Payroll sections" active={tab} tabs={tabs.map((t) => ({ ...t, href: t.key === "overview" ? base : `${base}?tab=${t.key}` }))} />
      {tab === "overview" && <Overview run={run} />}
      {tab === "attendance" && <Attendance run={run} />}
      {tab === "inputs" && <Inputs run={run} />}
      {tab === "people" && <People run={run} q={one(sp.q)} filter={one(sp.filter)} />}
      {tab === "outputs" && <Outputs run={run} />}
      {tab === "parallel" && <Parallel run={run} />}
    </div>
  );
}

// ─── Overview ──────────────────────────────────────────────────────────────

function Overview({ run }: { run: RunView }) {
  const t = run.totals;
  const prev = run.previous;
  const netChange = t && prev && prev.net ? ((t.net - prev.net) / prev.net) * 100 : null;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="flex flex-col gap-4 lg:col-span-2">
        {t ? (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Figure label="Take-home pay" value={rupeesShort(t.net)} tone="primary" hint={netChange != null ? `${netChange >= 0 ? "+" : ""}${netChange.toFixed(1)}% on ${prev?.month ? "last month" : ""}` : undefined} />
              <Figure label="Gross pay" value={rupeesShort(t.gross)} />
              <Figure label="Cost to company" value={rupeesShort(t.employerCost)} tone="accent" />
              <Figure label="People paid" value={t.headcount} hint={t.held ? `${t.held} on hold` : undefined} />
            </div>
            <Card>
              <CardHeader title="Where the money goes" />
              <CardBody>
                <SplitBar
                  parts={[
                    { label: "Take-home", value: t.net, className: "bg-primary" },
                    { label: "Income tax", value: t.tds, className: "bg-[#5b8def]" },
                    { label: "PF (both shares)", value: t.pfEe + t.pfEr, className: "bg-accent" },
                    { label: "ESI (both shares)", value: t.esiEe + t.esiEr, className: "bg-[#8a6fd1]" },
                    { label: "PT and LWF", value: t.pt + t.lwf, className: "bg-muted" },
                  ]}
                />
                <div className="mt-4 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
                  <KeyValues
                    items={[
                      { label: "Employee PF", value: rupees(t.pfEe) },
                      { label: "Employer PF and pension", value: rupees(t.pfEr) },
                      { label: "Employee ESI", value: rupees(t.esiEe) },
                      { label: "Employer ESI", value: rupees(t.esiEr) },
                    ]}
                  />
                  <KeyValues
                    items={[
                      { label: "Professional tax", value: rupees(t.pt) },
                      { label: "Labour welfare fund", value: rupees(t.lwf) },
                      { label: "Income tax (TDS)", value: rupees(t.tds) },
                      { label: "All deductions", value: rupees(t.deductions), strong: true },
                    ]}
                  />
                </div>
              </CardBody>
            </Card>
            {Object.keys(t.byState).length > 0 && (
              <Card>
                <CardHeader title="By state" description="PT and LWF follow each person's work location." />
                <CardBody className="overflow-x-auto">
                  <Table>
                    <THead>
                      <TR><TH>State</TH><TH className="text-right">People</TH><TH className="text-right">Gross</TH><TH className="text-right">Take-home</TH></TR>
                    </THead>
                    <TBody>
                      {Object.entries(t.byState).sort((a, b) => b[1].gross - a[1].gross).map(([st, v]) => (
                        <TR key={st}>
                          <TD className="font-medium">{st}</TD>
                          <TD className="text-right tnum">{v.headcount}</TD>
                          <TD className="text-right"><Money value={v.gross} /></TD>
                          <TD className="text-right"><Money value={v.net} /></TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </CardBody>
              </Card>
            )}
          </>
        ) : (
          <Card>
            <EmptyState
              icon={FileSpreadsheet}
              title={run.status === "DRAFT" ? "Check the days, then lock attendance" : "Attendance is locked. Compute pay next."}
            />
          </Card>
        )}
      </div>
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader title="This month" />
          <CardBody>
            <KeyValues
              items={[
                { label: "Pay date", value: <span className="inline-flex items-center gap-1">{run.payDate ? formatDate(run.payDate) : "Not set"}{run.can.edit && ["DRAFT", "ATTENDANCE_LOCKED", "COMPUTED"].includes(run.status) && <PayDateButton runId={run.id} payDate={run.payDate} />}</span> },
                ...(prev ? [{ label: `Last month's take-home`, value: rupees(prev.net) }] : []),
                ...(t?.flagged ? [{ label: "People to check", value: <Link className="text-primary hover:underline" href={`/payroll/runs/${run.id}?tab=people&filter=flagged`}>{t.flagged}</Link> }] : []),
                ...(t?.missingSalary ? [{ label: "No salary set", value: t.missingSalary }] : []),
                ...(run.paymentRef ? [{ label: "Bank reference", value: run.paymentRef }] : []),
              ]}
            />
          </CardBody>
        </Card>
        {run.approval && (
          <Card>
            <CardHeader title="Approval" />
            <CardBody className="text-sm">
              <div className="flex items-center gap-2">
                <StatusPill tone={run.approval.status === "APPROVED" ? "success" : run.approval.status === "PENDING" ? "warning" : run.approval.status === "REJECTED" ? "danger" : "neutral"}>
                  {run.approval.status === "PENDING" ? "Waiting" : run.approval.status.charAt(0) + run.approval.status.slice(1).toLowerCase()}
                </StatusPill>
                <span className="text-fg-muted">{run.approval.approvers.join(", ")}</span>
              </div>
              {run.approval.comment && <p className="mt-2 rounded-lg bg-subtle px-3 py-2">“{run.approval.comment}”</p>}
              {run.approval.status === "PENDING" && run.can.approve && (
                <Button asChild className="mt-3 w-full"><Link href="/approvals"><Inbox aria-hidden /> Review in Approvals</Link></Button>
              )}
            </CardBody>
          </Card>
        )}
        {run.bankFile && (
          <Card>
            <CardHeader title="Bank file" />
            <CardBody className="text-sm">
              <p className="font-medium break-all">{run.bankFile.fileName}</p>
              <p className="text-fg-muted">{run.bankFile.recordCount} payments, {rupees(run.bankFile.total)}</p>
              {run.bankFile.excluded > 0 && (
                <p className="mt-1 text-warning">{people(run.bankFile.excluded)} left out because their bank details failed the checks. Pay them separately, or fix the details and download again.</p>
              )}
            </CardBody>
          </Card>
        )}
        <Card>
          <CardHeader title="History" />
          <CardBody>
            <ol className="relative flex flex-col gap-3 border-l border-border pl-4">
              {[...run.stepLog].reverse().map((s, i) => (
                <li key={i} className="text-sm">
                  <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full bg-primary" aria-hidden />
                  <p className="font-medium">{ACTION_TEXT[s.action] ?? s.action}</p>
                  <p className="text-xs text-fg-muted">{s.byName} · {formatDate(s.at)}</p>
                  {s.note && <p className="mt-0.5 text-xs">{s.note}</p>}
                </li>
              ))}
            </ol>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

const SOURCE_TEXT: Record<string, string> = { LEAVE: "Leave records", ATTENDANCE: "Attendance", MANUAL: "Edited by payroll", IMPORT: "Imported" };

// ─── Days ──────────────────────────────────────────────────────────────────

async function Attendance({ run }: { run: RunView }) {
  const { getContext } = await import("@/lib/auth/session");
  const ctx = await getContext();
  const res = ctx ? await listAttendance(ctx, run.id) : null;
  if (!res?.ok) return <Card><EmptyState icon={AlertTriangle} title={res && !res.ok ? res.error : "Sign in again."} /></Card>;
  const rows = res.data;
  const editable = run.can.edit && run.status === "DRAFT";
  const withLop = rows.filter((r) => r.lopDays > 0).length;
  const withOt = rows.filter((r) => r.overtimeHours > 0).length;
  const { attendanceMonthLocked } = await import("@/lib/services/payroll/attendance-source");
  const attLocked = ctx ? await attendanceMonthLocked(ctx.tenant.id, run.month) : false;
  return (
    <Card>
      <CardHeader
        title="Days for this payroll"
        description={`${rows.length} people · ${withLop} with leave without pay · ${withOt} with overtime`}
        action={editable ? <AttendanceImport runId={run.id} /> : undefined}
      />
      <CardBody>
        {editable && (
          <p className="mb-3 text-sm text-fg-muted">
            {attLocked
              ? "Days come from the month Attendance locked, and from approved unpaid leave."
              : <>Attendance hasn&apos;t locked {run.monthLabel} yet, so days come from approved unpaid leave only. <Link className="text-primary hover:underline" href="/attendance/payroll">Lock it in Attendance</Link>, then refresh the days here.</>}
          </p>
        )}
        {!editable && run.can.edit && <p className="mb-3 text-sm text-fg-muted">Attendance is locked for this payroll.{run.status === "ATTENDANCE_LOCKED" ? " Unlock it to make changes." : ""}</p>}
        <div className="hidden overflow-x-auto md:block">
          <Table>
            <THead>
              <TR><TH>Person</TH><TH className="text-right">LOP days</TH><TH className="text-right">LOP paid back</TH><TH className="text-right">OT hours</TH><TH>From</TH>{editable && <TH className="w-12"><span className="sr-only">Edit</span></TH>}</TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.employeeId}>
                  <TD>
                    <p className="font-medium">{r.name}</p>
                    <p className="text-xs text-fg-muted">{r.code}{r.department ? ` · ${r.department}` : ""}{r.joinedOrLeft ? ` · ${r.joinedOrLeft}` : ""}</p>
                  </TD>
                  <TD className={`text-right tnum ${r.lopDays ? "font-semibold text-warning" : ""}`}>{r.lopDays}</TD>
                  <TD className="text-right tnum">{r.lopReversalDays}</TD>
                  <TD className="text-right tnum">{r.overtimeHours}</TD>
                  <TD className="text-xs text-fg-muted">{SOURCE_TEXT[r.source] ?? r.source}{r.note ? ` · ${r.note}` : ""}</TD>
                  {editable && <TD><AttendanceEdit runId={run.id} row={r} /></TD>}
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
        <ul className="divide-y divide-border md:hidden">
          {rows.map((r) => (
            <li key={r.employeeId} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{r.name}</p>
                <p className="text-xs text-fg-muted">
                  {r.lopDays ? <span className="font-semibold text-warning">{r.lopDays} LOP</span> : "No LOP"}
                  {r.overtimeHours ? ` · ${r.overtimeHours}h OT` : ""}
                  {r.joinedOrLeft ? ` · ${r.joinedOrLeft}` : ""}
                </p>
              </div>
              {editable && <AttendanceEdit runId={run.id} row={r} />}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

// ─── One-off pay ───────────────────────────────────────────────────────────

const TYPE_LABEL: Record<string, string> = { EARNING: "Pay", DEDUCTION: "Recovery", REIMBURSEMENT: "Reimbursement", ARREAR: "Arrears" };

async function Inputs({ run }: { run: RunView }) {
  const { getContext } = await import("@/lib/auth/session");
  const ctx = await getContext();
  if (!ctx) return null;
  const [res, att] = await Promise.all([listInputs(ctx, run.id), listAttendance(ctx, run.id)]);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const editable = run.can.edit && ["DRAFT", "ATTENDANCE_LOCKED", "COMPUTED"].includes(run.status);
  const people = att.ok ? att.data.map((a) => ({ id: a.employeeId, label: `${a.name} (${a.code})` })) : [];
  const rows = res.data;
  const sum = (type: string) => rows.filter((r) => r.type === type).reduce((t, r) => t + r.amount, 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Figure label="One-off pay" value={rupees(sum("EARNING"))} />
        <Figure label="Arrears" value={rupees(sum("ARREAR"))} />
        <Figure label="Reimbursements" value={rupees(sum("REIMBURSEMENT"))} />
        <Figure label="Recoveries" value={rupees(sum("DEDUCTION"))} />
      </div>
      <Card>
        <CardHeader title="Amounts for this month" description="Incentives, arrears, reimbursements and recoveries. Revision arrears and loan recoveries are worked out for you." action={editable ? <InputsImport runId={run.id} /> : undefined} />
        <CardBody className="flex flex-col gap-4">
          {editable && <AddInput runId={run.id} people={people} codes={INPUT_CODES} />}
          {rows.length === 0 ? (
            <EmptyState icon={FileSpreadsheet} title="Nothing extra this month. Everyone gets their usual salary for the days they worked." />
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{r.name} <span className="font-normal text-fg-muted">· {r.code}</span></p>
                    <p className="text-xs text-fg-muted">
                      {TYPE_LABEL[r.type] ?? r.type} · {r.label ?? r.componentCode}
                      {r.system ? " · added automatically" : ""}
                      {r.note ? ` · ${r.note}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className={`tnum font-semibold ${r.type === "DEDUCTION" ? "text-danger" : ""}`}>{r.type === "DEDUCTION" ? "-" : ""}{rupees(r.amount)}</span>
                    {editable && !r.system && <DeleteInput id={r.id} label={`${r.label ?? r.componentCode} for ${r.name}`} />}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}

// ─── People ────────────────────────────────────────────────────────────────

async function People({ run, q, filter }: { run: RunView; q: string; filter: string }) {
  const { getContext } = await import("@/lib/auth/session");
  const ctx = await getContext();
  if (!ctx) return null;
  const f = (["all", "flagged", "held", "changed"].includes(filter) ? filter : "all") as "all" | "flagged" | "held" | "changed";
  const res = await listResults(ctx, { runId: run.id, q, filter: f });
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const { rows, counts } = res.data;
  const canHold = run.can.edit && ["COMPUTED"].includes(run.status);
  const href = (k: string) => `/payroll/runs/${run.id}?tab=people${k !== "all" ? `&filter=${k}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex gap-1 overflow-x-auto" role="group" aria-label="Show">
            {([["all", "Everyone"], ["flagged", "To check"], ["held", "On hold"], ["changed", "Changed over 10%"]] as const).map(([k, label]) => (
              <Link
                key={k}
                href={href(k)}
                scroll={false}
                aria-current={f === k ? "true" : undefined}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm ${f === k ? "bg-primary text-white" : "bg-subtle text-fg-muted hover:text-fg"}`}
              >
                {label} <span className="tnum text-xs opacity-80">{counts[k]}</span>
              </Link>
            ))}
          </div>
          <form className="relative sm:w-64" action={`/payroll/runs/${run.id}`}>
            <input type="hidden" name="tab" value="people" />
            {f !== "all" && <input type="hidden" name="filter" value={f} />}
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
            <Input name="q" defaultValue={q} placeholder="Name or code" aria-label="Search people" className="pl-9" />
          </form>
        </div>
        {rows.length === 0 ? (
          <EmptyState icon={CheckCircle2} title={f === "flagged" ? "Nothing left to check" : "No one matches"} />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => {
              const open = r.flags.filter((x) => !x.dismissed && !x.info);
              const diff = r.previousNet != null ? r.net - r.previousNet : null;
              const pa = PAY_ACTION_TEXT[r.payAction];
              return (
                <li key={r.id} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/payroll/payslips/${r.id}`} className="font-medium hover:text-primary">{r.name}</Link>
                      <p className="text-xs text-fg-muted">
                        {r.code}{r.department ? ` · ${r.department}` : ""}{r.state ? ` · ${r.state}` : ""} · {r.paidDays} paid days{r.lopDays ? `, ${r.lopDays} LOP` : ""}
                      </p>
                      {pa && <div className="mt-1"><StatusPill tone={pa.tone}>{pa.label}</StatusPill>{r.note && <span className="ml-2 text-xs text-fg-muted">{r.note}</span>}</div>}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tnum">{rupees(r.net)}</p>
                      <p className="text-xs text-fg-muted tnum">
                        gross {rupees(r.gross)}
                        {diff ? <span className={diff > 0 ? "text-success" : "text-danger"}> · {diff > 0 ? "+" : ""}{rupees(diff)}</span> : null}
                      </p>
                    </div>
                  </div>
                  {(r.flags.length > 0 || canHold) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {r.flags.map((fl) => (
                        <span key={fl.code} className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs ${fl.dismissed ? "bg-subtle text-fg-muted line-through" : fl.info ? "bg-subtle text-fg-muted" : fl.blocking ? "bg-[#fee2e2] text-[#991b1b]" : "bg-[#fef3c7] text-[#92400e]"}`}>
                          {fl.text}
                          {run.can.edit && !fl.blocking && !fl.info && run.status === "COMPUTED" && <FlagToggle resultId={r.id} flag={fl.code} dismissed={fl.dismissed} />}
                        </span>
                      ))}
                      {canHold && <PayActionButton resultId={r.id} name={r.name} payAction={r.payAction} note={r.note} />}
                      {open.length === 0 && r.flags.some((x) => !x.info) && <span className="text-xs text-success">All checked</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

// ─── Filings and files ─────────────────────────────────────────────────────

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
/** Due-date notes from the rates data can run to a paragraph; keep a short one, else let the calendar say it. */
const shortDue = (t?: string) => (t && t.length <= 70 ? t.replace(/\s*\([^)]*\)\s*$/, "") : undefined);

function FileLink({ runId, kind, label, state }: { runId: string; kind: string; label: string; state?: string }) {
  return (
    <Button asChild variant="secondary" size="sm">
      <a href={`/payroll/runs/${runId}/files/${kind}${state ? `?state=${state}` : ""}`} download>
        <Download aria-hidden /> {label}
      </a>
    </Button>
  );
}

async function Outputs({ run }: { run: RunView }) {
  const { getContext } = await import("@/lib/auth/session");
  const ctx = await getContext();
  if (!ctx) return null;
  const res = await statutorySummary(ctx, run.id);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const s = res.data;
  const filed = (kind: string, st = "") => s.filings[`${kind}:${st}`]?.status === "FILED";
  const canFile = run.can.edit && !run.isParallel;
  const canBank = run.can.edit && !run.isParallel && ["APPROVED", "PUBLISHED", "PAID", "LOCKED"].includes(run.status);
  const row = (o: { title: string; sub: string; amount: number; kind: string; file: string; state?: string; warn?: string; due?: string }) => (
    <li key={`${o.kind}${o.state ?? ""}`} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium">
          {o.title} {filed(o.kind, o.state) && <StatusPill tone="success">Filed</StatusPill>}
        </p>
        <p className="text-xs text-fg-muted">{o.sub}{o.due ? ` · ${o.due}` : ""}</p>
        {o.warn && <p className="mt-0.5 text-xs text-warning">{o.warn}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <span className="mr-2 font-semibold tnum">{rupees(o.amount)}</span>
        <FileLink runId={run.id} kind={o.file} state={o.state} label="Download" />
        {canFile && <MarkFiled month={run.month} kind={o.kind} stateCode={o.state} filed={filed(o.kind, o.state)} label={o.title} />}
      </div>
    </li>
  );
  const due = s.calendar.filter((c) => c.date).sort((a, b) => (a.date! < b.date! ? -1 : 1)).slice(0, 8);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="flex flex-col gap-4 lg:col-span-2">
        <Card>
          <CardHeader title="Statutory returns" description={run.isParallel ? "From the parallel run, for checking only. File from your current payroll this month." : "Download each file, upload it on the portal, then mark it filed."} />
          <CardBody>
            <ul className="divide-y divide-border">
              {row({ title: "PF ECR", sub: `${s.ecr.members} members · employee ${rupees(s.ecr.eeShare)}, employer ${rupees(s.ecr.erEpf)}, pension ${rupees(s.ecr.eps)}`, amount: s.ecr.total, kind: "ECR", file: "ecr", warn: [s.ecr.errors[0], s.ecr.skipped ? `${s.ecr.skipped} without a UAN left out` : ""].filter(Boolean).join(" · ") || undefined, due: "by the 15th" })}
              {row({ title: "ESI contribution", sub: `${s.esi.ips} insured ${s.esi.ips === 1 ? "person" : "people"} · wages ${rupees(s.esi.wages)}`, amount: s.esi.total, kind: "ESI", file: "esi", warn: s.esi.errors[0], due: "by the 15th" })}
              {row({ title: "Income tax (TDS)", sub: `${people(s.tds.employees)} · Form 24Q data`, amount: s.tds.total, kind: "TDS", file: "tds", warn: s.tds.noPan ? `${s.tds.noPan} without a PAN are taxed at 20%` : undefined, due: "by the 7th" })}
              {s.pt.filter((p) => p.employees > 0).map((p) => row({ title: `Professional tax, ${p.name ?? p.state}`, sub: people(p.employees), amount: p.deducted, kind: "PT", file: "pt", state: p.state, due: shortDue(p.dueText), warn: p.unconfirmed ? "Rates for this state are waiting on your CA's confirmation" : undefined }))}
              {s.lwf.filter((p) => p.applies).map((p) => row({ title: `Labour welfare fund, ${p.name ?? p.state}`, sub: people(p.employees), amount: p.total, kind: "LWF", file: "lwf", state: p.state, due: shortDue(p.dueText), warn: p.unconfirmed ? "Rates for this state are waiting on your CA's confirmation" : undefined }))}
            </ul>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Payroll files" />
          <CardBody className="flex flex-wrap gap-2">
            <FileLink runId={run.id} kind="register" label="Salary register (CSV)" />
            {canBank ? (
              <FileLink runId={run.id} kind="bank" label="Bank transfer file" />
            ) : (
              <p className="text-sm text-fg-muted">{run.isParallel ? "No bank file for a parallel run." : "The bank file is ready once the MD approves this payroll."}</p>
            )}
          </CardBody>
        </Card>
      </div>
      <Card>
        <CardHeader title="Coming up" description="Due dates for this month's payroll." />
        <CardBody>
          <ul className="flex flex-col gap-3">
            {due.map((c, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="w-14 shrink-0 rounded-lg bg-primary-soft px-2 py-1 text-center text-xs font-semibold text-primary">{formatDate(c.date!).replace(/,? \d{4}$/, "")}</span>
                <span>
                  <span className="font-medium">{c.item}</span>
                  <span className="block text-xs text-fg-muted">{c.authority}{c.state ? ` · ${c.state}` : ""}{c.form ? ` · ${c.form}` : ""}</span>
                </span>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

// ─── Parallel comparison ───────────────────────────────────────────────────

async function Parallel({ run }: { run: RunView }) {
  const { getContext } = await import("@/lib/auth/session");
  const ctx = await getContext();
  if (!ctx) return null;
  const res = await parallelComparison(ctx, run.id);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const c = res.data;
  const loaded = c.matched + c.differ > 0;
  const sorted = [...c.rows].sort((a, b) => Number(a.matches) - Number(b.matches) || Math.abs(b.netDiff ?? 0) - Math.abs(a.netDiff ?? 0));
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Figure label="Match to the rupee" value={c.matched} tone="primary" />
        <Figure label="Differ" value={c.differ} tone={c.differ ? "accent" : undefined} />
        <Figure label="Not in current payroll" value={c.missing} />
        <Figure label="Net difference" value={rupees(c.totalNetDiff)} />
      </div>
      <Card>
        <CardHeader title="Person by person" description="Our figures against your current payroll. Differences of up to ₹1 count as a match." action={run.can.edit ? <ParallelImport runId={run.id} /> : undefined} />
        <CardBody className="overflow-x-auto">
          {!loaded ? (
            <EmptyState icon={FileSpreadsheet} title="Export this month from your current payroll and load it here to compare person by person." />
          ) : (
            <Table>
              <THead>
                <TR><TH>Person</TH><TH className="text-right">Ours</TH><TH className="text-right">Current</TH><TH className="text-right">Difference</TH><TH>Where</TH></TR>
              </THead>
              <TBody>
                {sorted.map((r) => {
                  const where = r.theirs ? (["gross", "pf", "esi", "pt", "tds"] as const).filter((k) => Math.abs(r.ours[k] - r.theirs![k]) > 1) : [];
                  return (
                    <TR key={r.employeeId}>
                      <TD><p className="font-medium">{r.name}</p><p className="text-xs text-fg-muted">{r.code}</p></TD>
                      <TD className="text-right"><Money value={r.ours.net} /></TD>
                      <TD className="text-right">{r.theirs ? <Money value={r.theirs.net} /> : "—"}</TD>
                      <TD className={`text-right tnum ${r.matches ? "text-success" : "font-semibold text-warning"}`}>{r.netDiff == null ? "—" : r.matches ? "Match" : rupees(r.netDiff)}</TD>
                      <TD className="text-xs text-fg-muted">{where.map((k) => k.toUpperCase()).join(", ")}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
