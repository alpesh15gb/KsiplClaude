// People helpers for the tasks module: who is in my scope, light person rows,
// shifts (for due chips), today's attendance badges. Server-only.
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { istDateKey, istStartOfDay, addDaysKey, type WeekOffRule } from "./core";

export const ACTIVE = ["ACTIVE", "ON_NOTICE", "INVITED"] as const;

export type PersonLite = {
  id: string;
  code: string;
  name: string;
  photoUrl: string | null;
  designation: string | null;
  department: string | null;
  departmentId: string | null;
  managerId: string | null;
  branchId: string | null;
  branch: string | null;
};

const liteSelect = {
  id: true,
  code: true,
  fullName: true,
  preferredName: true,
  photoUrl: true,
  reportingManagerId: true,
  departmentId: true,
  branchId: true,
  designation: { select: { name: true } },
  department: { select: { name: true } },
  branch: { select: { name: true } },
} as const;

type LiteRow = {
  id: string;
  code: string;
  fullName: string;
  preferredName: string | null;
  photoUrl: string | null;
  reportingManagerId: string | null;
  departmentId: string | null;
  branchId: string | null;
  designation: { name: string } | null;
  department: { name: string } | null;
  branch: { name: string } | null;
};

function toLite(e: LiteRow): PersonLite {
  return {
    id: e.id,
    code: e.code,
    name: e.preferredName?.trim() || e.fullName,
    photoUrl: e.photoUrl,
    designation: e.designation?.name ?? null,
    department: e.department?.name ?? null,
    departmentId: e.departmentId,
    managerId: e.reportingManagerId,
    branchId: e.branchId,
    branch: e.branch?.name ?? null,
  };
}

export async function peopleByIds(tenantId: string, ids: Iterable<string | null | undefined>): Promise<Map<string, PersonLite>> {
  const list = [...new Set([...ids].filter((x): x is string => !!x))];
  if (!list.length) return new Map();
  const rows = await prisma.employee.findMany({ where: { tenantId, id: { in: list } }, select: liteSelect });
  return new Map(rows.map((r) => [r.id, toLite(r)]));
}

export async function activePeople(tenantId: string, where: { ids?: string[]; departmentIds?: string[] } = {}): Promise<PersonLite[]> {
  const rows = await prisma.employee.findMany({
    where: {
      tenantId,
      status: { in: [...ACTIVE] },
      ...(where.ids ? { id: { in: where.ids } } : {}),
      ...(where.departmentIds ? { departmentId: { in: where.departmentIds } } : {}),
    },
    select: liteSelect,
    orderBy: { fullName: "asc" },
  });
  return rows.map(toLite);
}

/** True for MD and anyone with company-wide task reports (HR Admin, Auditor read-only). */
export function seesAllTasks(ctx: AppContext): boolean {
  return can(ctx.roles, "tasks.viewAll") || ctx.roles.includes("HR_ADMIN") || ctx.roles.includes("AUDITOR");
}

/** MD can assign to anyone (spec §7.2). */
export function assignsCompanyWide(ctx: AppContext): boolean {
  return ctx.roles.includes("MD");
}

/**
 * The people whose tasks the actor manages. "direct" = direct reports
 * (default view), "all" = everyone below (when the company allows it).
 */
export function teamScopeIds(ctx: AppContext, mode: "direct" | "all" = "direct"): Set<string> {
  if (mode === "all") return new Set(ctx.actor.teamIds);
  return new Set(ctx.actor.directIds ?? ctx.actor.teamIds);
}

/** Has people under them beyond direct reports (shows the "Whole team" switch). */
export function hasDeeperTeam(ctx: AppContext): boolean {
  const direct = ctx.actor.directIds ?? new Set<string>();
  return ctx.actor.teamIds.size > direct.size;
}

/** Ids the actor may assign to (excluding themselves: that's a personal task). */
export async function assignableIds(ctx: AppContext): Promise<Set<string>> {
  if (assignsCompanyWide(ctx)) {
    const rows = await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, status: { in: [...ACTIVE] } }, select: { id: true } });
    return new Set(rows.map((r) => r.id).filter((id) => id !== ctx.employee?.id));
  }
  const ids = new Set(ctx.actor.teamIds);
  ids.delete(ctx.employee?.id ?? "");
  return ids;
}

export function canAssign(ctx: AppContext): boolean {
  return assignsCompanyWide(ctx) || ctx.actor.teamIds.size > 0;
}

// ─── Shifts and week-offs (due chips, carry forward, recurring) ──────────

export type ShiftInfo = { shiftEnd: string | null; shiftStart: string | null; weekOff: WeekOffRule };

export async function shiftInfo(tenantId: string, employeeIds: string[], onDate: Date = new Date()): Promise<Map<string, ShiftInfo>> {
  const [plans, tenant] = await Promise.all([
    prisma.employeeShiftPlan.findMany({
      where: { tenantId, employeeId: { in: employeeIds }, validFrom: { lte: onDate }, OR: [{ validTo: null }, { validTo: { gte: onDate } }] },
      orderBy: { validFrom: "desc" },
      select: { employeeId: true, shift: { select: { startTime: true, endTime: true } }, weeklyOffPattern: { select: { rule: true } } },
    }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { workingWeek: true } }),
  ]);
  const fallback = (tenant?.workingWeek as WeekOffRule | null) ?? { weekOff: [0] };
  const out = new Map<string, ShiftInfo>();
  for (const p of plans) {
    if (out.has(p.employeeId)) continue;
    out.set(p.employeeId, {
      shiftEnd: p.shift?.endTime ?? null,
      shiftStart: p.shift?.startTime ?? null,
      weekOff: (p.weeklyOffPattern?.rule as WeekOffRule | null) ?? fallback,
    });
  }
  for (const id of employeeIds) if (!out.has(id)) out.set(id, { shiftEnd: null, shiftStart: null, weekOff: fallback });
  return out;
}

// ─── Availability (leave / holiday) ──────────────────────────────────────
// The leave module owns leave and holiday tables. Until they exist this
// returns nothing, so warnings simply don't show; the hook is one function.

export type Availability = { leaveDays: Set<string>; pendingLeaveDays: Set<string>; holidays: Set<string> };

export async function availability(_tenantId: string, employeeIds: string[], _fromKey: string, _toKey: string): Promise<Map<string, Availability>> {
  const out = new Map<string, Availability>();
  for (const id of employeeIds) out.set(id, { leaveDays: new Set(), pendingLeaveDays: new Set(), holidays: new Set() });
  return out;
}

// ─── Attendance (device punches) ─────────────────────────────────────────

export type DayPunch = { first: Date; last: Date; count: number };

/** First/last punch per employee per IST day from raw device and mobile punches. */
export async function punchesByDay(tenantId: string, employeeIds: string[], fromKey: string, toKey: string): Promise<Map<string, Map<string, DayPunch>>> {
  const out = new Map<string, Map<string, DayPunch>>();
  if (!employeeIds.length) return out;
  const rows = await prisma.rawPunch.findMany({
    where: { tenantId, employeeId: { in: employeeIds }, isIllegal: false, punchUtc: { gte: istStartOfDay(fromKey), lt: istStartOfDay(addDaysKey(toKey, 1)) } },
    select: { employeeId: true, punchUtc: true },
    orderBy: { punchUtc: "asc" },
  });
  for (const r of rows) {
    if (!r.employeeId) continue;
    const key = istDateKey(r.punchUtc);
    let m = out.get(r.employeeId);
    if (!m) out.set(r.employeeId, (m = new Map()));
    const cur = m.get(key);
    if (!cur) m.set(key, { first: r.punchUtc, last: r.punchUtc, count: 1 });
    else {
      cur.last = r.punchUtc;
      cur.count++;
    }
  }
  return out;
}

/** Worked minutes from a day's punches (gross: last - first); null when a punch is missing. */
export function workedMinutes(p: DayPunch | undefined): { minutes: number | null; incomplete: boolean } {
  if (!p) return { minutes: null, incomplete: false };
  if (p.count < 2) return { minutes: null, incomplete: true };
  return { minutes: Math.round((p.last.getTime() - p.first.getTime()) / 60_000), incomplete: false };
}

/** "Not punched" set for today among the given people (working-day check by caller). */
export async function punchedToday(tenantId: string, employeeIds: string[], now = new Date()): Promise<Set<string>> {
  const key = istDateKey(now);
  const m = await punchesByDay(tenantId, employeeIds, key, key);
  return new Set([...m.keys()]);
}
