// Per-employee attendance settings shown on the profile and the HR edit page:
// how they punch (override of the branch setting), their own punch locations
// (EmployeePunchLocation, effective-dated), their current shift (read-only,
// managed on /shifts), Machine ID history, and ESI coverage decisions per
// contribution period. Every change is HR-only (employee.manage) and audited.
import "server-only";
import type { AttendanceSource } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, audit, type AppContext } from "@/lib/auth/session";
import { can, profileAccess } from "@/lib/rbac";
import { dateOnly, istDate } from "@/lib/attendance/geo";
import { geofenceOptions, type GeofenceOption } from "@/lib/attendance/geofences";
import { effectiveSource } from "@/lib/attendance/labels";
import { enqueueRecompute } from "@/lib/attendance/recompute";
import { EmployeeServiceError } from "./employees";
import { attendanceSettingsSchema, esiDecisionSchema, issuesToFieldErrors } from "./employee-schemas";

const DAY = 24 * 3600 * 1000;
const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

function needManage(ctx: AppContext) {
  if (!can(ctx.roles, "employee.manage")) throw new AuthError("You don't have access to do this. Ask HR Admin if you need it.", 403);
}

async function loadEmp(ctx: AppContext, id: string) {
  const e = await prisma.employee.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true, status: true, attendanceSource: true, branchId: true, dateOfJoining: true, branch: { select: { name: true, attendanceSource: true } } },
  });
  if (!e) throw new EmployeeServiceError("We couldn't find this employee.", undefined, 404);
  return e;
}

/** First day of the ESI contribution period containing `day` (1 Apr or 1 Oct). */
export function esiPeriodStart(day: string): string {
  const [y, m] = day.split("-").map(Number);
  if (m >= 4 && m < 10) return `${y}-04-01`;
  return m >= 10 ? `${y}-10-01` : `${y - 1}-10-01`;
}

export type AttendanceInfo = {
  override: AttendanceSource | null;
  branchName: string | null;
  branchSource: AttendanceSource;
  effective: AttendanceSource;
  assigned: { id: string; geofenceId: string; name: string; group: string; validFrom: string; isActive: boolean }[];
  /** Only for HR (employee.manage). */
  options: GeofenceOption[] | null;
  shift: { label: string; detail: string | null; from: string } | null;
  machineIds: { code: string; validFrom: string; validTo: string | null }[];
};

/** Attendance facts for the profile (deep access) and the edit page. Null for directory-only viewers. */
export async function getEmployeeAttendanceInfo(ctx: AppContext, employeeId: string): Promise<AttendanceInfo | null> {
  if (profileAccess(ctx.actor, employeeId) === "directory") return null;
  const e = await loadEmp(ctx, employeeId);
  const today = istDate();
  const t = dateOnly(today);
  const [locations, plan, identities, options] = await Promise.all([
    prisma.employeePunchLocation.findMany({
      where: { tenantId: ctx.tenant.id, employeeId, OR: [{ validTo: null }, { validTo: { gte: t } }] },
      orderBy: { validFrom: "asc" },
      select: {
        id: true,
        geofenceId: true,
        validFrom: true,
        geofence: { select: { name: true, isActive: true, branch: { select: { name: true } }, project: { select: { name: true } } } },
      },
    }),
    prisma.employeeShiftPlan.findFirst({
      where: { tenantId: ctx.tenant.id, employeeId, validFrom: { lte: t }, OR: [{ validTo: null }, { validTo: { gte: t } }] },
      orderBy: { validFrom: "desc" },
      select: {
        validFrom: true,
        autoDetectShift: true,
        shift: { select: { name: true, startTime: true, endTime: true } },
        rotation: { select: { name: true, cycleDays: true } },
        weeklyOffPattern: { select: { name: true } },
      },
    }),
    prisma.employeeBiometricIdentity.findMany({
      where: { tenantId: ctx.tenant.id, employeeId },
      orderBy: { validFrom: "desc" },
      take: 10,
      select: { ebioCode: true, validFrom: true, validTo: true },
    }),
    can(ctx.roles, "employee.manage") ? geofenceOptions(ctx.tenant.id) : Promise.resolve(null),
  ]);
  const branchSource = e.branch?.attendanceSource ?? "BIOMETRIC";
  let shift: AttendanceInfo["shift"] = null;
  if (plan) {
    const label = plan.shift ? plan.shift.name : plan.rotation ? `Rotation: ${plan.rotation.name}` : plan.autoDetectShift ? "Picked from punches" : "No fixed shift";
    const bits = [
      plan.shift ? `${plan.shift.startTime} to ${plan.shift.endTime}` : plan.rotation ? `${plan.rotation.cycleDays}-day cycle` : null,
      plan.weeklyOffPattern ? `Weekly off: ${plan.weeklyOffPattern.name}` : null,
    ].filter(Boolean);
    shift = { label, detail: bits.length ? bits.join(" · ") : null, from: ymd(plan.validFrom)! };
  }
  return {
    override: e.attendanceSource,
    branchName: e.branch?.name ?? null,
    branchSource,
    effective: effectiveSource(e.attendanceSource, branchSource),
    assigned: locations.map((l) => ({
      id: l.id,
      geofenceId: l.geofenceId,
      name: l.geofence.name,
      group: l.geofence.branch?.name ?? l.geofence.project?.name ?? "",
      validFrom: ymd(l.validFrom)!,
      isActive: l.geofence.isActive,
    })),
    options,
    shift,
    machineIds: identities.map((i) => ({ code: i.ebioCode, validFrom: ymd(i.validFrom)!, validTo: ymd(i.validTo) })),
  };
}

/**
 * Saves how this person punches and their own punch locations. Added
 * locations start today; removed ones end yesterday (or are deleted if they
 * started today), so past punches keep the fence they were checked against.
 */
export async function updateAttendanceSettings(ctx: AppContext, employeeId: string, input: unknown) {
  needManage(ctx);
  const r = attendanceSettingsSchema.safeParse(input);
  if (!r.success) throw new EmployeeServiceError("Some details need fixing. Check the highlighted fields.", issuesToFieldErrors(r.error.issues));
  const v = r.data;
  const e = await loadEmp(ctx, employeeId);
  if (e.status === "EXITED") throw new EmployeeServiceError("This person has exited. Their record is read-only.");
  const today = istDate();
  const t = dateOnly(today);
  const wanted = [...new Set(v.punchLocationIds)];
  const current = await prisma.employeePunchLocation.findMany({
    where: { tenantId: ctx.tenant.id, employeeId, OR: [{ validTo: null }, { validTo: { gte: t } }] },
    select: { id: true, geofenceId: true, validFrom: true, geofence: { select: { name: true } } },
  });
  const currentIds = new Set(current.map((c) => c.geofenceId));
  const toAdd = wanted.filter((id) => !currentIds.has(id));
  const toRemove = current.filter((c) => !wanted.includes(c.geofenceId));
  const fences = toAdd.length
    ? await prisma.geofence.findMany({ where: { tenantId: ctx.tenant.id, id: { in: toAdd }, isActive: true }, select: { id: true, name: true } })
    : [];
  if (fences.length !== toAdd.length) throw new EmployeeServiceError("One of the punch locations was turned off or removed. Reload and try again.", { punchLocationIds: "Pick active punch locations" });

  const source = (v.attendanceSource || null) as AttendanceSource | null;
  const sourceChanged = source !== e.attendanceSource;
  if (!sourceChanged && !toAdd.length && !toRemove.length) return;

  await prisma.$transaction(async (tx) => {
    if (sourceChanged) await tx.employee.update({ where: { id: e.id }, data: { attendanceSource: source } });
    for (const row of toRemove) {
      if (row.validFrom >= t) await tx.employeePunchLocation.delete({ where: { id: row.id } });
      else await tx.employeePunchLocation.update({ where: { id: row.id }, data: { validTo: new Date(t.getTime() - DAY) } });
    }
    if (toAdd.length) {
      await tx.employeePunchLocation.createMany({
        data: toAdd.map((geofenceId) => ({ tenantId: ctx.tenant.id, employeeId, geofenceId, validFrom: t, createdById: ctx.user.id })),
        skipDuplicates: true,
      });
    }
    // Today's attendance may now be judged differently.
    await enqueueRecompute(ctx.tenant.id, employeeId, [today], "ATTENDANCE_SETTINGS_CHANGED", tx);
  });
  await audit(ctx, "employee.update.attendance", "Employee", e.id, {
    before: { attendanceSource: e.attendanceSource ?? "FOLLOW_BRANCH", punchLocations: current.map((c) => c.geofence.name) },
    after: {
      attendanceSource: source ?? "FOLLOW_BRANCH",
      added: fences.map((f) => f.name),
      removed: toRemove.map((c) => c.geofence.name),
      effectiveFrom: today,
    },
  });
}

// ─── ESI coverage ──────────────────────────────────────────────────────────

export type EsiCoverageRow = { id: string; periodStart: string; covered: boolean; wages: number | null; reason: string | null; decidedBy: string | null; createdAt: Date };

/** ESI decisions per contribution period, newest first. Visible with statutory access (the caller decides). */
export async function listEsiCoverage(ctx: AppContext, employeeId: string): Promise<{ rows: EsiCoverageRow[]; currentPeriod: string; nextPeriod: string }> {
  const rows = await prisma.esiCoverage.findMany({
    where: { tenantId: ctx.tenant.id, employeeId },
    orderBy: { periodStart: "desc" },
    take: 20,
  });
  const userIds = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => !!x))];
  const users = userIds.length
    ? await prisma.user.findMany({ where: { tenantId: ctx.tenant.id, id: { in: userIds } }, select: { id: true, name: true, email: true } })
    : [];
  const who = new Map(users.map((u) => [u.id, u.name]));
  const currentPeriod = esiPeriodStart(istDate());
  const [y, m] = currentPeriod.split("-").map(Number);
  const nextPeriod = m === 4 ? `${y}-10-01` : `${y + 1}-04-01`;
  return {
    rows: rows.map((r) => ({
      id: r.id,
      periodStart: ymd(r.periodStart)!,
      covered: r.covered,
      wages: r.periodStartWagesPaise == null ? null : Number(r.periodStartWagesPaise) / 100,
      reason: r.reason,
      decidedBy: r.decidedById ? (who.get(r.decidedById) ?? null) : null,
      createdAt: r.createdAt,
    })),
    currentPeriod,
    nextPeriod,
  };
}

/** Records (or replaces) the ESI decision for one contribution period. */
export async function recordEsiDecision(ctx: AppContext, employeeId: string, input: unknown) {
  needManage(ctx);
  const r = esiDecisionSchema.safeParse(input);
  if (!r.success) throw new EmployeeServiceError("Some details need fixing. Check the highlighted fields.", issuesToFieldErrors(r.error.issues));
  const v = r.data;
  const e = await loadEmp(ctx, employeeId);
  if (e.status === "EXITED") throw new EmployeeServiceError("This person has exited. Their record is read-only.");
  const periodStart = dateOnly(v.periodStart);
  const wagesPaise = v.periodStartWages ? BigInt(Math.round(Number(v.periodStartWages) * 100)) : null;
  const reason = v.reason ? v.reason.trim() || null : null;
  const before = await prisma.esiCoverage.findUnique({ where: { tenantId_employeeId_periodStart: { tenantId: ctx.tenant.id, employeeId, periodStart } } });
  await prisma.esiCoverage.upsert({
    where: { tenantId_employeeId_periodStart: { tenantId: ctx.tenant.id, employeeId, periodStart } },
    create: { tenantId: ctx.tenant.id, employeeId, periodStart, covered: v.covered, periodStartWagesPaise: wagesPaise, reason, decidedById: ctx.user.id },
    update: { covered: v.covered, periodStartWagesPaise: wagesPaise, reason, decidedById: ctx.user.id },
  });
  // BigInt can't go into JSON: audit rupees as strings.
  const view = (c: { covered: boolean; periodStartWagesPaise: bigint | null; reason: string | null } | null) =>
    c ? { covered: c.covered, wages: c.periodStartWagesPaise == null ? null : (Number(c.periodStartWagesPaise) / 100).toFixed(2), reason: c.reason } : null;
  await audit(ctx, "employee.esi.decision", "Employee", e.id, {
    before: before ? { periodStart: v.periodStart, ...view(before) } : undefined,
    after: { periodStart: v.periodStart, ...view({ covered: v.covered, periodStartWagesPaise: wagesPaise, reason }) },
  });
}
