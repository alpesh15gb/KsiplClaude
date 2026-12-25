import Link from "next/link";
import { CalendarCheck, Download, Lock, LockOpen, TableProperties } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { getPayrollSummary, getPeriodState, listPeriods, type PeriodState } from "@/lib/services/attendance/periods";
import { getAttendanceSettings } from "@/lib/services/attendance/settings";
import { attendanceNavItems } from "@/lib/services/attendance/nav";
import { AttendanceNav } from "@/components/attendance/attendance-nav";
import { fmtDate, fmtMonth } from "@/components/attendance/status";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Checklist } from "@/components/attendance/hr/checklist";
import { MonthSwitcher } from "@/components/attendance/hr/month-switcher";
import { PeriodActions } from "@/components/attendance/hr/period-actions";
import { SummaryTable } from "@/components/attendance/hr/summary-table";
import { fmtIstDate, fmtIstDateTime, isMonthParam, istYmd } from "@/components/attendance/hr/format";

export const metadata = { title: "Month close · Attendance" };

const MP_WORD = { A: "absent", HD: "half day", P: "present" } as const;

export default async function MonthClosePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission("attendance.all");
  const sp = await searchParams;
  const raw = Array.isArray(sp.month) ? sp.month[0] : sp.month;
  const stateR = await getPeriodState(ctx, isMonthParam(raw) ? raw : undefined);
  const nav = await attendanceNavItems(ctx);

  if (!stateR.ok) {
    return (
      <div>
        <PageHeader title="Attendance" />
        <AttendanceNav items={nav} />
        <Card><EmptyState icon={CalendarCheck} title={stateR.error} /></Card>
      </div>
    );
  }
  const st = stateR.data;
  const [summaryR, periodsR, settings] = await Promise.all([getPayrollSummary(ctx, st.month), listPeriods(ctx), getAttendanceSettings(ctx.tenant.id)]);
  const rows = summaryR.ok ? summaryR.data.rows : [];
  const periods = periodsR.ok ? periodsR.data : [];
  const canManage = can(ctx.roles, "attendance.manage");
  const thisMonth = istYmd().slice(0, 7);
  const mpBecomes = MP_WORD[settings.unresolvedMpAtLock];
  const blocking = st.checklist.filter((c) => c.blocking && c.count > 0);
  const toCheck = st.checklist.filter((c) => !c.blocking && c.count > 0);
  const mp = st.checklist.find((c) => c.key === "mp")?.count ?? 0;

  const lockNote = !canManage
    ? "Only HR can recalculate, lock or reopen a month."
    : st.status === "LOCKED"
      ? null
      : !st.monthOver
        ? `You can lock ${fmtMonth(st.month)} once it ends on ${fmtDate(st.to)}.`
        : blocking.length
          ? "Clear the items marked “Must fix before locking” first."
          : null;

  return (
    <div>
      <PageHeader title="Attendance" />
      <AttendanceNav items={nav} />

      {/* Month + status + actions */}
      <div className="mb-4 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <MonthSwitcher month={st.month} basePath="/attendance/payroll" max={thisMonth} />
          <PeriodStatus status={st.status} lockedAt={st.lockedAt} reopenedAt={st.reopenedAt} />
        </div>
        {canManage ? (
          <PeriodActions
            month={st.month}
            status={st.status}
            canLock={st.canLock}
            lockNote={lockNote}
            employees={st.employees}
            missedPunches={mp}
            mpBecomes={mpBecomes}
          />
        ) : (
          <p className="text-sm text-fg-muted lg:max-w-xs lg:text-right">{lockNote}</p>
        )}
      </div>

      {/* Status line */}
      <StatusBanner st={st} people={rows.length || st.employees} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {st.status !== "LOCKED" ? (
          <Card className="overflow-hidden lg:col-span-2">
            <CardHeader
              title="Before you lock"
              description={
                blocking.length
                  ? `${blocking.length} ${blocking.length === 1 ? "item stops" : "items stop"} the lock${toCheck.length ? ` · ${toCheck.length} to check` : ""}`
                  : toCheck.length
                    ? `Nothing stops the lock · ${toCheck.length} ${toCheck.length === 1 ? "item" : "items"} to check`
                    : "Everything is in order."
              }
            />
            <div className="mt-3 border-t border-border">
              <Checklist items={st.checklist} />
            </div>
          </Card>
        ) : (
          <Card className="lg:col-span-2">
            <CardHeader title="What locking did" />
            <ul className="space-y-2 p-4 text-sm text-fg-muted">
              <li className="flex gap-2"><Lock className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> Days in {fmtMonth(st.month)} can&apos;t be changed by fixes, leave or new punches.</li>
              <li className="flex gap-2"><Lock className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> Missed punches that were still open became {mpBecomes}.</li>
              <li className="flex gap-2"><Lock className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> Payroll reads the numbers below. Reopen the month if something must change.</li>
            </ul>
          </Card>
        )}

        <Card className="overflow-hidden">
          <CardHeader title="Months closed" />
          {periods.length === 0 ? (
            <EmptyState icon={CalendarCheck} title="No month has been locked yet." className="py-8" />
          ) : (
            <ul className="mt-3 divide-y divide-border border-t border-border">
              {periods.slice(0, 8).map((p) => (
                <li key={p.month}>
                  <Link
                    href={`/attendance/payroll?month=${p.month}`}
                    aria-current={p.month === st.month ? "page" : undefined}
                    className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-subtle/70 aria-[current=page]:bg-primary-soft"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{fmtMonth(p.month)}</span>
                      <span className="block text-xs text-fg-muted">
                        {p.status === "LOCKED" && p.lockedAt ? `Locked ${fmtIstDate(p.lockedAt)} · ` : ""}
                        <span className="tnum">{p.employees.toLocaleString("en-IN")}</span> people
                      </span>
                    </span>
                    {p.status === "LOCKED" ? <StatusPill tone="success">Locked</StatusPill> : p.status === "REOPENED" ? <StatusPill tone="warning">Reopened</StatusPill> : <StatusPill>Open</StatusPill>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="overflow-hidden lg:col-span-3">
          <CardHeader
            title="Payroll summary"
            description={
              rows.length
                ? st.status === "LOCKED"
                  ? `What payroll uses for ${fmtMonth(st.month)}. Net payable already takes off late-mark cuts.`
                  : `Numbers from the last lock. Payroll keeps using these until you lock ${fmtMonth(st.month)} again.`
                : undefined
            }
            action={
              rows.length ? (
                <Button asChild variant="secondary" size="sm">
                  <a href={`/attendance/export?kind=summary&month=${st.month}`} download>
                    <Download aria-hidden /> <span className="hidden sm:inline">Export</span> CSV
                  </a>
                </Button>
              ) : undefined
            }
          />
          {rows.length ? (
            <div className="mt-3 border-t border-border">
              <SummaryTable rows={rows} />
            </div>
          ) : (
            <EmptyState
              icon={TableProperties}
              title={
                st.monthOver
                  ? `Lock ${fmtMonth(st.month)} to see payable days, LOP, late marks and overtime for each person here.`
                  : `${fmtMonth(st.month)} is still running. Its payroll numbers show here once the month ends and is locked.`
              }
            />
          )}
        </Card>
      </div>
    </div>
  );
}

function PeriodStatus({ status, lockedAt, reopenedAt }: { status: "OPEN" | "LOCKED" | "REOPENED"; lockedAt: Date | null; reopenedAt: Date | null }) {
  if (status === "LOCKED") return <StatusPill tone="success" className="self-start sm:self-auto"><Lock className="size-3.5" aria-hidden /> Locked on {fmtIstDate(lockedAt)}</StatusPill>;
  if (status === "REOPENED") return <StatusPill tone="warning" className="self-start sm:self-auto"><LockOpen className="size-3.5" aria-hidden /> Reopened {reopenedAt ? `on ${fmtIstDate(reopenedAt)}` : ""}</StatusPill>;
  return <StatusPill tone="neutral" className="self-start sm:self-auto">Open</StatusPill>;
}

function StatusBanner({ st, people }: { st: PeriodState; people: number }) {
  if (st.status === "LOCKED") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-[10px] border border-success/30 bg-success-soft px-4 py-3 text-sm">
        <Lock className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
        <p>
          <span className="font-medium text-fg">Locked for payroll</span>
          <span className="text-fg-muted"> on {fmtIstDateTime(st.lockedAt)}{st.lockedBy ? ` by ${st.lockedBy}` : ""} · {people.toLocaleString("en-IN")} people · {fmtDate(st.from, { year: false })} to {fmtDate(st.to)}</span>
        </p>
      </div>
    );
  }
  if (st.status === "REOPENED") {
    return (
      <div className="mb-4 flex items-start gap-3 rounded-[10px] border border-warning/35 bg-warning-soft px-4 py-3 text-sm">
        <LockOpen className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <p>
          <span className="font-medium text-fg">Reopened on {fmtIstDateTime(st.reopenedAt)}</span>
          {st.reopenReason ? <span className="text-fg-muted">. Reason: “{st.reopenReason}”</span> : null}
          <span className="text-fg-muted">. Fix what&apos;s needed, then lock it again.</span>
        </p>
      </div>
    );
  }
  return (
    <p className="mb-4 text-sm text-fg-muted">
      {fmtDate(st.from, { year: false })} to {fmtDate(st.to)} · <span className="tnum">{st.employees.toLocaleString("en-IN")}</span> people
      {st.monthOver ? " · The month has ended and can be locked." : " · The month is still running."}
    </p>
  );
}
