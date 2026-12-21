// Attendance compute worker: loads everything the engine needs for a set of employees and dates, runs
// computeEmployeeRange (packages/attendance-engine, vendored at src/lib/attendance/engine-pkg) and writes
// AttendanceDay and AttendanceException rows. Called by the recompute queue (debounced punch / leave / roster
// changes), by the nightly job and by HR's "Recompute" button. Tenant-scoped; no AppContext (jobs call it).
import "server-only";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  addDays, assemblePunches, computeEmployeeRange, dateToWall, DEFAULT_POLICY_RECORD,
  type ComputedDay, type EmployeeInput, type EngineContext, type HolidayEntry, type LeaveDay, type DutyDay, type MarkDay,
  type ManualPunchRow, type MobilePunchState, type PolicyRecord, type PunchOverrideRow, type RawPunchRow, type ShiftMaster,
  type ShiftRotation, type WeeklyOffPattern, type StoredDay, type ApprovalStatus,
} from "@/lib/attendance/engine-pkg/index.js";
import { leaveDaysFor, holidaysFor } from "@/lib/services/leave/feed";
import { getAttendanceSettings, type AttendanceSettingsView } from "./settings-read";

type Db = PrismaClient;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const wall = (d: Date) => dateToWall(d); // Timestamp(0) columns hold IST wall clock as UTC components

/** Current IST wall clock "yyyy-MM-ddTHH:mm:ss". */
export function istNow(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 19);
}
export const istToday = (now = new Date()) => istNow(now).slice(0, 10);

export function policyFromSettings(s: AttendanceSettingsView): PolicyRecord {
  return {
    ...DEFAULT_POLICY_RECORD,
    id: "__tenant__",
    hoursMode: s.hoursMode,
    otEnabled: s.otEnabled,
    otRoundingMin: s.otRoundingMin,
    offDayWorkEarns: s.offDayWorkEarns,
    unresolvedMpAtLock: s.unresolvedMpAtLock,
    regularisationWindowDays: s.regularisationWindowDays,
    regularisationMonthlyLimit: s.regularisationMonthlyLimit,
  };
}

/** App weekly-off rule {days:[0], saturdays:[2,4]} → engine rule. */
export function toEngineWeeklyOff(rule: unknown): WeeklyOffPattern["rule"] {
  const r = (rule ?? {}) as { days?: number[]; saturdays?: number[]; weekdays?: number[]; nthWeekdays?: { weekday: number; nth: number[] }[] };
  if (r.weekdays || r.nthWeekdays) return { weekdays: r.weekdays, nthWeekdays: r.nthWeekdays };
  return { weekdays: r.days ?? [], nthWeekdays: r.saturdays?.length ? [{ weekday: 6, nth: r.saturdays }] : [] };
}

/** App rotation steps [{day, shiftId}|{day, weeklyOff:true}] → engine steps array. */
export function toEngineRotationSteps(cycleDays: number, steps: unknown): string[] {
  const out: string[] = Array.from({ length: cycleDays }, () => "WEEKLY_OFF");
  for (const s of (Array.isArray(steps) ? steps : []) as { day: number; shiftId?: string | null; weeklyOff?: boolean }[]) {
    if (s.day >= 0 && s.day < cycleDays) out[s.day] = s.weeklyOff || !s.shiftId ? "WEEKLY_OFF" : s.shiftId;
  }
  return out;
}

export type TenantEngineData = { ctx: EngineContext; settings: AttendanceSettingsView; holidaysByBranch: (branchId: string | null, stateCode: string | null) => HolidayEntry[] };

async function loadTenantData(db: Db, tenantId: string, from: string, to: string, realTime: boolean): Promise<TenantEngineData> {
  const [shifts, rotations, patterns, locks, settings, holidays] = await Promise.all([
    db.shift.findMany({ where: { tenantId } }),
    db.shiftRotation.findMany({ where: { tenantId } }),
    db.weeklyOffPattern.findMany({ where: { tenantId } }),
    db.attendancePeriodLock.findMany({ where: { tenantId, status: "LOCKED" } }),
    getAttendanceSettings(tenantId, db),
    holidaysFor(tenantId, addDays(from, -3), addDays(to, 3), db).catch(() => []),
  ]);
  const shiftMap = new Map<string, ShiftMaster>(shifts.map((s) => [s.id, {
    id: s.id, code: s.code, name: s.name, type: s.type, startTime: s.bandStart && s.type === "FLEXIBLE" ? s.bandStart : s.startTime,
    endTime: s.bandEnd && s.type === "FLEXIBLE" ? s.bandEnd : s.endTime, crossesMidnight: s.crossesMidnight, breakMinutes: s.breakMinutes,
    requiredMinutes: s.requiredMinutes, bandStart: s.bandStart, bandEnd: s.bandEnd, coreStart: s.coreStart, coreEnd: s.coreEnd,
    graceInMin: s.graceInMin, graceOutMin: s.graceOutMin, fullDayMinMinutes: s.fullDayMinMinutes, halfDayMinMinutes: s.halfDayMinMinutes,
    veryLateAfterMin: s.veryLateAfterMin ?? 120, otAfterMin: s.otAfterMin ?? 30, windowBeforeMin: s.windowBeforeMin, windowAfterMin: s.windowAfterMin,
    isActive: s.isActive && !s.deletedAt,
  }]));
  const rotationMap = new Map<string, ShiftRotation>(rotations.map((r) => [r.id, { id: r.id, name: r.name, cycleDays: r.cycleDays, steps: toEngineRotationSteps(r.cycleDays, r.steps) }]));
  const patternMap = new Map<string, WeeklyOffPattern>(patterns.map((p) => [p.id, { id: p.id, name: p.name, rule: toEngineWeeklyOff(p.rule) }]));
  const fixed = holidays.filter((h) => !h.optional);
  const linkedBranches = new Set(fixed.flatMap((h) => h.branchIds));
  const cache = new Map<string, HolidayEntry[]>();
  const holidaysByBranch = (branchId: string | null, stateCode: string | null) => {
    const key = `${branchId ?? ""}|${stateCode ?? ""}`;
    let list = cache.get(key);
    if (!list) {
      // A branch linked to a calendar follows that calendar; otherwise its state's (or the all-India) calendar.
      const own = branchId && linkedBranches.has(branchId);
      list = fixed
        .filter((h) => (own ? h.branchIds.includes(branchId!) : h.branchIds.length === 0 && (h.stateCodes === null || (stateCode != null && h.stateCodes.includes(stateCode)))))
        .map((h) => ({ id: h.id, date: h.date, name: h.name, stateCodes: "ALL" as const }));
      cache.set(key, list);
    }
    return list;
  };
  const ctx: EngineContext = {
    shifts: shiftMap, rotations: rotationMap, patterns: patternMap,
    policies: [policyFromSettings(settings)], policyAssignments: [{ policyId: "__tenant__", scope: "COMPANY", scopeId: null, validFrom: "2000-01-01", validTo: null }],
    allowedShiftIds: shifts.filter((s) => s.isActive && !s.deletedAt).map((s) => s.id),
    locks: locks.map((l) => ({ periodStart: ymd(l.periodStart), periodEnd: ymd(l.periodEnd), status: "LOCKED" as const })),
    now: realTime ? istNow() : undefined,
  };
  return { ctx, settings, holidaysByBranch };
}

function rawRow(r: Prisma.RawPunchGetPayload<object>): RawPunchRow {
  return {
    id: r.id, tenantId: r.tenantId, dedupeKey: r.dedupeKey, source: r.source, ebioCode: r.ebioCode, employeeId: r.employeeId,
    deviceSerial: r.deviceSerial, deviceId: r.deviceId, deviceName: r.deviceName, punchLocal: wall(r.punchLocal), punchUtc: r.punchUtc,
    downloadLocal: r.downloadLocal ? wall(r.downloadLocal) : null, direction: r.direction, deviceDirection: r.deviceDirection,
    workCode: r.workCode, verificationType: r.verificationType, gpsLat: r.gpsLat ? Number(r.gpsLat) : null, gpsLng: r.gpsLng ? Number(r.gpsLng) : null,
    ebioLogId: r.ebioLogId, isIllegal: r.isIllegal, flags: r.flags as RawPunchRow["flags"], payload: (r.payload ?? {}) as Record<string, unknown>, deliveryId: r.deliveryId,
  };
}

export type ComputeStats = { employees: number; days: number; changed: number; skippedLocked: number; exceptions: number };

/**
 * Compute [from, to] for the given employees (all active employees of the tenant when omitted) and write the results.
 * realTime = true marks today's open shift as in progress instead of missed punch.
 */
export async function recomputeRange(
  tenantId: string, opts: { from: string; to: string; employeeIds?: string[]; realTime?: boolean }, db: Db = prisma,
): Promise<ComputeStats> {
  const { from, to } = opts;
  const lo = addDays(from, -3), hi = addDays(to, 3);
  const employees = await db.employee.findMany({
    where: { tenantId, ...(opts.employeeIds ? { id: { in: opts.employeeIds } } : { status: { notIn: ["EXITED"] } }) },
    select: { id: true, branchId: true, departmentId: true, dateOfJoining: true, dateOfExit: true, branch: { select: { stateCode: true } } },
  });
  const stats: ComputeStats = { employees: employees.length, days: 0, changed: 0, skippedLocked: 0, exceptions: 0 };
  if (!employees.length) return stats;
  const T = await loadTenantData(db, tenantId, from, to, opts.realTime ?? true);
  const devices = await db.biometricDevice.findMany({ where: { tenantId }, select: { id: true, serialNumber: true, isAttendanceDevice: true } });

  for (let i = 0; i < employees.length; i += 100) {
    const batch = employees.slice(i, i + 100);
    const ids = batch.map((e) => e.id);
    const [plans, roster, identities, regs, manual, overrides, stored, leaves] = await Promise.all([
      db.employeeShiftPlan.findMany({ where: { tenantId, employeeId: { in: ids } } }),
      db.shiftAssignment.findMany({ where: { tenantId, employeeId: { in: ids }, date: { gte: dbDate(lo), lte: dbDate(hi) } } }),
      db.employeeBiometricIdentity.findMany({ where: { tenantId, employeeId: { in: ids } } }),
      db.attendanceRegularisation.findMany({ where: { tenantId, employeeId: { in: ids }, status: "APPROVED", fromDate: { lte: dbDate(hi) }, toDate: { gte: dbDate(lo) } } }),
      db.manualPunch.findMany({ where: { tenantId, employeeId: { in: ids }, punchLocal: { gte: dbDate(lo), lte: dbDate(addDays(hi, 1)) } } }),
      db.punchOverride.findMany({ where: { tenantId } }),
      db.attendanceDay.findMany({ where: { tenantId, employeeId: { in: ids }, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } } }),
      leaveDaysFor(tenantId, ids, lo, hi, db).catch(() => []),
    ]);
    const codes = [...new Set(identities.map((x) => x.ebioCode))];
    const raw = await db.rawPunch.findMany({
      where: {
        tenantId, punchLocal: { gte: dbDate(lo), lt: dbDate(addDays(hi, 1)) }, isIllegal: false,
        OR: [{ source: "MOBILE", employeeId: { in: ids } }, ...(codes.length ? [{ source: { not: "MOBILE" as const }, ebioCode: { in: codes } }] : [])],
      },
    });
    const mobileIds = raw.filter((r) => r.source === "MOBILE").map((r) => r.id);
    const details = mobileIds.length ? await db.mobilePunchDetail.findMany({ where: { tenantId, rawPunchId: { in: mobileIds } } }) : [];
    const approvalIds = details.map((d) => d.approvalRequestId).filter((x): x is string => !!x);
    const approvals = approvalIds.length ? await db.approvalRequest.findMany({ where: { id: { in: approvalIds } }, select: { id: true, status: true } }) : [];
    const approvalStatus = new Map(approvals.map((a) => [a.id, a.status as ApprovalStatus]));
    const mobile = new Map<string, MobilePunchState>(details.map((d) => [d.rawPunchId, { insideGeofence: d.insideGeofence && !d.isMockLocation && !d.approvalRequestId, approvalStatus: d.approvalRequestId ? approvalStatus.get(d.approvalRequestId) ?? null : null }]));
    const rawRows = raw.map(rawRow);
    const rawIds = new Set(raw.map((r) => r.id));
    const ovRows: PunchOverrideRow[] = overrides.filter((o) => rawIds.has(o.rawPunchId)).map((o) => ({ tenantId, rawPunchId: o.rawPunchId, ignore: o.ignore, directionOverride: o.directionOverride, regularisationRequestId: o.regularisationRequestId }));
    const idRows = identities.map((x) => ({ id: x.id, tenantId, employeeId: x.employeeId, ebioCode: x.ebioCode, validFrom: ymd(x.validFrom), validTo: x.validTo ? ymd(x.validTo) : null }));

    const writes: { day: ComputedDay; leaveTypeCode: string | null }[] = [];
    const exceptions: Prisma.AttendanceExceptionCreateManyInput[] = [];
    for (const e of batch) {
      const E = e.id;
      const myManual: ManualPunchRow[] = manual.filter((m) => m.employeeId === E).map((m) => ({ id: m.id, tenantId, employeeId: E, punchLocal: wall(m.punchLocal), direction: m.direction === "OUT" ? "OUT" : "IN", regularisationRequestId: m.regularisationRequestId }));
      const punches = assemblePunches({ employeeId: E, identities: idRows, rawPunches: rawRows, devices, mobile, overrides: ovRows, manualPunches: myManual });
      const duties: DutyDay[] = [];
      const marks: MarkDay[] = [];
      for (const r of regs.filter((x) => x.employeeId === E)) {
        for (let d = ymd(r.fromDate); d <= ymd(r.toDate); d = addDays(d, 1)) {
          const portion = (r.halfDay === "FIRST" || r.halfDay === "SECOND" ? r.halfDay : "FULL") as DutyDay["portion"];
          if (r.kind === "ON_DUTY") duties.push({ date: d, kind: "OD", portion, regularisationRequestId: r.id });
          else if (r.kind === "WFH") duties.push({ date: d, kind: "WFH", portion, regularisationRequestId: r.id });
          else if (r.kind === "EXEMPT") marks.push({ date: d, status: "PRESENT", regularisationRequestId: r.id, markedByUserId: r.decidedByUserId ?? undefined });
          else if (r.kind === "MARK_STATUS" && r.requestedStatus) marks.push({ date: d, status: r.requestedStatus as MarkDay["status"], regularisationRequestId: r.id, markedByUserId: r.decidedByUserId ?? undefined });
        }
      }
      const myLeaves: LeaveDay[] = leaves.filter((l) => l.employeeId === E).map((l) => ({ date: l.date, portion: l.portion, typeCode: l.typeCode, paid: l.paid, leaveRequestId: l.leaveRequestId }));
      const st: StoredDay[] = stored.filter((s) => s.employeeId === E).map((s) => ({
        attendanceDate: ymd(s.attendanceDate), isLocked: s.isLocked, status: s.status, statusCode: s.statusCode,
        payableValue: Number(s.payableValue), lopValue: Number(s.lopValue), firstIn: s.firstInLocal ? wall(s.firstInLocal) : null,
        lastOut: s.lastOutLocal ? wall(s.lastOutLocal) : null, punchCount: s.punchCount, workedMinutes: s.workedMinutes,
      }));
      const input: EmployeeInput & { from: string; to: string } = {
        employeeId: E, branchId: e.branchId, departmentId: e.departmentId, stateCode: e.branch?.stateCode ?? null,
        dateOfJoining: e.dateOfJoining ? ymd(e.dateOfJoining) : "2000-01-01", lastWorkingDay: e.dateOfExit ? ymd(e.dateOfExit) : null,
        otEligible: T.settings.otEnabled,
        plans: plans.filter((p) => p.employeeId === E).map((p) => ({ id: p.id, employeeId: E, validFrom: ymd(p.validFrom), validTo: p.validTo ? ymd(p.validTo) : null, shiftId: p.shiftId, rotationId: p.rotationId, rotationStartDate: p.rotationStartDate ? ymd(p.rotationStartDate) : null, weeklyOffPatternId: p.weeklyOffPatternId, autoDetectShift: p.autoDetectShift })),
        roster: roster.filter((r) => r.employeeId === E).map((r) => ({ employeeId: E, date: ymd(r.date), shiftId: r.shiftId, isWeeklyOff: r.isWeeklyOff, source: r.source })),
        punches, leaves: myLeaves, duties, marks, stored: st, from, to,
      };
      const ctx: EngineContext = { ...T.ctx, holidays: T.holidaysByBranch(e.branchId, e.branch?.stateCode ?? null) };
      const res = computeEmployeeRange(input, ctx);
      stats.days += res.days.length;
      stats.skippedLocked += res.skipped.length;
      for (const d of res.days) writes.push({ day: d, leaveTypeCode: myLeaves.find((l) => l.date === d.attendanceDate)?.typeCode ?? null });
      for (const x of res.exceptions) {
        exceptions.push({ tenantId, employeeId: x.employeeId, type: x.type, attendanceDate: x.attendanceDate ? dbDate(x.attendanceDate) : null, rawPunchId: x.rawPunchId ?? null, details: x.details as Prisma.InputJsonValue });
      }
    }
    stats.changed += await writeDays(db, tenantId, writes);
    // Exceptions are a fresh picture of the range: clear open ones for these people and dates, then insert.
    await db.attendanceException.deleteMany({ where: { tenantId, employeeId: { in: ids }, resolvedAt: null, OR: [{ attendanceDate: { gte: dbDate(from), lte: dbDate(to) } }, { attendanceDate: null }] } });
    if (exceptions.length) stats.exceptions += (await db.attendanceException.createMany({ data: exceptions, skipDuplicates: true })).count;
  }
  return stats;
}

async function writeDays(db: Db, tenantId: string, rows: { day: ComputedDay; leaveTypeCode: string | null }[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const slice = rows.slice(i, i + 200);
    await db.$transaction(slice.map(({ day: d, leaveTypeCode }) => {
      const data = {
        shiftId: d.shiftId, shiftSource: d.shiftSource, dayType: d.dayType, status: d.status, firstHalfStatus: d.firstHalfStatus,
        secondHalfStatus: d.secondHalfStatus, statusCode: d.status === "ON_LEAVE" && leaveTypeCode ? leaveTypeCode : d.statusCode,
        payableValue: new Prisma.Decimal(d.payableValue), lopValue: new Prisma.Decimal(d.lopValue),
        firstInLocal: d.firstIn ? new Date(`${d.firstIn.replace(" ", "T")}Z`) : null, lastOutLocal: d.lastOut ? new Date(`${d.lastOut.replace(" ", "T")}Z`) : null,
        firstInSource: d.firstInSource, lastOutSource: d.lastOutSource, punchCount: d.punchCount, workedMinutes: d.workedMinutes,
        workedMinutesGross: d.workedMinutesGross, workedMinutesEffective: d.workedMinutesEffective, breakMinutes: d.breakMinutes,
        lateInMinutes: d.lateInMinutes, earlyOutMinutes: d.earlyOutMinutes, otMinutes: d.otMinutes, otKind: d.otKind,
        compOffDays: new Prisma.Decimal(d.compOffDays), isLate: d.isLate, isVeryLate: d.isVeryLate, isEarlyOut: d.isEarlyOut,
        isMissedPunch: d.isMissedPunch, isRegularised: d.isRegularised, isInProgress: d.isInProgress, leaveRequestId: d.leaveRequestId,
        leaveTypeCode, holidayId: d.holidayId, markedByUserId: d.markedByUserId, remarks: d.remarks, policyId: d.policyId, computedAt: new Date(),
      };
      return db.attendanceDay.upsert({
        where: { tenantId_employeeId_attendanceDate: { tenantId, employeeId: d.employeeId, attendanceDate: dbDate(d.attendanceDate) } },
        create: { tenantId, employeeId: d.employeeId, attendanceDate: dbDate(d.attendanceDate), ...data },
        update: data,
      });
    }));
    n += slice.length;
  }
  return n;
}

/** Run due recompute jobs (notBefore passed). Returns how many employee-days were processed. */
export async function processRecomputeQueue(opts: { tenantId?: string; limit?: number; force?: boolean } = {}, db: Db = prisma) {
  const jobs = await db.attendanceRecomputeJob.findMany({
    where: { ...(opts.tenantId ? { tenantId: opts.tenantId } : {}), ...(opts.force ? {} : { notBefore: { lte: new Date() } }) },
    orderBy: { notBefore: "asc" },
    take: opts.limit ?? 2000,
  });
  if (!jobs.length) return { jobs: 0, days: 0 };
  const groups = new Map<string, typeof jobs>();
  for (const j of jobs) {
    const k = `${j.tenantId}|${j.employeeId}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(j);
  }
  let days = 0;
  // Group employees of a tenant that share the same date span, so one load serves many.
  const byTenantSpan = new Map<string, { tenantId: string; from: string; to: string; employeeIds: string[] }>();
  for (const list of groups.values()) {
    const dates = list.map((j) => ymd(j.attendanceDate)).sort();
    const key = `${list[0].tenantId}|${dates[0]}|${dates[dates.length - 1]}`;
    const g = byTenantSpan.get(key) ?? byTenantSpan.set(key, { tenantId: list[0].tenantId, from: dates[0], to: dates[dates.length - 1], employeeIds: [] }).get(key)!;
    g.employeeIds.push(list[0].employeeId);
  }
  for (const g of byTenantSpan.values()) {
    const s = await recomputeRange(g.tenantId, { from: g.from, to: g.to, employeeIds: g.employeeIds, realTime: true }, db);
    days += s.days;
  }
  // Delete only jobs nobody refreshed meanwhile (a newer change keeps its job for the next run).
  for (const j of jobs) await db.attendanceRecomputeJob.deleteMany({ where: { id: j.id, notBefore: j.notBefore } });
  return { jobs: jobs.length, days };
}

/** Nightly close: the last `days` days for every active employee, without the in-progress shortcut. */
export async function nightlyRecompute(tenantId: string, days = 7, db: Db = prisma) {
  const today = istToday();
  return recomputeRange(tenantId, { from: addDays(today, -days), to: addDays(today, -1), realTime: false }, db);
}
