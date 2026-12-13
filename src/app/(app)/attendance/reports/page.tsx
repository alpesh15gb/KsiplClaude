import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { listPeriods } from "@/lib/services/attendance/periods";
import { attendanceNavItems } from "@/lib/services/attendance/nav";
import { AttendanceNav } from "@/components/attendance/attendance-nav";
import { shiftMonth } from "@/components/attendance/status";
import { PageHeader } from "@/components/ui/misc";
import { ReportCard, type ReportKind } from "@/components/attendance/hr/report-card";
import { istYmd, previousMonth } from "@/components/attendance/hr/format";

export const metadata = { title: "Reports · Attendance" };

const REPORTS: { kind: ReportKind; title: string; description: string; columns: string; filters?: boolean }[] = [
  {
    kind: "muster",
    title: "Muster",
    description: "One row per person, one column per day with the status letter, and the month's totals.",
    columns: "Code, name, branch, department · each day (P, A, HD, WO …) · P, A, HD, leave, week off, holiday and payable totals",
  },
  {
    kind: "summary",
    title: "Payroll summary",
    description: "The locked numbers payroll uses: payable days, LOP, late-mark cuts, overtime and comp-off.",
    columns: "Days in month, payable, LOP, late marks, late cut, net payable, net LOP, days worked, OT on working and off days, comp-off",
  },
  {
    kind: "daily",
    title: "Daily attendance",
    description: "Every person, every day: first in, last out, hours worked, late or early, overtime.",
    columns: "Date, code, name, branch, status, in, out, hours, late by, left early by, OT, regularised",
  },
  {
    kind: "late",
    title: "Late marks",
    description: "Only the days someone came in late or left early, to review before the month closes.",
    columns: "Same columns as daily attendance, for late or early days only",
  },
  {
    kind: "punches",
    title: "Raw punches",
    description: "Every punch from machines and phones as it arrived, including ones not linked to anyone.",
    columns: "Date, time, machine id, code, name, phone or machine, machine or place, direction, notes",
    filters: false,
  },
];

export default async function AttendanceReportsPage() {
  const ctx = await requirePermission("attendance.all");
  const tenantId = ctx.tenant.id;
  const [nav, periodsR, branches, departments] = await Promise.all([
    attendanceNavItems(ctx),
    listPeriods(ctx),
    prisma.branch.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const thisMonth = istYmd().slice(0, 7);
  const months = Array.from({ length: 13 }, (_, i) => shiftMonth(thisMonth, -i));
  const locked = periodsR.ok ? periodsR.data.filter((p) => p.status === "LOCKED").map((p) => p.month) : [];
  // Reopened months still hold their last locked numbers.
  const withSummary = periodsR.ok ? periodsR.data.filter((p) => p.status !== "OPEN").map((p) => p.month) : [];
  const prev = previousMonth();

  return (
    <div>
      <PageHeader title="Attendance" />
      <AttendanceNav items={nav} />
      <div className="mb-4">
        <h2 className="text-[16px] font-semibold">Reports and exports</h2>
        <p className="text-sm text-fg-muted">Download a month as a CSV file. Branch and department narrow the list to those people.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {REPORTS.map((r) => (
          <ReportCard
            key={r.kind}
            {...r}
            months={months}
            defaultMonth={r.kind === "summary" && locked.length && !locked.includes(prev) ? locked[0] : prev}
            lockedMonths={r.kind === "summary" ? withSummary : undefined}
            branches={branches}
            departments={departments}
          />
        ))}
      </div>
    </div>
  );
}
