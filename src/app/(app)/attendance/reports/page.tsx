import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { can } from "@/lib/rbac";
import { listPeriods } from "@/lib/services/attendance/periods";
import { attendanceNavItems } from "@/lib/services/attendance/nav";
import { AttendanceNav } from "@/components/attendance/attendance-nav";
import { shiftMonth } from "@/components/attendance/status";
import { PageHeader } from "@/components/ui/misc";
import { ReportBuilder } from "@/components/attendance/hr/report-builder";
import { istYmd } from "@/components/attendance/hr/format";

export const metadata = { title: "Reports · Attendance" };

// HR and payroll see every report for everyone; supervisors see the attendance reports for their own team.
export default async function AttendanceReportsPage() {
  const ctx = await requirePermission(["attendance.all", "attendance.team"]);
  const tenantId = ctx.tenant.id;
  const hr = can(ctx.roles, "attendance.all");
  const [nav, periodsR, branches, departments] = await Promise.all([
    attendanceNavItems(ctx),
    hr ? listPeriods(ctx) : Promise.resolve(null),
    prisma.branch.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { tenantId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const today = istYmd();
  const months = Array.from({ length: 13 }, (_, i) => shiftMonth(today.slice(0, 7), -i));
  // Reopened months still hold their last locked numbers.
  const lockedMonths = periodsR?.ok ? periodsR.data.filter((p) => p.status !== "OPEN").map((p) => p.month) : [];

  return (
    <div>
      <PageHeader title="Attendance" />
      <AttendanceNav items={nav} />
      <div className="mb-4">
        <h2 className="text-[16px] font-semibold">Reports</h2>
        <p className="text-sm text-fg-muted">Pick the dates and who to include, then download a report as Excel or CSV, or print it.</p>
      </div>
      <ReportBuilder today={today} months={months} branches={branches} departments={departments} hr={hr} lockedMonths={lockedMonths} />
    </div>
  );
}
