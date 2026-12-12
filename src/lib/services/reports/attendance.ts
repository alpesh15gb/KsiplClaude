// Monthly attendance summary (spec §11.4 Attendance: Monthly attendance summary).
// Reads the attendance module's stored days and counts them with its own summarise(),
// so the numbers match My attendance and the muster. Once the month is locked, LOP and
// payable days are the locked figures payroll uses (attendanceSummaryFor).
import "server-only";
import type { AttendanceDay } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { summarise, type DayCell } from "@/lib/services/attendance/views";
import { attendanceSummaryFor } from "@/lib/services/attendance/periods";
import { processRecomputeQueue } from "@/lib/services/attendance/compute";
import { dbDate, fmtCount, fmtDate, fmtDays, fmtMonth, isoOf, istToday, monthEndIso, pct, peopleInScope, r2, scopeLabel, type ReportAccess } from "./common";
import type { ReportData, ReportFilters, ReportRow } from "./types";

/** A stored day as the attendance module's DayCell, with only what summarise() reads filled in. */
export function cellOf(d: Pick<AttendanceDay, "attendanceDate" | "status" | "statusCode" | "firstInLocal" | "workedMinutes" | "otMinutes" | "isLate" | "isEarlyOut" | "isMissedPunch" | "isInProgress" | "payableValue">): DayCell {
  return {
    date: isoOf(d.attendanceDate)!,
    status: d.status,
    code: d.statusCode,
    firstHalf: null,
    secondHalf: null,
    firstIn: d.firstInLocal ? d.firstInLocal.toISOString() : null,
    lastOut: null,
    workedMinutes: d.workedMinutes,
    grossMinutes: 0,
    effectiveMinutes: 0,
    lateMinutes: 0,
    earlyMinutes: 0,
    otMinutes: d.otMinutes,
    isLate: d.isLate,
    isEarlyOut: d.isEarlyOut,
    isMissedPunch: d.isMissedPunch,
    isInProgress: d.isInProgress,
    isRegularised: false,
    isLocked: false,
    payable: Number(d.payableValue),
    shift: null,
    holidayName: null,
    leaveCode: null,
    pending: null,
    pendingPunch: false,
    remarks: [],
  };
}

export async function attendanceReport(ctx: AppContext, a: ReportAccess, f: ReportFilters): Promise<Omit<ReportData, "filtersUsed" | "key" | "title">> {
  const T = ctx.tenant.id;
  const month = f.month;
  const from = `${month}-01`;
  const to = monthEndIso(month);
  const today = istToday();
  const people = await peopleInScope(ctx, a, f, { from, to });
  const ids = people.map((p) => p.id);

  // Like the attendance screens: work out any days still waiting in the recompute queue first.
  try {
    await processRecomputeQueue({ tenantId: T, limit: 500 });
  } catch (e) {
    console.error("[reports] attendance recompute drain failed", e);
  }
  const waiting = ids.length
    ? await prisma.attendanceRecomputeJob.count({ where: { tenantId: T, employeeId: { in: ids }, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } } })
    : 0;

  const [days, lock] = await Promise.all([
    ids.length
      ? prisma.attendanceDay.findMany({
          where: { tenantId: T, employeeId: { in: ids }, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } },
          select: { employeeId: true, attendanceDate: true, status: true, statusCode: true, firstInLocal: true, workedMinutes: true, otMinutes: true, isLate: true, isEarlyOut: true, isMissedPunch: true, isInProgress: true, payableValue: true },
        })
      : Promise.resolve([]),
    prisma.attendancePeriodLock.findUnique({ where: { tenantId_periodStart: { tenantId: T, periodStart: dbDate(from) } } }),
  ]);
  const locked = lock?.status === "LOCKED";
  const lockedRows = locked && ids.length ? new Map((await attendanceSummaryFor(T, month, ids)).map((r) => [r.employee.id, r])) : new Map();

  const byEmp = new Map<string, DayCell[]>();
  for (const d of days) {
    const list = byEmp.get(d.employeeId) ?? [];
    list.push(cellOf(d));
    byEmp.set(d.employeeId, list);
  }

  const tot = { present: 0, absent: 0, halfDay: 0, leave: 0, weeklyOff: 0, holiday: 0, onDuty: 0, missedPunch: 0, late: 0, lop: 0, payable: 0, working: 0 };
  const rows: ReportRow[] = [];
  if (days.length) {
    for (const p of people) {
      const s = summarise(byEmp.get(p.id) ?? [], today);
      const l = lockedRows.get(p.id);
      const lop = l ? l.netLopDays : r2(s.lopDays);
      const payable = l ? l.netPayableDays : r2(s.payableDays);
      const late = l ? l.lateCount : s.late;
      rows.push({
        name: p.name,
        code: p.code,
        branch: p.branch,
        department: p.department,
        present: s.present,
        absent: s.absent,
        halfDay: s.halfDay,
        leave: s.leave,
        weeklyOff: s.weeklyOff,
        holiday: s.holiday,
        onDuty: s.onDuty,
        missedPunch: s.missedPunch,
        late,
        lop,
        payable,
      });
      tot.present += s.present;
      tot.absent += s.absent;
      tot.halfDay += s.halfDay;
      tot.leave += s.leave;
      tot.weeklyOff += s.weeklyOff;
      tot.holiday += s.holiday;
      tot.onDuty += s.onDuty;
      tot.missedPunch += s.missedPunch;
      tot.late += late;
      tot.lop += lop;
      tot.payable += payable;
      tot.working += s.workingDays;
    }
    rows.sort((x, y) => Number(y.lop) - Number(x.lop) || Number(y.absent) - Number(x.absent) || String(x.name).localeCompare(String(y.name)));
  }

  const presentRate = pct(tot.present + tot.onDuty + tot.halfDay / 2, tot.working);
  const notes: string[] = [];
  if (waiting > 0) notes.push(`Some days are still being worked out from the punches. Open the report again in a minute for the full count.`);
  if (locked) notes.push(`${fmtMonth(month)} is locked for payroll (${fmtDate(isoOf(lock!.lockedAt))}). Late marks, LOP and payable days are the locked figures payroll uses.`);
  else if (to >= today && from <= today) notes.push(`${fmtMonth(month)} is still running, so days after today aren't counted. LOP days can change until HR locks the month.`);
  else if (days.length) notes.push(`${fmtMonth(month)} isn't locked yet. LOP days can change until HR locks the month for payroll.`);

  return {
    periodLabel: fmtMonth(month),
    scopeLabel: scopeLabel(a, people.length),
    tiles: [
      { label: "Present rate", value: presentRate === null ? "—" : `${presentRate}%`, hint: "Present, on duty and half days ÷ working days", tone: "primary" },
      { label: "Absent days", value: fmtDays(tot.absent), hint: `${fmtCount(tot.missedPunch)} missed punch ${tot.missedPunch === 1 ? "day" : "days"}`, tone: tot.absent ? "danger" : undefined },
      { label: "Leave days", value: fmtDays(tot.leave), hint: `${fmtDays(tot.halfDay)} half days`, tone: "info" },
      { label: "Late marks", value: fmtCount(tot.late), tone: tot.late ? "warning" : undefined },
      { label: "LOP days", value: fmtDays(tot.lop), hint: locked ? "Locked for payroll" : "Not locked yet", tone: tot.lop ? "danger" : undefined },
    ],
    tables: [
      {
        key: "muster",
        title: "Muster summary by person",
        description: "Most LOP days first.",
        columns: [
          { key: "name", label: "Employee", sub: { key: "code", label: "Employee code" } },
          { key: "department", label: "Department", wide: true },
          { key: "branch", label: "Branch", wide: true },
          { key: "present", label: "Present", kind: "decimal" },
          { key: "absent", label: "Absent", kind: "decimal" },
          { key: "halfDay", label: "Half day", kind: "decimal" },
          { key: "leave", label: "Leave", kind: "decimal" },
          { key: "weeklyOff", label: "Week off", kind: "decimal" },
          { key: "holiday", label: "Holiday", kind: "decimal" },
          { key: "onDuty", label: "On duty or WFH", kind: "decimal", wide: true },
          { key: "missedPunch", label: "Missed punch", kind: "decimal", wide: true },
          { key: "late", label: "Late marks", kind: "int" },
          { key: "lop", label: "LOP days", kind: "decimal" },
          { key: "payable", label: "Payable days", kind: "decimal" },
        ],
        rows,
        totals: rows.length
          ? { name: "Total", present: tot.present, absent: tot.absent, halfDay: tot.halfDay, leave: tot.leave, weeklyOff: tot.weeklyOff, holiday: tot.holiday, onDuty: tot.onDuty, missedPunch: tot.missedPunch, late: tot.late, lop: r2(tot.lop), payable: r2(tot.payable) }
          : undefined,
        empty: people.length ? `No attendance has been worked out for ${fmtMonth(month)} yet.` : "No one matches these filters.",
      },
    ],
    notes,
  };
}
