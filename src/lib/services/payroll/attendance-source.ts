// Payroll: where loss-of-pay days and overtime come from (spec §5.5, §6.12).
//
// - Leave: approved unpaid leave days in the month, from the leave module's payroll feed.
// - Attendance: the numbers stored when HR locks the month in Attendance (LOP after late marks,
//   overtime, days worked). Nothing comes from attendance for a month that isn't locked there.
// When both give LOP, the larger wins, because attendance usually counts unpaid leave already.
// Overtime hours come across only when Payroll settings say so (otherSettings.overtimeFromAttendance),
// because attendance records extra minutes for everyone, managers included, and not everyone is paid overtime.
// HR can always edit or import a person's days on the run; MANUAL and IMPORT rows win.
import "server-only";
import { getPayrollLeaveInputs } from "@/lib/services/leave/payroll";
import { attendanceSummaryFor } from "@/lib/services/attendance/periods";
import { prisma } from "@/lib/db";
import { isoDate, monthEnd, monthStart } from "./common";

export type AttendanceFigures = { lopDays: number; overtimeHours?: number; daysWorked?: number };

/** Approved unpaid leave (LOP) days per person in the month. */
export async function unpaidLeaveDays(tenantId: string, month: string, employeeIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!employeeIds.length) return out;
  const rows = await getPayrollLeaveInputs(tenantId, { from: isoDate(monthStart(month))!, to: isoDate(monthEnd(month))!, employeeIds });
  for (const r of rows) if (r.lopDays > 0) out.set(r.employeeId, Math.round(r.lopDays * 100) / 100);
  return out;
}

/** Locked attendance figures for the month (empty when Attendance hasn't locked it). */
export async function lockedAttendance(tenantId: string, month: string, employeeIds: string[]): Promise<Map<string, AttendanceFigures>> {
  const out = new Map<string, AttendanceFigures>();
  if (!employeeIds.length) return out;
  const setting = await prisma.payrollSetting.findUnique({ where: { tenantId }, select: { otherSettings: true } });
  const withOt = (setting?.otherSettings as { overtimeFromAttendance?: unknown } | null)?.overtimeFromAttendance === true;
  for (const r of await attendanceSummaryFor(tenantId, month, employeeIds)) {
    out.set(r.employee.id, {
      lopDays: Math.round(r.netLopDays * 100) / 100,
      overtimeHours: withOt ? Math.round(((r.otWorkingMinutes + r.otOffDayMinutes) / 60) * 100) / 100 : 0,
      daysWorked: r.daysWorked,
    });
  }
  return out;
}

/** LOP and OT per person from every automatic source (leave, attendance). */
export async function automaticAttendance(tenantId: string, month: string, employeeIds: string[]): Promise<Map<string, AttendanceFigures & { source: "LEAVE" | "ATTENDANCE" }>> {
  const [leave, att] = await Promise.all([unpaidLeaveDays(tenantId, month, employeeIds), lockedAttendance(tenantId, month, employeeIds)]);
  const out = new Map<string, AttendanceFigures & { source: "LEAVE" | "ATTENDANCE" }>();
  for (const id of employeeIds) {
    const a = att.get(id);
    const l = leave.get(id) ?? 0;
    if (a) out.set(id, { ...a, lopDays: Math.max(a.lopDays, l), source: "ATTENDANCE" });
    else out.set(id, { lopDays: l, source: "LEAVE" });
  }
  return out;
}

/** Whether Attendance has locked the month, so its numbers feed payroll. */
export async function attendanceMonthLocked(tenantId: string, month: string): Promise<boolean> {
  const lock = await prisma.attendancePeriodLock.findUnique({ where: { tenantId_periodStart: { tenantId, periodStart: monthStart(month) } }, select: { status: true } });
  return lock?.status === "LOCKED";
}
