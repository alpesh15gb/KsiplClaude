// Read models for the attendance screens and the v1 API: my month, one day's detail, team today, muster.
// Every function checks scope (self / team / all) and drains due recomputes first so screens never show stale
// days after a punch, an approval or a correction.
import "server-only";
import type { AttendanceDayStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ok, fail, NO_ACCESS, NOT_FOUND, ACTIVE_STATUSES, type Result } from "@/lib/services/org-common";
import { addDays, dateToWall } from "@/lib/attendance/engine-pkg/index.js";
import { istToday, processRecomputeQueue } from "./compute";
import { selfieUrl, selfiesForPunches } from "./selfies";
import { getAttendanceSettings } from "./settings-read";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const monthStart = (m: string) => `${m}-01`;
export const monthEnd = (m: string) => addDays(addDays(`${m}-28`, 4).slice(0, 7) + "-01", -1);
export const isMonth = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** Who may see whose attendance. */
export function scopeFor(ctx: AppContext, employeeId: string): "self" | "team" | "all" | null {
  if (employeeId === ctx.actor.employeeId && can(ctx.roles, "attendance.self")) return "self";
  if (can(ctx.roles, "attendance.all")) return "all";
  if (can(ctx.roles, "attendance.team") && ctx.actor.teamIds.has(employeeId)) return "team";
  return null;
}

async function drain(tenantId: string) {
  try {
    await processRecomputeQueue({ tenantId, limit: 300 });
  } catch (e) {
    console.error("[attendance] recompute drain failed", e);
  }
}

export type DayCell = {
  date: string;
  status: AttendanceDayStatus | null;
  code: string | null;
  firstHalf: AttendanceDayStatus | null;
  secondHalf: AttendanceDayStatus | null;
  firstIn: string | null; // wall clock "yyyy-MM-dd HH:mm:ss"
  lastOut: string | null;
  workedMinutes: number;
  grossMinutes: number;
  effectiveMinutes: number;
  lateMinutes: number;
  earlyMinutes: number;
  otMinutes: number;
  isLate: boolean;
  isEarlyOut: boolean;
  isMissedPunch: boolean;
  isInProgress: boolean;
  isRegularised: boolean;
  isLocked: boolean;
  payable: number;
  shift: { id: string; code: string; name: string; start: string; end: string; colour: string | null } | null;
  holidayName: string | null;
  leaveCode: string | null;
  pending: { id: string; kind: string } | null; // a pending regularisation covers this day
  pendingPunch: boolean; // a phone punch on this day waits for approval
  remarks: string[];
};

export type MonthSummary = {
  present: number; absent: number; halfDay: number; missedPunch: number; leave: number; weeklyOff: number; holiday: number;
  onDuty: number; late: number; earlyOut: number; otMinutes: number; payableDays: number; lopDays: number; workingDays: number;
  avgWorkedMinutes: number;
};

export type MonthView = {
  employee: { id: string; fullName: string; code: string; photoUrl: string | null; designation: string | null; branch: string | null };
  month: string;
  today: string;
  days: DayCell[];
  summary: MonthSummary;
  locked: boolean;
};

type Emp = { id: string; fullName: string; code: string; photoUrl: string | null; designation: { name: string } | null; branch: { name: string } | null };

async function shiftsById(tenantId: string) {
  const rows = await prisma.shift.findMany({ where: { tenantId }, select: { id: true, code: true, name: true, startTime: true, endTime: true, colour: true, type: true, bandStart: true, bandEnd: true } });
  return new Map(rows.map((s) => [s.id, { id: s.id, code: s.code, name: s.name, start: s.type === "FLEXIBLE" && s.bandStart ? s.bandStart : s.startTime, end: s.type === "FLEXIBLE" && s.bandEnd ? s.bandEnd : s.endTime, colour: s.colour }]));
}

async function holidayNames(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  try {
    const rows = await (prisma as unknown as { holiday: { findMany: (a: unknown) => Promise<{ id: string; name: string }[]> } }).holiday.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    return new Map(rows.map((h) => [h.id, h.name]));
  } catch {
    return new Map<string, string>();
  }
}

function toCell(d: Prisma.AttendanceDayGetPayload<object>, shifts: Map<string, DayCell["shift"]>, hol: Map<string, string>): Omit<DayCell, "pending" | "pendingPunch"> {
  return {
    date: ymd(d.attendanceDate), status: d.status, code: d.statusCode, firstHalf: d.firstHalfStatus, secondHalf: d.secondHalfStatus,
    firstIn: d.firstInLocal ? dateToWall(d.firstInLocal) : null, lastOut: d.lastOutLocal ? dateToWall(d.lastOutLocal) : null,
    workedMinutes: d.workedMinutes, grossMinutes: d.workedMinutesGross, effectiveMinutes: d.workedMinutesEffective,
    lateMinutes: d.lateInMinutes, earlyMinutes: d.earlyOutMinutes, otMinutes: d.otMinutes, isLate: d.isLate, isEarlyOut: d.isEarlyOut,
    isMissedPunch: d.isMissedPunch, isInProgress: d.isInProgress, isRegularised: d.isRegularised, isLocked: d.isLocked,
    payable: Number(d.payableValue), shift: d.shiftId ? shifts.get(d.shiftId) ?? null : null,
    holidayName: d.holidayId ? hol.get(d.holidayId) ?? "Holiday" : null, leaveCode: d.leaveTypeCode, remarks: d.remarks,
  };
}

function emptyCell(date: string): DayCell {
  return {
    date, status: null, code: null, firstHalf: null, secondHalf: null, firstIn: null, lastOut: null, workedMinutes: 0, grossMinutes: 0,
    effectiveMinutes: 0, lateMinutes: 0, earlyMinutes: 0, otMinutes: 0, isLate: false, isEarlyOut: false, isMissedPunch: false,
    isInProgress: false, isRegularised: false, isLocked: false, payable: 0, shift: null, holidayName: null, leaveCode: null,
    pending: null, pendingPunch: false, remarks: [],
  };
}

export function summarise(days: DayCell[], today: string): MonthSummary {
  const s: MonthSummary = { present: 0, absent: 0, halfDay: 0, missedPunch: 0, leave: 0, weeklyOff: 0, holiday: 0, onDuty: 0, late: 0, earlyOut: 0, otMinutes: 0, payableDays: 0, lopDays: 0, workingDays: 0, avgWorkedMinutes: 0 };
  let workedSum = 0, workedN = 0;
  for (const d of days) {
    if (!d.status || d.date > today) continue;
    // Today before the first punch isn't an absence yet.
    if (d.date === today && (d.status === "ABSENT" || d.status === "MISSED_PUNCH") && !d.firstIn) continue;
    switch (d.status) {
      case "PRESENT": case "WEEKLY_OFF_WORKED": case "HOLIDAY_WORKED": s.present++; break;
      case "ABSENT": s.absent++; break;
      case "HALF_DAY": s.halfDay++; break;
      case "MISSED_PUNCH": s.missedPunch++; break;
      case "ON_LEAVE": s.leave++; break;
      case "WEEKLY_OFF": s.weeklyOff++; break;
      case "HOLIDAY": s.holiday++; break;
      case "ON_DUTY": case "WORK_FROM_HOME": s.onDuty++; break;
    }
    if (d.status !== "WEEKLY_OFF" && d.status !== "HOLIDAY" && d.status !== "NOT_JOINED" && d.status !== "SEPARATED") s.workingDays++;
    if (d.isLate) s.late++;
    if (d.isEarlyOut) s.earlyOut++;
    s.otMinutes += d.otMinutes;
    s.payableDays += d.payable;
    if (d.status !== "NOT_JOINED" && d.status !== "SEPARATED") s.lopDays += d.isInProgress ? 0 : Math.max(0, 1 - d.payable);
    if (d.workedMinutes > 0 && !d.isInProgress) { workedSum += d.workedMinutes; workedN++; }
  }
  s.avgWorkedMinutes = workedN ? Math.round(workedSum / workedN) : 0;
  return s;
}

export async function getMonth(ctx: AppContext, input: { employeeId?: string; month?: string }): Promise<Result<MonthView>> {
  const tenantId = ctx.tenant.id;
  const employeeId = input.employeeId || ctx.actor.employeeId;
  if (!employeeId) return fail(400, "Your account isn't linked to an employee record. Ask HR.");
  if (!scopeFor(ctx, employeeId)) return fail(403, NO_ACCESS);
  const today = istToday();
  const month = isMonth(input.month) ? input.month : today.slice(0, 7);
  await drain(tenantId);
  const emp = await prisma.employee.findFirst({
    where: { id: employeeId, tenantId },
    select: { id: true, fullName: true, code: true, photoUrl: true, designation: { select: { name: true } }, branch: { select: { name: true } } },
  });
  if (!emp) return fail(404, NOT_FOUND);
  const from = monthStart(month), to = monthEnd(month);
  const [rows, shifts, regs, pendingPunches, lock] = await Promise.all([
    prisma.attendanceDay.findMany({ where: { tenantId, employeeId, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } } }),
    shiftsById(tenantId),
    prisma.attendanceRegularisation.findMany({ where: { tenantId, employeeId, status: "PENDING", fromDate: { lte: dbDate(to) }, toDate: { gte: dbDate(from) } }, select: { id: true, kind: true, fromDate: true, toDate: true } }),
    pendingPhonePunchDates(tenantId, [employeeId], from, to),
    prisma.attendancePeriodLock.findFirst({ where: { tenantId, status: "LOCKED", periodStart: { lte: dbDate(to) }, periodEnd: { gte: dbDate(from) } } }),
  ]);
  const hol = await holidayNames(rows.map((r) => r.holidayId).filter((x): x is string => !!x));
  const byDate = new Map(rows.map((r) => [ymd(r.attendanceDate), r]));
  const days: DayCell[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const r = byDate.get(d);
    const cell: DayCell = r ? { ...toCell(r, shifts, hol), pending: null, pendingPunch: false } : emptyCell(d);
    const reg = regs.find((x) => ymd(x.fromDate) <= d && d <= ymd(x.toDate));
    if (reg) cell.pending = { id: reg.id, kind: reg.kind };
    cell.pendingPunch = pendingPunches.has(`${employeeId}|${d}`);
    days.push(cell);
  }
  return ok({ employee: flatEmp(emp), month, today, days, summary: summarise(days, today), locked: !!lock });
}

function flatEmp(e: Emp) {
  return { id: e.id, fullName: e.fullName, code: e.code, photoUrl: e.photoUrl, designation: e.designation?.name ?? null, branch: e.branch?.name ?? null };
}

async function pendingPhonePunchDates(tenantId: string, employeeIds: string[], from: string, to: string) {
  const rows = await prisma.rawPunch.findMany({
    where: { tenantId, source: "MOBILE", employeeId: { in: employeeIds }, punchLocal: { gte: dbDate(from), lt: dbDate(addDays(to, 1)) } },
    select: { id: true, employeeId: true, punchLocal: true },
  });
  if (!rows.length) return new Set<string>();
  const details = await prisma.mobilePunchDetail.findMany({ where: { tenantId, rawPunchId: { in: rows.map((r) => r.id) }, approvalRequestId: { not: null } }, select: { rawPunchId: true, approvalRequestId: true } });
  const appr = details.length ? await prisma.approvalRequest.findMany({ where: { id: { in: details.map((d) => d.approvalRequestId!) }, status: "PENDING" }, select: { id: true } }) : [];
  const pendingIds = new Set(appr.map((a) => a.id));
  const pendingRaw = new Set(details.filter((d) => pendingIds.has(d.approvalRequestId!)).map((d) => d.rawPunchId));
  return new Set(rows.filter((r) => pendingRaw.has(r.id)).map((r) => `${r.employeeId}|${ymd(r.punchLocal)}`));
}

export type PunchView = {
  id: string; at: string; direction: string | null; source: "DEVICE" | "MOBILE" | "MANUAL"; where: string | null;
  counted: boolean; note: string | null; flags: string[];
  /** Phone punch selfie (web address), when one was taken. */
  selfieUrl: string | null;
};

export type DayDetail = {
  employee: MonthView["employee"];
  day: DayCell;
  punches: PunchView[];
  requests: { id: string; kind: string; status: string; reason: string; createdAt: Date; inTime: string | null; outTime: string | null; decisionComment: string | null }[];
  canRegularise: boolean;
  canMark: boolean;
};

export async function getDayDetail(ctx: AppContext, input: { employeeId?: string; date: string; skipDrain?: boolean }): Promise<Result<DayDetail>> {
  const tenantId = ctx.tenant.id;
  const employeeId = input.employeeId || ctx.actor.employeeId;
  if (!employeeId) return fail(400, "Your account isn't linked to an employee record. Ask HR.");
  const scope = scopeFor(ctx, employeeId);
  if (!scope) return fail(403, NO_ACCESS);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return fail(400, "Pick a date.");
  // Home skips the queue drain so it stays fast; the scheduler keeps the queue short.
  if (!input.skipDrain) await drain(tenantId);
  const D = input.date;
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId }, select: { id: true, fullName: true, code: true, photoUrl: true, designation: { select: { name: true } }, branch: { select: { name: true } } } });
  if (!emp) return fail(404, NOT_FOUND);
  const [row, shifts, identities, regs, manual] = await Promise.all([
    prisma.attendanceDay.findFirst({ where: { tenantId, employeeId, attendanceDate: dbDate(D) } }),
    shiftsById(tenantId),
    prisma.employeeBiometricIdentity.findMany({ where: { tenantId, employeeId }, select: { ebioCode: true } }),
    prisma.attendanceRegularisation.findMany({ where: { tenantId, employeeId, fromDate: { lte: dbDate(D) }, toDate: { gte: dbDate(D) } }, orderBy: { createdAt: "desc" } }),
    prisma.manualPunch.findMany({ where: { tenantId, employeeId, punchLocal: { gte: dbDate(addDays(D, -1)), lt: dbDate(addDays(D, 2)) } } }),
  ]);
  const hol = await holidayNames(row?.holidayId ? [row.holidayId] : []);
  const day: DayCell = row ? { ...toCell(row, shifts, hol), pending: null, pendingPunch: false } : emptyCell(D);
  const pend = regs.find((r) => r.status === "PENDING");
  if (pend) day.pending = { id: pend.id, kind: pend.kind };
  // Punches inside the window the engine used (fallback: the calendar day).
  const winFrom = dbDate(addDays(D, -1)), winTo = dbDate(addDays(D, 2));
  const raw = await prisma.rawPunch.findMany({
    where: {
      tenantId, isIllegal: false, punchLocal: { gte: winFrom, lt: winTo },
      OR: [{ source: "MOBILE", employeeId }, ...(identities.length ? [{ source: { not: "MOBILE" as const }, ebioCode: { in: identities.map((i) => i.ebioCode) } }] : [])],
    },
    orderBy: { punchLocal: "asc" },
  });
  const devices = await prisma.biometricDevice.findMany({ where: { tenantId, id: { in: raw.map((r) => r.deviceId).filter((x): x is string => !!x) } }, select: { id: true, name: true, isAttendanceDevice: true } });
  const devBy = new Map(devices.map((d) => [d.id, d]));
  const details = await prisma.mobilePunchDetail.findMany({ where: { tenantId, rawPunchId: { in: raw.map((r) => r.id) } }, select: { rawPunchId: true, geofenceId: true, insideGeofence: true, isMockLocation: true, approvalRequestId: true } });
  const detBy = new Map(details.map((d) => [d.rawPunchId, d]));
  const appr = details.some((d) => d.approvalRequestId) ? await prisma.approvalRequest.findMany({ where: { id: { in: details.map((d) => d.approvalRequestId!).filter(Boolean) } }, select: { id: true, status: true } }) : [];
  const apprBy = new Map(appr.map((a) => [a.id, a.status]));
  const fences = await prisma.geofence.findMany({ where: { tenantId, id: { in: details.map((d) => d.geofenceId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
  const fenceBy = new Map(fences.map((f) => [f.id, f.name]));
  const overrides = await prisma.punchOverride.findMany({ where: { tenantId, rawPunchId: { in: raw.map((r) => r.id) } } });
  const ovBy = new Map(overrides.map((o) => [o.rawPunchId, o]));
  const selfies = await selfiesForPunches(tenantId, raw.filter((r) => r.source === "MOBILE").map((r) => r.id));
  const winStart = row?.firstInLocal ?? null;
  void winStart;
  const inWindow = (wall: string) => {
    // Show punches of the attendance date, plus next-morning punches of a night shift that ends after midnight.
    if (wall.slice(0, 10) === D) return true;
    if (!day.shift) return false;
    const crosses = day.shift.end < day.shift.start;
    return crosses && wall.slice(0, 10) === addDays(D, 1) && wall.slice(11, 16) <= day.shift.end.padStart(5, "0");
  };
  const punches: PunchView[] = [];
  for (const r of raw) {
    const at = dateToWall(r.punchLocal);
    if (!inWindow(at)) continue;
    const det = detBy.get(r.id);
    const ov = ovBy.get(r.id);
    let counted = true, note: string | null = null;
    if (r.source === "MOBILE") {
      const st = det?.approvalRequestId ? apprBy.get(det.approvalRequestId) : null;
      if (st === "PENDING") { counted = false; note = "Waiting for approval"; }
      else if (st === "REJECTED" || st === "WITHDRAWN" || st === "CANCELLED") { counted = false; note = "Not approved"; }
      else if (st === "APPROVED") note = "Approved";
    } else {
      const dev = r.deviceId ? devBy.get(r.deviceId) : null;
      if (dev && !dev.isAttendanceDevice) { counted = false; note = "Door machine, not counted"; }
    }
    if (ov?.ignore) { counted = false; note = "Ignored by an approved fix"; }
    punches.push({
      id: r.id, at, direction: ov?.directionOverride ?? r.direction, source: r.source === "MOBILE" ? "MOBILE" : "DEVICE",
      where: r.source === "MOBILE" ? (det?.geofenceId ? `${det.insideGeofence ? "" : "Outside "}${fenceBy.get(det.geofenceId) ?? "location"}` : "Phone") : (r.deviceId ? devBy.get(r.deviceId)?.name ?? r.deviceName : r.deviceName) ?? "Biometric machine",
      counted, note, flags: r.flags,
      selfieUrl: selfies.has(r.id) ? selfieUrl(selfies.get(r.id)!) : null,
    });
  }
  for (const m of manual) {
    const at = dateToWall(m.punchLocal);
    if (!inWindow(at)) continue;
    punches.push({ id: m.id, at, direction: m.direction, source: "MANUAL", where: "Added by an approved fix", counted: true, note: null, flags: [], selfieUrl: null });
  }
  punches.sort((a, b) => a.at.localeCompare(b.at));
  const isSelf = scope === "self";
  const hrFix = can(ctx.roles, "attendance.manage");
  const windowDays = hrFix ? 0 : (await getAttendanceSettings(ctx.tenant.id)).regularisationWindowDays;
  return ok({
    employee: flatEmp(emp), day, punches,
    requests: regs.map((r) => ({ id: r.id, kind: r.kind, status: r.status, reason: r.reason, createdAt: r.createdAt, inTime: r.requestedInLocal ? dateToWall(r.requestedInLocal) : null, outTime: r.requestedOutLocal ? dateToWall(r.requestedOutLocal) : null, decisionComment: r.decisionComment })),
    canRegularise: isSelf && !day.isLocked && D <= istToday(),
    canMark: !isSelf && !day.isLocked && D <= istToday() &&
      (hrFix || (scope === "team" && can(ctx.roles, "attendance.team") && D >= addDays(istToday(), -windowDays))),
  });
}

export type TeamPerson = {
  id: string; fullName: string; code: string; photoUrl: string | null; designation: string | null; branch: string | null;
  status: AttendanceDayStatus | null; code2: string | null; firstIn: string | null; lastOut: string | null; lateMinutes: number;
  shift: DayCell["shift"]; leaveCode: string | null; pending: boolean; isInProgress: boolean; workedMinutes: number;
};
export type TeamGroupKey = "NOT_PUNCHED" | "LATE" | "PRESENT" | "ON_LEAVE" | "OFF";
export type TeamToday = { date: string; today: string; groups: Record<TeamGroupKey, TeamPerson[]>; total: number; scope: "team" | "all" };

/** Team (or company) on one date, grouped as ui-guide §7.2: Not punched · Late · Present · On leave · Week off. */
export async function getTeamDay(ctx: AppContext, input: { date?: string; branchId?: string; departmentId?: string; q?: string; skipDrain?: boolean }): Promise<Result<TeamToday>> {
  const tenantId = ctx.tenant.id;
  const all = can(ctx.roles, "attendance.all");
  if (!all && !can(ctx.roles, "attendance.team")) return fail(403, NO_ACCESS);
  const today = istToday();
  const date = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : today;
  if (!input.skipDrain) await drain(tenantId);
  const useTeam = !all || (ctx.actor.teamIds.size > 0 && !input.branchId && !input.departmentId && !input.q && !can(ctx.roles, "attendance.manage"));
  const where: Prisma.EmployeeWhereInput = {
    tenantId, status: { in: ACTIVE_STATUSES },
    ...(useTeam ? { id: { in: [...ctx.actor.teamIds] } } : {}),
    ...(input.branchId ? { branchId: input.branchId } : {}),
    ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    ...(input.q ? { OR: [{ fullName: { contains: input.q, mode: "insensitive" } }, { code: { contains: input.q, mode: "insensitive" } }] } : {}),
  };
  const emps = await prisma.employee.findMany({ where, select: { id: true, fullName: true, code: true, photoUrl: true, designation: { select: { name: true } }, branch: { select: { name: true } } }, orderBy: { fullName: "asc" }, take: 3000 });
  const ids = emps.map((e) => e.id);
  const [days, shifts, regs, pendingPunch] = await Promise.all([
    prisma.attendanceDay.findMany({ where: { tenantId, employeeId: { in: ids }, attendanceDate: dbDate(date) } }),
    shiftsById(tenantId),
    prisma.attendanceRegularisation.findMany({ where: { tenantId, employeeId: { in: ids }, status: "PENDING", fromDate: { lte: dbDate(date) }, toDate: { gte: dbDate(date) } }, select: { employeeId: true } }),
    pendingPhonePunchDates(tenantId, ids, date, date),
  ]);
  const byEmp = new Map(days.map((d) => [d.employeeId, d]));
  const pendingSet = new Set(regs.map((r) => r.employeeId));
  const groups: TeamToday["groups"] = { NOT_PUNCHED: [], LATE: [], PRESENT: [], ON_LEAVE: [], OFF: [] };
  for (const e of emps) {
    const d = byEmp.get(e.id);
    const p: TeamPerson = {
      ...flatEmp(e), status: d?.status ?? null, code2: d?.statusCode ?? null, firstIn: d?.firstInLocal ? dateToWall(d.firstInLocal) : null,
      lastOut: d?.lastOutLocal ? dateToWall(d.lastOutLocal) : null, lateMinutes: d?.lateInMinutes ?? 0, shift: d?.shiftId ? shifts.get(d.shiftId) ?? null : null,
      leaveCode: d?.leaveTypeCode ?? null, pending: pendingSet.has(e.id) || pendingPunch.has(`${e.id}|${date}`), isInProgress: d?.isInProgress ?? false, workedMinutes: d?.workedMinutes ?? 0,
    };
    const s = d?.status;
    if (s === "ON_LEAVE" || s === "ON_DUTY" || s === "WORK_FROM_HOME") groups.ON_LEAVE.push(p);
    else if (s === "WEEKLY_OFF" || s === "HOLIDAY" || s === "NOT_JOINED" || s === "SEPARATED") groups.OFF.push(p);
    else if (!d || !d.firstInLocal) groups.NOT_PUNCHED.push(p);
    else if (d.isLate) groups.LATE.push(p);
    else groups.PRESENT.push(p);
  }
  groups.LATE.sort((a, b) => b.lateMinutes - a.lateMinutes);
  return ok({ date, today, groups, total: emps.length, scope: useTeam ? "team" : "all" });
}

export type MusterRow = {
  employee: { id: string; fullName: string; code: string; branch: string | null; department: string | null };
  cells: { date: string; code: string | null; status: AttendanceDayStatus | null; late: boolean; pending: boolean; regularised: boolean; ot: number }[];
  summary: MonthSummary;
};
export type MusterView = { month: string; dates: string[]; rows: MusterRow[]; total: number; page: number; pageSize: number; today: string; locked: boolean };

/** Month muster grid (ui-guide §7.3): people down, days across, codes in cells. */
export async function getMuster(ctx: AppContext, input: { month?: string; branchId?: string; departmentId?: string; q?: string; page?: number; pageSize?: number; employeeIds?: string[] }): Promise<Result<MusterView>> {
  const tenantId = ctx.tenant.id;
  const all = can(ctx.roles, "attendance.all");
  if (!all && !can(ctx.roles, "attendance.team")) return fail(403, NO_ACCESS);
  const today = istToday();
  const month = isMonth(input.month) ? input.month : today.slice(0, 7);
  const from = monthStart(month), to = monthEnd(month);
  await drain(tenantId);
  const pageSize = Math.min(Math.max(input.pageSize ?? 50, 10), 500);
  const page = Math.max(1, input.page ?? 1);
  const where: Prisma.EmployeeWhereInput = {
    tenantId,
    OR: [{ status: { in: ACTIVE_STATUSES } }, { dateOfExit: { gte: dbDate(from) } }],
    ...(!all || input.employeeIds
      ? { id: { in: (input.employeeIds ?? [...ctx.actor.teamIds]).filter((id) => all || ctx.actor.teamIds.has(id)) } }
      : {}),
    ...(input.branchId ? { branchId: input.branchId } : {}),
    ...(input.departmentId ? { departmentId: input.departmentId } : {}),
    ...(input.q ? { AND: [{ OR: [{ fullName: { contains: input.q, mode: "insensitive" } }, { code: { contains: input.q, mode: "insensitive" } }] }] } : {}),
  };
  const [total, emps] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.findMany({ where, select: { id: true, fullName: true, code: true, branch: { select: { name: true } }, department: { select: { name: true } } }, orderBy: [{ code: "asc" }], skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  const ids = emps.map((e) => e.id);
  const [days, regs, lock, shifts] = await Promise.all([
    prisma.attendanceDay.findMany({ where: { tenantId, employeeId: { in: ids }, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } } }),
    prisma.attendanceRegularisation.findMany({ where: { tenantId, employeeId: { in: ids }, status: "PENDING", fromDate: { lte: dbDate(to) }, toDate: { gte: dbDate(from) } }, select: { employeeId: true, fromDate: true, toDate: true } }),
    prisma.attendancePeriodLock.findFirst({ where: { tenantId, status: "LOCKED", periodStart: { lte: dbDate(to) }, periodEnd: { gte: dbDate(from) } } }),
    shiftsById(tenantId),
  ]);
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const key = (e: string, d: string) => `${e}|${d}`;
  const dayBy = new Map(days.map((d) => [key(d.employeeId, ymd(d.attendanceDate)), d]));
  const rows: MusterRow[] = emps.map((e) => {
    const cellsFull: DayCell[] = dates.map((d) => {
      const r = dayBy.get(key(e.id, d));
      const c: DayCell = r ? { ...toCell(r, shifts, new Map()), pending: null, pendingPunch: false } : emptyCell(d);
      if (regs.some((x) => x.employeeId === e.id && ymd(x.fromDate) <= d && d <= ymd(x.toDate))) c.pending = { id: "", kind: "" };
      return c;
    });
    return {
      employee: { id: e.id, fullName: e.fullName, code: e.code, branch: e.branch?.name ?? null, department: e.department?.name ?? null },
      cells: cellsFull.map((c) => ({ date: c.date, code: c.date > today ? null : c.code, status: c.date > today ? null : c.status, late: c.isLate, pending: !!c.pending, regularised: c.isRegularised, ot: c.otMinutes })),
      summary: summarise(cellsFull, today),
    };
  });
  return ok({ month, dates, rows, total, page, pageSize, today, locked: !!lock });
}
