// Monthly close for payroll (spec §5 "Lock attendance for payroll", ui-guide §7.3): checklist, lock, reopen,
// the per-employee summary payroll reads (payable / LOP days, late deductions, OT) and CSV exports.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ok, fail, NO_ACCESS, ACTIVE_STATUSES, type Result } from "@/lib/services/org-common";
import { addDays, lockConversion, summarisePeriod, type PeriodDay, type Status } from "@/lib/attendance/engine-pkg/index.js";
import { getAttendanceSettings } from "./settings";
import { istToday, recomputeRange, processRecomputeQueue } from "./compute";
import { isMonth, monthEnd, monthStart } from "./views";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

export type ChecklistItem = { key: string; label: string; count: number; blocking: boolean; hint: string; href: string | null };
export type PeriodState = {
  month: string; from: string; to: string; status: "OPEN" | "LOCKED" | "REOPENED"; lockedAt: Date | null; lockedBy: string | null;
  reopenedAt: Date | null; reopenReason: string | null; employees: number; checklist: ChecklistItem[]; canLock: boolean; monthOver: boolean;
};

export async function getPeriodState(ctx: AppContext, month?: string): Promise<Result<PeriodState>> {
  if (!can(ctx.roles, "attendance.all")) return fail(403, NO_ACCESS);
  const tenantId = ctx.tenant.id;
  const today = istToday();
  const m = isMonth(month) ? month : addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const from = monthStart(m), to = monthEnd(m);
  await processRecomputeQueue({ tenantId, limit: 500 });
  const lock = await prisma.attendancePeriodLock.findUnique({ where: { tenantId_periodStart: { tenantId, periodStart: dbDate(from) } } });
  const empWhere: Prisma.EmployeeWhereInput = { tenantId, OR: [{ status: { in: ACTIVE_STATUSES } }, { dateOfExit: { gte: dbDate(from) } }], AND: [{ OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: dbDate(to) } }] }] };
  const [employees, mp, pendingRegs, unmapped, offline, noShift, computed] = await Promise.all([
    prisma.employee.count({ where: empWhere }),
    prisma.attendanceDay.count({ where: { tenantId, attendanceDate: { gte: dbDate(from), lte: dbDate(to) }, isMissedPunch: true, status: { in: ["MISSED_PUNCH", "HALF_DAY"] } } }),
    prisma.attendanceRegularisation.count({ where: { tenantId, status: "PENDING", fromDate: { lte: dbDate(to) }, toDate: { gte: dbDate(from) } } }),
    // Contract workers punch on the same machines; their codes fill the contract muster instead.
    prisma.contractWorker.findMany({ where: { tenantId, machineCode: { not: null } }, select: { machineCode: true } }).then((cw) =>
      prisma.rawPunch.count({ where: { tenantId, employeeId: null, source: { not: "MOBILE" }, flags: { has: "UNMAPPED_EMPLOYEE" }, punchLocal: { gte: dbDate(from), lt: dbDate(addDays(to, 1)) }, ...(cw.length ? { NOT: { ebioCode: { in: cw.map((c) => c.machineCode!) } } } : {}) } }),
    ),
    prisma.biometricDevice.count({ where: { tenantId, status: "OFFLINE", isAttendanceDevice: true } }),
    prisma.attendanceDay.groupBy({ by: ["employeeId"], where: { tenantId, attendanceDate: { gte: dbDate(from), lte: dbDate(to) }, shiftSource: "NONE", status: { notIn: ["WEEKLY_OFF", "HOLIDAY", "NOT_JOINED", "SEPARATED", "ON_LEAVE"] } } }),
    prisma.attendanceDay.count({ where: { tenantId, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } } }),
  ]);
  const pendingPunches = await prisma.approvalRequest.count({ where: { tenantId, module: "attendance", requestType: "MOBILE_PUNCH_OUTSIDE", status: "PENDING", createdAt: { gte: dbDate(addDays(from, -1)), lt: dbDate(addDays(to, 2)) } } });
  const days = Math.round((dbDate(to).getTime() - dbDate(from).getTime()) / 86_400_000) + 1;
  const settings = await getAttendanceSettings(tenantId);
  const mpWord = settings.unresolvedMpAtLock === "A" ? "absent" : settings.unresolvedMpAtLock === "HD" ? "half day" : "present";
  const canDevices = can(ctx.roles, "devices.manage");
  const checklist: ChecklistItem[] = [
    { key: "mp", label: "Missed punches not fixed", count: mp, blocking: false, hint: `If you lock now, these count as ${mpWord}.`, href: `/team/attendance?view=muster&month=${m}&filter=mp` },
    { key: "regs", label: "Regularisation requests waiting", count: pendingRegs, blocking: true, hint: "Approve or reject them first, so the days are final.", href: "/approvals" },
    { key: "punches", label: "Phone punches waiting for approval", count: pendingPunches, blocking: true, hint: "Approve or reject them first.", href: "/approvals" },
    { key: "unmapped", label: "Machine punches not linked to anyone", count: unmapped, blocking: false, hint: "Link the machine id to the right person, or these punches are left out.", href: canDevices ? "/devices?tab=unmapped" : null },
    { key: "offline", label: "Machines offline now", count: offline, blocking: false, hint: "Punches may still be waiting on these machines.", href: canDevices ? "/devices" : null },
    { key: "noshift", label: "People with no shift on working days", count: noShift.length, blocking: false, hint: "Assign a shift so late marks and hours are right.", href: "/shifts?tab=assign" },
    { key: "computed", label: "Days not calculated yet", count: Math.max(0, employees * days - computed), blocking: false, hint: "Recalculate the month before locking.", href: null },
  ];
  const monthOver = to < today;
  const lockedBy = lock?.lockedById ? (await prisma.user.findUnique({ where: { id: lock.lockedById }, select: { name: true } }))?.name ?? null : null;
  return ok({
    month: m, from, to, status: lock ? lock.status : "OPEN", lockedAt: lock?.lockedAt ?? null, lockedBy, reopenedAt: lock?.reopenedAt ?? null,
    reopenReason: lock?.reopenReason ?? null, employees, checklist, monthOver,
    canLock: can(ctx.roles, "attendance.manage") && monthOver && lock?.status !== "LOCKED" && !checklist.some((c) => c.blocking && c.count > 0),
  });
}

/** Recalculate a whole month for everyone (HR's button). */
export async function recalculateMonth(ctx: AppContext, month: string): Promise<Result<{ days: number }>> {
  if (!can(ctx.roles, "attendance.manage")) return fail(403, NO_ACCESS);
  if (!isMonth(month)) return fail(400, "Pick a month.");
  const to = monthEnd(month) < istToday() ? monthEnd(month) : istToday();
  const s = await recomputeRange(ctx.tenant.id, { from: monthStart(month), to, realTime: to === istToday() });
  await audit(ctx, "attendance.period.recalculate", "AttendancePeriod", month, { after: s });
  return ok({ days: s.days }, `Recalculated ${s.days.toLocaleString("en-IN")} days.`);
}

export async function lockPeriod(ctx: AppContext, input: { month: string }): Promise<Result<{ id: string; employees: number }>> {
  if (!can(ctx.roles, "attendance.manage")) return fail(403, NO_ACCESS);
  const state = await getPeriodState(ctx, input.month);
  if (!state.ok) return state;
  const st = state.data;
  if (st.status === "LOCKED") return fail(409, "This month is already locked.");
  if (!st.monthOver) return fail(409, "You can lock a month once it has ended.");
  const block = st.checklist.find((c) => c.blocking && c.count > 0);
  if (block) return fail(409, `${block.label}: ${block.count}. ${block.hint}`);
  const tenantId = ctx.tenant.id;
  const { from, to } = st;
  // Final calculation without the "in progress" shortcut, then convert open missed punches per policy.
  await recomputeRange(tenantId, { from, to, realTime: false });
  const settings = await getAttendanceSettings(tenantId);
  const days = await prisma.attendanceDay.findMany({ where: { tenantId, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } }, orderBy: [{ employeeId: "asc" }, { attendanceDate: "asc" }] });
  const byEmp = new Map<string, typeof days>();
  for (const d of days) (byEmp.get(d.employeeId) ?? byEmp.set(d.employeeId, []).get(d.employeeId)!).push(d);
  // Nobody to pay for a month spent entirely before joining or after leaving.
  for (const [id, list] of byEmp) if (list.every((d) => d.status === "NOT_JOINED" || d.status === "SEPARATED")) byEmp.delete(id);
  const summaries: Prisma.AttendancePayrollSummaryCreateManyInput[] = [];
  const conversions: { id: string; status: Status; statusCode: string; payable: number; lop: number; h1: Status; h2: Status; remarks: string[] }[] = [];
  const now = new Date();
  const lock = await prisma.attendancePeriodLock.upsert({
    where: { tenantId_periodStart: { tenantId, periodStart: dbDate(from) } },
    create: { tenantId, periodStart: dbDate(from), periodEnd: dbDate(to), status: "LOCKED", lockedAt: now, lockedById: ctx.user.id, employees: byEmp.size },
    update: { status: "LOCKED", lockedAt: now, lockedById: ctx.user.id, employees: byEmp.size, periodEnd: dbDate(to) },
  });
  for (const [employeeId, list] of byEmp) {
    const pd: (PeriodDay & { id: string })[] = list.map((d) => ({
      id: d.id, date: ymd(d.attendanceDate), status: d.status as Status, statusCode: d.statusCode, firstHalfStatus: (d.firstHalfStatus ?? d.status) as Status,
      secondHalfStatus: (d.secondHalfStatus ?? d.status) as Status, payableValue: Number(d.payableValue), lopValue: Number(d.lopValue), isLate: d.isLate,
      isEarlyOut: d.isEarlyOut, isMissedPunch: d.isMissedPunch, otMinutes: d.otMinutes, otKind: (d.otKind as PeriodDay["otKind"]) ?? null,
      compOffDays: Number(d.compOffDays), workedMinutesGross: d.workedMinutesGross, workedMinutesEffective: d.workedMinutesEffective, remarks: d.remarks,
    }));
    const converted = lockConversion(pd, settings.unresolvedMpAtLock);
    converted.forEach((c, i) => {
      if (c !== pd[i]) conversions.push({ id: pd[i].id, status: c.status, statusCode: c.statusCode, payable: c.payableValue, lop: c.lopValue, h1: c.firstHalfStatus, h2: c.secondHalfStatus, remarks: c.remarks });
    });
    const s = summarisePeriod(converted, { late: { everyN: settings.lateEveryN } });
    summaries.push({
      tenantId, lockId: lock.id, employeeId, periodStart: dbDate(from), periodEnd: dbDate(to), daysInPeriod: s.daysInPeriod,
      payableDays: new Prisma.Decimal(s.payableDays), lopDays: new Prisma.Decimal(s.lopDays), daysWorked: new Prisma.Decimal(s.daysWorked),
      lateCount: s.lateCount, lateDeductionDays: new Prisma.Decimal(s.lateDeductionDays), otWorkingMinutes: s.otWorkingDayMinutes,
      otOffDayMinutes: s.otOffDayMinutes, compOffDays: new Prisma.Decimal(s.compOffCredited), openMissedPunch: s.openMissedPunch,
      countsByCode: s.countsByCode as Prisma.InputJsonValue, netPayableDays: new Prisma.Decimal(s.netPayableDays), netLopDays: new Prisma.Decimal(s.netLopDays),
    });
  }
  await prisma.$transaction(async (tx) => {
    for (const c of conversions) {
      await tx.attendanceDay.update({ where: { id: c.id }, data: { status: c.status, statusCode: c.statusCode, payableValue: new Prisma.Decimal(c.payable), lopValue: new Prisma.Decimal(c.lop), firstHalfStatus: c.h1, secondHalfStatus: c.h2, remarks: c.remarks } });
    }
    await tx.attendanceDay.updateMany({ where: { tenantId, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } }, data: { isLocked: true } });
    await tx.attendancePayrollSummary.deleteMany({ where: { tenantId, periodStart: dbDate(from) } });
    await tx.attendancePayrollSummary.createMany({ data: summaries });
  }, { timeout: 120_000 });
  await audit(ctx, "attendance.period.lock", "AttendancePeriodLock", lock.id, { after: { month: st.month, employees: byEmp.size, missedPunchConverted: conversions.length } });
  return ok({ id: lock.id, employees: byEmp.size }, `Locked. Payroll can now use attendance for ${byEmp.size} people.`);
}

export async function reopenPeriod(ctx: AppContext, input: { month: string; reason: string }): Promise<Result<{ id: string }>> {
  if (!can(ctx.roles, "attendance.manage")) return fail(403, NO_ACCESS);
  if (!isMonth(input.month)) return fail(400, "Pick a month.");
  const reason = (input.reason ?? "").trim();
  if (reason.length < 5) return fail(400, "Give a reason for reopening (at least a few words).", { reason: ["Give a reason for reopening"] });
  const tenantId = ctx.tenant.id;
  const from = monthStart(input.month), to = monthEnd(input.month);
  const lock = await prisma.attendancePeriodLock.findUnique({ where: { tenantId_periodStart: { tenantId, periodStart: dbDate(from) } } });
  if (!lock || lock.status !== "LOCKED") return fail(409, "This month isn't locked.");
  await prisma.$transaction(async (tx) => {
    await tx.attendancePeriodLock.update({ where: { id: lock.id }, data: { status: "REOPENED", reopenedAt: new Date(), reopenedById: ctx.user.id, reopenReason: reason.slice(0, 500) } });
    await tx.attendanceDay.updateMany({ where: { tenantId, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } }, data: { isLocked: false } });
  });
  // Converted missed punches go back to what the punches say.
  await recomputeRange(tenantId, { from, to, realTime: false });
  await audit(ctx, "attendance.period.reopen", "AttendancePeriodLock", lock.id, { before: { status: "LOCKED" }, after: { status: "REOPENED" }, reason });
  return ok({ id: lock.id }, "Reopened. Lock it again when the corrections are done; payroll keeps the last locked numbers until then.");
}

export type SummaryRow = {
  employee: { id: string; fullName: string; code: string; branch: string | null; department: string | null };
  daysInPeriod: number; payableDays: number; lopDays: number; daysWorked: number; lateCount: number; lateDeductionDays: number;
  otWorkingMinutes: number; otOffDayMinutes: number; compOffDays: number; openMissedPunch: number; netPayableDays: number; netLopDays: number;
  counts: Record<string, number>;
};

/** Locked numbers for a month (what payroll uses). Payroll Admins and HR. */
export async function getPayrollSummary(ctx: AppContext, month: string): Promise<Result<{ month: string; locked: boolean; lockedAt: Date | null; rows: SummaryRow[] }>> {
  if (!can(ctx.roles, "attendance.all") && !can(ctx.roles, "payroll.view")) return fail(403, NO_ACCESS);
  if (!isMonth(month)) return fail(400, "Pick a month.");
  const tenantId = ctx.tenant.id;
  const lock = await prisma.attendancePeriodLock.findUnique({ where: { tenantId_periodStart: { tenantId, periodStart: dbDate(monthStart(month)) } } });
  const rows = await attendanceSummaryFor(tenantId, month);
  return ok({ month, locked: lock?.status === "LOCKED", lockedAt: lock?.lockedAt ?? null, rows });
}

/**
 * Feed for the payroll module: the per-employee numbers stored when the month was locked (empty when the month
 * was never locked). LOP days already include the late-mark deduction (netLopDays).
 */
export async function attendanceSummaryFor(tenantId: string, month: string, employeeIds?: string[]): Promise<SummaryRow[]> {
  const rows = await prisma.attendancePayrollSummary.findMany({
    where: { tenantId, periodStart: dbDate(monthStart(month)), ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
  });
  const emps = await prisma.employee.findMany({ where: { tenantId, id: { in: rows.map((r) => r.employeeId) } }, select: { id: true, fullName: true, code: true, branch: { select: { name: true } }, department: { select: { name: true } } } });
  const by = new Map(emps.map((e) => [e.id, e]));
  return rows
    .map((r) => {
      const e = by.get(r.employeeId);
      return {
        employee: { id: r.employeeId, fullName: e?.fullName ?? "Unknown", code: e?.code ?? "", branch: e?.branch?.name ?? null, department: e?.department?.name ?? null },
        daysInPeriod: r.daysInPeriod, payableDays: Number(r.payableDays), lopDays: Number(r.lopDays), daysWorked: Number(r.daysWorked), lateCount: r.lateCount,
        lateDeductionDays: Number(r.lateDeductionDays), otWorkingMinutes: r.otWorkingMinutes, otOffDayMinutes: r.otOffDayMinutes, compOffDays: Number(r.compOffDays),
        openMissedPunch: r.openMissedPunch, netPayableDays: Number(r.netPayableDays), netLopDays: Number(r.netLopDays), counts: (r.countsByCode ?? {}) as Record<string, number>,
      };
    })
    .sort((a, b) => a.employee.code.localeCompare(b.employee.code));
}

export async function listPeriods(ctx: AppContext): Promise<Result<{ month: string; status: string; lockedAt: Date | null; employees: number }[]>> {
  if (!can(ctx.roles, "attendance.all")) return fail(403, NO_ACCESS);
  const rows = await prisma.attendancePeriodLock.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: { periodStart: "desc" }, take: 24 });
  return ok(rows.map((r) => ({ month: ymd(r.periodStart).slice(0, 7), status: r.status, lockedAt: r.lockedAt, employees: r.employees })));
}

// ─── CSV exports ───────────────────────────────────────────────────────────

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // spreadsheet formula injection
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (rows: unknown[][]) => "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
const hm = (min: number) => (min ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}` : "");
const t12 = (d: Date | null) => {
  if (!d) return "";
  const h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
};

export type ExportKind = "muster" | "summary" | "daily" | "late" | "punches";

/** CSV text for one export, scoped like the screens (team for managers, everyone for HR). */
export async function exportCsv(ctx: AppContext, input: { kind: ExportKind; month: string; branchId?: string; departmentId?: string }): Promise<Result<{ filename: string; csv: string }>> {
  const all = can(ctx.roles, "attendance.all");
  if (!all && !can(ctx.roles, "attendance.team")) return fail(403, NO_ACCESS);
  if (!isMonth(input.month)) return fail(400, "Pick a month.");
  const tenantId = ctx.tenant.id;
  const from = monthStart(input.month), to = monthEnd(input.month);
  const empWhere: Prisma.EmployeeWhereInput = {
    tenantId, OR: [{ status: { in: ACTIVE_STATUSES } }, { dateOfExit: { gte: dbDate(from) } }],
    ...(!all ? { id: { in: [...ctx.actor.teamIds] } } : {}),
    ...(input.branchId ? { branchId: input.branchId } : {}),
    ...(input.departmentId ? { departmentId: input.departmentId } : {}),
  };
  const emps = await prisma.employee.findMany({ where: empWhere, select: { id: true, fullName: true, code: true, branch: { select: { name: true } }, department: { select: { name: true } } }, orderBy: { code: "asc" } });
  const ids = emps.map((e) => e.id);
  const empBy = new Map(emps.map((e) => [e.id, e]));
  const dates: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  const base = `attendance-${input.kind}-${input.month}`;

  if (input.kind === "summary") {
    if (!all && !can(ctx.roles, "payroll.view")) return fail(403, NO_ACCESS);
    const rows = await attendanceSummaryFor(tenantId, input.month, ids);
    if (!rows.length) return fail(409, "This month isn't locked yet, so there is no payroll summary. Lock it first, or export the muster.");
    return ok({
      filename: `${base}.csv`,
      csv: toCsv([
        ["Employee code", "Name", "Branch", "Department", "Days in month", "Payable days", "LOP days", "Late marks", "Late deduction (days)", "Net payable days", "Net LOP days", "Days worked", "OT on working days (h:mm)", "OT on off days (h:mm)", "Comp off days"],
        ...rows.map((r) => [r.employee.code, r.employee.fullName, r.employee.branch, r.employee.department, r.daysInPeriod, r.payableDays, r.lopDays, r.lateCount, r.lateDeductionDays, r.netPayableDays, r.netLopDays, r.daysWorked, hm(r.otWorkingMinutes), hm(r.otOffDayMinutes), r.compOffDays]),
      ]),
    });
  }
  const days = await prisma.attendanceDay.findMany({ where: { tenantId, employeeId: { in: ids }, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } }, orderBy: [{ attendanceDate: "asc" }] });
  if (input.kind === "muster") {
    const by = new Map(days.map((d) => [`${d.employeeId}|${ymd(d.attendanceDate)}`, d]));
    const head = ["Employee code", "Name", "Branch", "Department", ...dates.map((d) => d.slice(8, 10)), "P", "A", "HD", "L", "WO", "H", "Payable"];
    const rows = emps.map((e) => {
      const cells = dates.map((d) => by.get(`${e.id}|${d}`)?.statusCode ?? "");
      const ds = dates.map((d) => by.get(`${e.id}|${d}`)).filter(Boolean);
      const count = (codes: string[]) => ds.filter((d) => codes.includes(d!.status)).length;
      return [e.code, e.fullName, e.branch?.name, e.department?.name, ...cells, count(["PRESENT", "WEEKLY_OFF_WORKED", "HOLIDAY_WORKED", "ON_DUTY", "WORK_FROM_HOME"]), count(["ABSENT"]), count(["HALF_DAY", "MISSED_PUNCH"]), count(["ON_LEAVE"]), count(["WEEKLY_OFF"]), count(["HOLIDAY"]), ds.reduce((s, d) => s + Number(d!.payableValue), 0)];
    });
    return ok({ filename: `${base}.csv`, csv: toCsv([head, ...rows]) });
  }
  if (input.kind === "daily" || input.kind === "late") {
    const list = input.kind === "late" ? days.filter((d) => d.isLate || d.isEarlyOut) : days;
    return ok({
      filename: `${base}.csv`,
      csv: toCsv([
        ["Date", "Employee code", "Name", "Branch", "Status", "In", "Out", "Hours worked", "Late by (min)", "Left early by (min)", "OT (h:mm)", "Regularised"],
        ...list.map((d) => { const e = empBy.get(d.employeeId)!; return [ymd(d.attendanceDate), e.code, e.fullName, e.branch?.name, d.statusCode, t12(d.firstInLocal), t12(d.lastOutLocal), hm(d.workedMinutes), d.lateInMinutes || "", d.earlyOutMinutes || "", hm(d.otMinutes), d.isRegularised ? "Yes" : ""]; }),
      ]),
    });
  }
  // punches
  if (!all) return fail(403, NO_ACCESS);
  const raw = await prisma.rawPunch.findMany({ where: { tenantId, isIllegal: false, punchLocal: { gte: dbDate(from), lt: dbDate(addDays(to, 1)) } }, orderBy: { punchLocal: "asc" }, take: 200_000 });
  const ident = await prisma.employeeBiometricIdentity.findMany({ where: { tenantId }, select: { employeeId: true, ebioCode: true } });
  const codeOwner = new Map(ident.map((i) => [i.ebioCode, i.employeeId]));
  return ok({
    filename: `${base}.csv`,
    csv: toCsv([
      ["Date", "Time", "Machine id", "Employee code", "Name", "Source", "Machine or place", "Direction", "Notes"],
      ...raw.map((r) => {
        const eid = r.employeeId ?? (r.ebioCode ? codeOwner.get(r.ebioCode) : undefined);
        const e = eid ? empBy.get(eid) : undefined;
        return [ymd(r.punchLocal), t12(r.punchLocal), r.ebioCode ?? "", e?.code ?? "", e?.fullName ?? (eid ? "" : "Not linked"), r.source === "MOBILE" ? "Phone" : "Machine", r.deviceName ?? r.deviceSerial ?? "", r.direction ?? "", r.flags.join(" ")];
      }),
    ]),
  });
}
