// Mapping between the attendance services (src/lib/services/attendance) and the v1 contract (src/shared/attendance).
import "server-only";
import { ApiError } from "@/lib/api/http";
import type { AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import type { DayCell, DayDetail, MonthView, TeamPerson as SvcTeamPerson, TeamToday } from "@/lib/services/attendance/views";
import type { RegularisationRow } from "@/lib/services/attendance/regularisation";
import {
  ATTENDANCE_STATUS_META,
  type AttendanceDay,
  type AttendanceDayResponse,
  type AttendanceDayStatus,
  type AttendanceMonthResponse,
  type RegularisationItem,
  type TeamPerson,
  type TeamTodayResponse,
} from "@/shared/attendance";

/** Service Result -> data, or the v1 error envelope (400 from a service is a validation failure: 422). */
export function unwrap<T>(r: Result<T>): T {
  if (r.ok) return r.data;
  const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v?.[0] ?? r.error])) : undefined;
  const map = { 400: "validation_failed", 403: "forbidden", 404: "not_found", 409: "conflict" } as const;
  throw new ApiError(r.status === 400 ? 422 : r.status, map[r.status], r.error, fields);
}

/** Self endpoints need an employee record (an auditor account has none). */
export function needEmployee(ctx: AppContext, employeeId?: string) {
  if (!employeeId && !ctx.user.employeeId) throw new ApiError(404, "no_employee", "Your account isn't linked to an employee profile.");
}

/** "2026-12-10 09:42:00" -> "2026-12-10T09:42:00" (IST wall clock, no offset). */
export const wallIso = (w: string | null | undefined) => (w ? w.replace(" ", "T").slice(0, 19) : null);

export function letterOf(status: string | null | undefined, leaveCode?: string | null) {
  if (!status) return "";
  if (status === "ON_LEAVE" && leaveCode) return leaveCode;
  return ATTENDANCE_STATUS_META[status as AttendanceDayStatus]?.letter ?? "";
}

export function toApiDay(d: DayCell): AttendanceDay {
  const flags: AttendanceDay["flags"] = [];
  if (d.isLate) flags.push("LATE");
  if (d.isEarlyOut) flags.push("EARLY_OUT");
  if (d.isMissedPunch) flags.push("MISSED_PUNCH");
  if (d.isInProgress) flags.push("IN_PROGRESS");
  if (d.isRegularised) flags.push("REGULARISED");
  if (d.isLocked) flags.push("LOCKED");
  if (d.pending) flags.push("PENDING_FIX");
  if (d.pendingPunch) flags.push("PENDING_PUNCH");
  return {
    date: d.date,
    status: d.status,
    letter: letterOf(d.status, d.leaveCode),
    label: d.status ? ATTENDANCE_STATUS_META[d.status].label : null,
    code: d.code,
    firstHalf: d.firstHalf,
    secondHalf: d.secondHalf,
    firstIn: wallIso(d.firstIn),
    lastOut: wallIso(d.lastOut),
    workedMinutes: d.workedMinutes,
    lateMinutes: d.lateMinutes,
    earlyOutMinutes: d.earlyMinutes,
    otMinutes: d.otMinutes,
    payable: d.payable,
    flags,
    shift: d.shift,
    holidayName: d.holidayName,
    leaveCode: d.leaveCode,
    pendingRegularisationId: d.pending?.id || null,
    remarks: d.remarks,
  };
}

export function toApiMonth(m: MonthView): AttendanceMonthResponse {
  return { employee: m.employee, month: m.month, today: m.today, locked: m.locked, days: m.days.map(toApiDay), summary: m.summary };
}

export function toApiDayDetail(d: DayDetail): AttendanceDayResponse {
  return {
    employee: d.employee,
    day: toApiDay(d.day),
    punches: d.punches.map(({ selfieUrl, ...p }) => ({
      ...p,
      at: wallIso(p.at) ?? p.at,
      selfieId: selfieUrl ? decodeURIComponent(selfieUrl.slice(selfieUrl.lastIndexOf("/") + 1)) : null,
    })),
    requests: d.requests.map((r) => ({
      id: r.id,
      kind: r.kind as AttendanceDayResponse["requests"][number]["kind"],
      status: r.status as AttendanceDayResponse["requests"][number]["status"],
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      inTime: wallIso(r.inTime),
      outTime: wallIso(r.outTime),
      decisionComment: r.decisionComment,
    })),
    canRegularise: d.canRegularise,
  };
}

export function toApiRegularisation(r: RegularisationRow): RegularisationItem {
  return {
    id: r.id,
    kind: r.kind,
    kindLabel: r.kindLabel,
    fromDate: r.fromDate,
    toDate: r.toDate,
    halfDay: r.halfDay,
    inTime: wallIso(r.inTime),
    outTime: wallIso(r.outTime),
    requestedStatus: r.requestedStatus,
    reason: r.reason,
    note: r.note,
    status: r.status as RegularisationItem["status"],
    createdAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionComment: r.decisionComment,
    waitingOn: r.waitingOn,
  };
}

function toApiPerson(p: SvcTeamPerson): TeamPerson {
  return {
    id: p.id,
    fullName: p.fullName,
    code: p.code,
    photoUrl: p.photoUrl,
    designation: p.designation,
    branch: p.branch,
    status: p.status,
    letter: letterOf(p.status, p.leaveCode),
    firstIn: wallIso(p.firstIn),
    lastOut: wallIso(p.lastOut),
    lateMinutes: p.lateMinutes,
    workedMinutes: p.workedMinutes,
    shift: p.shift,
    leaveCode: p.leaveCode,
    pending: p.pending,
    inProgress: p.isInProgress,
  };
}

export function toApiTeamToday(t: TeamToday): TeamTodayResponse {
  const g = t.groups;
  return {
    date: t.date,
    today: t.today,
    scope: t.scope,
    total: t.total,
    counts: { NOT_PUNCHED: g.NOT_PUNCHED.length, LATE: g.LATE.length, PRESENT: g.PRESENT.length, ON_LEAVE: g.ON_LEAVE.length, OFF: g.OFF.length },
    groups: {
      NOT_PUNCHED: g.NOT_PUNCHED.map(toApiPerson),
      LATE: g.LATE.map(toApiPerson),
      PRESENT: g.PRESENT.map(toApiPerson),
      ON_LEAVE: g.ON_LEAVE.map(toApiPerson),
      OFF: g.OFF.map(toApiPerson),
    },
  };
}
