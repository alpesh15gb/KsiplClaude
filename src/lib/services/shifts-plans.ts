// Shift plans (who works which shift from when), the weekly roster with HR
// overrides, and getRosterForRange for attendance and the mobile API.
// Resolution rules are pure and live in shifts-core.ts.
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { queueRecomputeRange, recalculatingNote, recomputeSoon } from "@/lib/services/attendance/shift-recompute";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import type { MyRosterResponse, ShiftSummary } from "@/shared/shifts";
import { ACTIVE_STATUSES, NOT_FOUND, denied, fail, ok, parse, writeAudit, zBool, type Result } from "./org-common";
import {
  addDays,
  dateKey,
  dateRange,
  dbDate,
  formatTimings,
  isIsoDate,
  parseRotationSteps,
  parseWeeklyOffRule,
  resolveRoster,
  shiftInstance,
  shortDay,
  todayIst,
  weekStart,
  type OverrideLite,
  type PatternLite,
  type PlanLite,
  type RosterDay,
  type RotationLite,
  type ShiftLite,
} from "./shifts-core";

/** Largest batch one assignment may touch (spec: ~2,500 people in one company). */
export const MAX_ASSIGN = 2500;
export const ROSTER_PAGE_SIZE = 50;
const CHUNK = 1000;

const shiftLiteSelect = {
  id: true, code: true, name: true, type: true, startTime: true, endTime: true, crossesMidnight: true, colour: true,
  isActive: true, breakMinutes: true, windowBeforeMin: true, windowAfterMin: true,
} satisfies Prisma.ShiftSelect;

function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// ─── Roster loader (for attendance, the roster grid and mobile) ─────────────

export type RosterForRange = {
  /** employeeId → one RosterDay per date from `from` to `to`. */
  days: Map<string, RosterDay[]>;
  /** Every shift of the tenant (inactive included, so old days still show). */
  shifts: Map<string, ShiftLite>;
};

/**
 * Resolved roster for some employees over a date range (inclusive, "YYYY-MM-DD"):
 * roster rows (ShiftAssignment) win, else the plan in force that day (shift or
 * rotation step, then weekly-off pattern). Safe for thousands of employees.
 */
export async function getRosterForRange(tenantId: string, employeeIds: string[], from: string, to: string): Promise<RosterForRange> {
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) throw new Error("getRosterForRange: bad date range");
  const ids = [...new Set(employeeIds)];
  const [shiftRows, planRows, overrideRows] = await Promise.all([
    prisma.shift.findMany({ where: { tenantId }, select: shiftLiteSelect }),
    Promise.all(
      chunks(ids).map((part) =>
        prisma.employeeShiftPlan.findMany({
          where: { tenantId, employeeId: { in: part }, validFrom: { lte: dbDate(to) }, OR: [{ validTo: null }, { validTo: { gte: dbDate(from) } }] },
          select: { id: true, employeeId: true, validFrom: true, validTo: true, shiftId: true, rotationId: true, rotationStartDate: true, weeklyOffPatternId: true },
        }),
      ),
    ).then((r) => r.flat()),
    Promise.all(
      chunks(ids).map((part) =>
        prisma.shiftAssignment.findMany({
          where: { tenantId, employeeId: { in: part }, date: { gte: dbDate(from), lte: dbDate(to) } },
          select: { employeeId: true, date: true, shiftId: true, isWeeklyOff: true, source: true },
        }),
      ),
    ).then((r) => r.flat()),
  ]);
  const plans: PlanLite[] = planRows.map((p) => ({
    id: p.id,
    employeeId: p.employeeId,
    validFrom: dateKey(p.validFrom),
    validTo: p.validTo ? dateKey(p.validTo) : null,
    shiftId: p.shiftId,
    rotationId: p.rotationId,
    rotationStartDate: p.rotationStartDate ? dateKey(p.rotationStartDate) : null,
    weeklyOffPatternId: p.weeklyOffPatternId,
  }));
  const patternIds = [...new Set(plans.map((p) => p.weeklyOffPatternId).filter((x): x is string => !!x))];
  const rotationIds = [...new Set(plans.map((p) => p.rotationId).filter((x): x is string => !!x))];
  const [patternRows, rotationRows] = await Promise.all([
    patternIds.length ? prisma.weeklyOffPattern.findMany({ where: { tenantId, id: { in: patternIds } } }) : [],
    rotationIds.length ? prisma.shiftRotation.findMany({ where: { tenantId, id: { in: rotationIds } } }) : [],
  ]);
  const patterns = new Map<string, PatternLite>(
    patternRows.map((p) => [p.id, { id: p.id, rule: parseWeeklyOffRule(p.rule) ?? { days: [], saturdays: [] }, halfDayOffs: parseWeeklyOffRule(p.halfDayOffs) }]),
  );
  const rotations = new Map<string, RotationLite>(rotationRows.map((r) => [r.id, { id: r.id, cycleDays: r.cycleDays, steps: parseRotationSteps(r.steps, r.cycleDays) }]));
  const overrides: OverrideLite[] = overrideRows.map((o) => ({ employeeId: o.employeeId, date: dateKey(o.date), shiftId: o.shiftId, isWeeklyOff: o.isWeeklyOff, source: o.source }));
  const days = resolveRoster(ids, from, to, { plans, overrides, patterns, rotations });
  return { days, shifts: new Map(shiftRows.map((s) => [s.id, s])) };
}

// ─── Lookups and people search for the Assign tab ──────────────────────────

export type ShiftLookups = {
  branches: { id: string; name: string; code: string }[];
  departments: { id: string; name: string }[];
  designations: { id: string; name: string }[];
};

export async function getShiftLookups(ctx: AppContext): Promise<ShiftLookups> {
  const t = ctx.tenant.id;
  const [branches, departments, designations] = await Promise.all([
    prisma.branch.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.designation.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return { branches, departments, designations };
}

export type PersonOption = { id: string; name: string; code: string; detail: string | null };

/** People whose roster the actor may see: everyone for HR / attendance.all, else their team. */
function scopeWhere(ctx: AppContext): Prisma.EmployeeWhereInput {
  const base: Prisma.EmployeeWhereInput = { tenantId: ctx.tenant.id, status: { in: ACTIVE_STATUSES } };
  if (can(ctx.roles, "attendance.manage") || can(ctx.roles, "attendance.all")) return base;
  return { ...base, id: { in: [...ctx.actor.teamIds] } };
}

export async function searchPeopleForShifts(ctx: AppContext, q: string): Promise<Result<PersonOption[]>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const s = q.trim().slice(0, 60);
  const rows = await prisma.employee.findMany({
    where: {
      ...scopeWhere(ctx),
      ...(s ? { OR: [{ fullName: { contains: s, mode: "insensitive" } }, { preferredName: { contains: s, mode: "insensitive" } }, { code: { contains: s, mode: "insensitive" } }] } : {}),
    },
    select: { id: true, fullName: true, code: true, designation: { select: { name: true } }, branch: { select: { name: true } } },
    orderBy: { fullName: "asc" },
    take: 20,
  });
  return ok(rows.map((r) => ({ id: r.id, name: r.fullName, code: r.code, detail: [r.designation?.name, r.branch?.name].filter(Boolean).join(" · ") || null })));
}

// ─── Assign a plan ─────────────────────────────────────────────────────────

const zIds = z.preprocess((v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]), z.array(z.string().min(1).max(40)).max(MAX_ASSIGN));
const zDate = (label: string) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 10) : v), z.string({ error: `Pick ${label}` }).refine(isIsoDate, `Pick ${label}`));

const targetSchema = z.object({
  everyone: zBool,
  branchIds: zIds,
  departmentIds: zIds,
  designationIds: zIds,
  employeeIds: zIds,
});

const assignSchema = targetSchema.extend({
  mode: z.enum(["shift", "rotation"], { error: "Pick a shift or a rotation" }),
  shiftId: z.preprocess((v) => (v === "" ? null : v), z.string().max(40).nullable().optional()),
  rotationId: z.preprocess((v) => (v === "" ? null : v), z.string().max(40).nullable().optional()),
  rotationStartDate: z.preprocess((v) => (v === "" ? null : v), z.string().nullable().optional()),
  weeklyOffPatternId: z.preprocess((v) => (v === "" ? null : v), z.string().max(40).nullable().optional()),
  validFrom: zDate("the date it starts from"),
});

type Targets = z.output<typeof targetSchema>;

/** Filters (branch, department, designation) narrow each other; picked people are added on top. */
function targetWhere(ctx: AppContext, t: Targets): Prisma.EmployeeWhereInput | null {
  const base: Prisma.EmployeeWhereInput = { tenantId: ctx.tenant.id, status: { in: ACTIVE_STATUSES } };
  const filters: Prisma.EmployeeWhereInput[] = [];
  if (t.branchIds.length) filters.push({ branchId: { in: t.branchIds } });
  if (t.departmentIds.length) filters.push({ departmentId: { in: t.departmentIds } });
  if (t.designationIds.length) filters.push({ designationId: { in: t.designationIds } });
  // "Everyone" with no filters is the whole company.
  if (t.everyone && !filters.length) return base;
  const groups: Prisma.EmployeeWhereInput[] = [];
  if (filters.length) groups.push({ AND: filters });
  if (t.employeeIds.length) groups.push({ id: { in: t.employeeIds } });
  if (!groups.length) return null;
  return { ...base, OR: groups };
}

export type AssignPreview = { count: number; sample: string[]; tooMany: boolean };

export async function previewAssignTargets(ctx: AppContext, input: unknown): Promise<Result<AssignPreview>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(targetSchema, input);
  if (!p.ok) return p;
  const where = targetWhere(ctx, p.data);
  if (!where) return ok({ count: 0, sample: [], tooMany: false });
  const [count, sample] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.findMany({ where, select: { fullName: true }, orderBy: { fullName: "asc" }, take: 5 }),
  ]);
  return ok({ count, sample: sample.map((s) => s.fullName), tooMany: count > MAX_ASSIGN });
}

export type AssignSummary = {
  people: number; closed: number; replaced: number; overridesKept: number; validFrom: string; label: string;
  /** First day whose attendance is being recalculated, or null when the plan starts in the future. */
  recalculatingFrom: string | null;
};

export async function assignShiftPlan(ctx: AppContext, input: unknown): Promise<Result<AssignSummary>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(assignSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const t = ctx.tenant.id;
  const where = targetWhere(ctx, v);
  if (!where) return fail(400, "Pick who this plan is for: a branch, department, designation or people.", { employeeIds: ["Pick at least one group or person"] });

  // What they'll work
  let label = "";
  let shiftId: string | null = null;
  let rotationId: string | null = null;
  let rotationStartDate: string | null = null;
  if (v.mode === "shift") {
    const s = v.shiftId ? await prisma.shift.findFirst({ where: { id: v.shiftId, tenantId: t, deletedAt: null }, select: { id: true, code: true, isActive: true } }) : null;
    if (!s) return fail(400, "Pick a shift.", { shiftId: ["Pick a shift"] });
    if (!s.isActive) return fail(400, "That shift is inactive. Reactivate it or pick another.", { shiftId: ["Inactive shift"] });
    shiftId = s.id;
    label = s.code;
  } else {
    const r = v.rotationId ? await prisma.shiftRotation.findFirst({ where: { id: v.rotationId, tenantId: t }, select: { id: true, name: true, isActive: true } }) : null;
    if (!r) return fail(400, "Pick a rotation.", { rotationId: ["Pick a rotation"] });
    if (!r.isActive) return fail(400, "That rotation is inactive. Reactivate it or pick another.", { rotationId: ["Inactive rotation"] });
    rotationId = r.id;
    label = r.name;
    rotationStartDate = v.rotationStartDate && isIsoDate(v.rotationStartDate) ? v.rotationStartDate : v.validFrom;
  }
  let weeklyOffPatternId: string | null = null;
  if (v.weeklyOffPatternId) {
    const w = await prisma.weeklyOffPattern.findFirst({ where: { id: v.weeklyOffPatternId, tenantId: t }, select: { id: true, isActive: true } });
    if (!w || !w.isActive) return fail(400, "Pick an active weekly-off pattern.", { weeklyOffPatternId: ["Pick an active pattern"] });
    weeklyOffPatternId = w.id;
  } else if (v.mode === "shift") {
    return fail(400, "Pick a weekly-off pattern.", { weeklyOffPatternId: ["Pick a weekly-off pattern"] });
  }

  const people = await prisma.employee.findMany({ where, select: { id: true }, take: MAX_ASSIGN + 1 });
  if (!people.length) return fail(400, "Nobody matches these choices. Change the filters and try again.");
  if (people.length > MAX_ASSIGN) return fail(400, `That's more than ${MAX_ASSIGN.toLocaleString("en-IN")} people. Narrow it down and assign in parts.`);
  const ids = people.map((x) => x.id);
  const from = dbDate(v.validFrom);
  const dayBefore = dbDate(addDays(v.validFrom, -1));

  const res = await prisma.$transaction(
    async (tx) => {
      // Plans that would start on or after the new date are replaced; the one in force is closed the day before.
      const replaced = await tx.employeeShiftPlan.deleteMany({ where: { tenantId: t, employeeId: { in: ids }, validFrom: { gte: from } } });
      const closed = await tx.employeeShiftPlan.updateMany({
        where: { tenantId: t, employeeId: { in: ids }, validFrom: { lt: from }, OR: [{ validTo: null }, { validTo: { gte: from } }] },
        data: { validTo: dayBefore },
      });
      await tx.employeeShiftPlan.createMany({
        data: ids.map((employeeId) => ({
          tenantId: t,
          employeeId,
          validFrom: from,
          shiftId,
          rotationId,
          rotationStartDate: rotationStartDate ? dbDate(rotationStartDate) : null,
          weeklyOffPatternId,
          createdById: ctx.user.id,
        })),
      });
      const overridesKept = await tx.shiftAssignment.count({ where: { tenantId: t, employeeId: { in: ids }, date: { gte: from } } });
      return { replaced: replaced.count, closed: closed.count, overridesKept };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  await writeAudit(ctx, "shift.plan.assign", "EmployeeShiftPlan", null, {
    after: {
      validFrom: v.validFrom,
      shiftId,
      rotationId,
      rotationStartDate,
      weeklyOffPatternId,
      targets: { everyone: v.everyone, branchIds: v.branchIds, departmentIds: v.departmentIds, designationIds: v.designationIds, employeeIds: v.employeeIds },
      people: ids.length,
      employeeIds: ids,
      closedPlans: res.closed,
      replacedPlans: res.replaced,
    },
  });
  const n = ids.length;
  // Days already passed under the new plan are recalculated (from its start date, within the open period).
  const q = await queueRecomputeRange(t, ids, { from: v.validFrom }, "shift.plan.assign");
  if (q.days) await recomputeSoon(t);
  return ok(
    { people: n, closed: res.closed, replaced: res.replaced, overridesKept: res.overridesKept, validFrom: v.validFrom, label, recalculatingFrom: q.from },
    `${label} assigned to ${n.toLocaleString("en-IN")} ${n === 1 ? "person" : "people"}.${recalculatingNote(q)}`,
  );
}

// ─── Current plans (for the Assign tab list) ───────────────────────────────

export type PlanSummaryRow = { key: string; label: string; weeklyOff: string | null; people: number };

/** Counts of people by the plan in force today. */
export async function currentPlanSummary(ctx: AppContext): Promise<{ rows: PlanSummaryRow[]; withoutPlan: number }> {
  const t = ctx.tenant.id;
  const today = dbDate(todayIst());
  const openWhere: Prisma.EmployeeShiftPlanWhereInput = { tenantId: t, validFrom: { lte: today }, OR: [{ validTo: null }, { validTo: { gte: today } }], employee: { status: { in: ACTIVE_STATUSES } } };
  const [groups, shifts, rotations, patterns, active, withPlan] = await Promise.all([
    prisma.employeeShiftPlan.groupBy({ by: ["shiftId", "rotationId", "weeklyOffPatternId"], where: openWhere, _count: { _all: true } }),
    prisma.shift.findMany({ where: { tenantId: t }, select: { id: true, code: true, name: true } }),
    prisma.shiftRotation.findMany({ where: { tenantId: t }, select: { id: true, name: true } }),
    prisma.weeklyOffPattern.findMany({ where: { tenantId: t }, select: { id: true, name: true } }),
    prisma.employee.count({ where: { tenantId: t, status: { in: ACTIVE_STATUSES } } }),
    prisma.employeeShiftPlan.findMany({ where: openWhere, select: { employeeId: true }, distinct: ["employeeId"] }),
  ]);
  const s = new Map(shifts.map((x) => [x.id, `${x.code} · ${x.name}`]));
  const r = new Map(rotations.map((x) => [x.id, `Rotation: ${x.name}`]));
  const w = new Map(patterns.map((x) => [x.id, x.name]));
  const rows = groups
    .map((g) => ({
      key: `${g.shiftId}|${g.rotationId}|${g.weeklyOffPatternId}`,
      label: (g.rotationId ? r.get(g.rotationId) : g.shiftId ? s.get(g.shiftId) : null) ?? "No shift",
      weeklyOff: g.weeklyOffPatternId ? (w.get(g.weeklyOffPatternId) ?? null) : null,
      people: g._count._all,
    }))
    .sort((a, b) => b.people - a.people);
  return { rows, withoutPlan: Math.max(0, active - withPlan.length) };
}

// ─── Roster week ───────────────────────────────────────────────────────────

const rosterQuerySchema = z.object({
  start: z.string().optional(),
  branchId: z.string().max(40).optional(),
  departmentId: z.string().max(40).optional(),
  q: z.string().max(60).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
});

export type RosterPerson = { id: string; name: string; code: string; designation: string | null; days: RosterDay[] };
export type RosterWeek = {
  weekStart: string;
  dates: string[];
  people: RosterPerson[];
  total: number;
  page: number;
  pageSize: number;
  shifts: ShiftLite[];
  canEdit: boolean;
  teamOnly: boolean;
};

export async function getRosterWeek(ctx: AppContext, input: unknown): Promise<Result<RosterWeek>> {
  const no = denied(ctx, ["attendance.manage", "attendance.all", "attendance.team"]);
  if (no) return no;
  const p = parse(rosterQuerySchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const start = weekStart(v.start && isIsoDate(v.start) ? v.start : todayIst());
  const end = addDays(start, 6);
  const page = v.page ?? 1;
  const where: Prisma.EmployeeWhereInput = { ...scopeWhere(ctx) };
  if (v.branchId) where.branchId = v.branchId;
  if (v.departmentId) where.departmentId = v.departmentId;
  const q = v.q?.trim();
  if (q) where.OR = [{ fullName: { contains: q, mode: "insensitive" } }, { preferredName: { contains: q, mode: "insensitive" } }, { code: { contains: q, mode: "insensitive" } }];
  const [total, rows] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.findMany({
      where,
      select: { id: true, fullName: true, code: true, designation: { select: { name: true } } },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      skip: (page - 1) * ROSTER_PAGE_SIZE,
      take: ROSTER_PAGE_SIZE,
    }),
  ]);
  const roster = await getRosterForRange(ctx.tenant.id, rows.map((r) => r.id), start, end);
  return ok({
    weekStart: start,
    dates: dateRange(start, end),
    people: rows.map((r) => ({ id: r.id, name: r.fullName, code: r.code, designation: r.designation?.name ?? null, days: roster.days.get(r.id) ?? [] })),
    total,
    page,
    pageSize: ROSTER_PAGE_SIZE,
    shifts: [...roster.shifts.values()].sort((a, b) => a.startTime.localeCompare(b.startTime)),
    canEdit: can(ctx.roles, "attendance.manage"),
    teamOnly: !(can(ctx.roles, "attendance.manage") || can(ctx.roles, "attendance.all")),
  });
}

// ─── Roster overrides (one person, one day) ────────────────────────────────

const setDaySchema = z.object({
  employeeId: z.string().min(1).max(40),
  date: zDate("a date"),
  /** A shift id, or "WO" for weekly off. */
  value: z.string().min(1, "Pick a shift or weekly off").max(40),
});
const resetDaySchema = z.object({ employeeId: z.string().min(1).max(40), date: zDate("a date") });

export async function setRosterDay(ctx: AppContext, input: unknown): Promise<Result<RosterDay>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(setDaySchema, input);
  if (!p.ok) return p;
  const { employeeId, date, value } = p.data;
  const t = ctx.tenant.id;
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: t }, select: { id: true, fullName: true } });
  if (!emp) return fail(404, NOT_FOUND);
  let shiftId: string | null = null;
  let code = "Weekly off";
  if (value !== "WO") {
    const s = await prisma.shift.findFirst({ where: { id: value, tenantId: t, deletedAt: null }, select: { id: true, code: true, isActive: true } });
    if (!s) return fail(400, "Pick a shift.");
    if (!s.isActive) return fail(400, "That shift is inactive. Pick another.");
    shiftId = s.id;
    code = s.code;
  }
  const key = { tenantId_employeeId_date: { tenantId: t, employeeId, date: dbDate(date) } };
  const before = await prisma.shiftAssignment.findUnique({ where: key, select: { shiftId: true, isWeeklyOff: true, source: true } });
  const row = await prisma.shiftAssignment.upsert({
    where: key,
    create: { tenantId: t, employeeId, date: dbDate(date), shiftId, isWeeklyOff: value === "WO", source: "MANUAL", createdById: ctx.user.id },
    update: { shiftId, isWeeklyOff: value === "WO", source: "MANUAL", createdById: ctx.user.id },
  });
  await writeAudit(ctx, "roster.set", "ShiftAssignment", row.id, { before: before ?? undefined, after: { employeeId, date, shiftId, isWeeklyOff: value === "WO", source: "MANUAL" } });
  // The day itself, plus its neighbours (a night shift's punches can belong to the day before or after).
  const q = await queueRecomputeRange(t, [employeeId], { from: addDays(date, -1), to: addDays(date, 1) }, "roster.set");
  if (q.days) await recomputeSoon(t);
  const roster = await getRosterForRange(t, [employeeId], date, date);
  return ok(roster.days.get(employeeId)![0], `${emp.fullName}: ${code} on ${shortDay(date)}.`);
}

export async function resetRosterDay(ctx: AppContext, input: unknown): Promise<Result<RosterDay>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(resetDaySchema, input);
  if (!p.ok) return p;
  const { employeeId, date } = p.data;
  const t = ctx.tenant.id;
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: t }, select: { id: true } });
  if (!emp) return fail(404, NOT_FOUND);
  const row = await prisma.shiftAssignment.findUnique({ where: { tenantId_employeeId_date: { tenantId: t, employeeId, date: dbDate(date) } } });
  if (row) {
    await prisma.shiftAssignment.delete({ where: { id: row.id } });
    await writeAudit(ctx, "roster.reset", "ShiftAssignment", row.id, { before: { employeeId, date, shiftId: row.shiftId, isWeeklyOff: row.isWeeklyOff, source: row.source } });
    const q = await queueRecomputeRange(t, [employeeId], { from: addDays(date, -1), to: addDays(date, 1) }, "roster.reset");
    if (q.days) await recomputeSoon(t);
  }
  const roster = await getRosterForRange(t, [employeeId], date, date);
  return ok(roster.days.get(employeeId)![0], row ? `Back to the plan for ${shortDay(date)}.` : "That day already follows the plan.");
}

// ─── Mobile: my roster, active shifts ──────────────────────────────────────

export function toShiftSummary(s: ShiftLite & { requiredMinutes?: number | null; coreStart?: string | null; coreEnd?: string | null; graceInMin?: number; fullDayMinMinutes?: number; halfDayMinMinutes?: number }): ShiftSummary {
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    type: s.type,
    startTime: s.startTime,
    endTime: s.endTime,
    crossesMidnight: s.crossesMidnight,
    breakMinutes: s.breakMinutes,
    requiredMinutes: s.requiredMinutes ?? null,
    coreStart: s.coreStart ?? null,
    coreEnd: s.coreEnd ?? null,
    graceInMin: s.graceInMin ?? 0,
    fullDayMinMinutes: s.fullDayMinMinutes ?? 0,
    halfDayMinMinutes: s.halfDayMinMinutes ?? 0,
    colour: s.colour,
    timingsLabel: formatTimings(s.startTime, s.endTime),
  };
}

const summarySelect = {
  ...shiftLiteSelect, requiredMinutes: true, coreStart: true, coreEnd: true, graceInMin: true, fullDayMinMinutes: true, halfDayMinMinutes: true,
} satisfies Prisma.ShiftSelect;

export async function listActiveShiftSummaries(tenantId: string): Promise<ShiftSummary[]> {
  const rows = await prisma.shift.findMany({ where: { tenantId, isActive: true, deletedAt: null }, select: summarySelect, orderBy: [{ startTime: "asc" }, { code: "asc" }] });
  return rows.map(toShiftSummary);
}

/** My resolved days. Default range: this week (Monday to Sunday). At most 62 days. */
export async function getMyRoster(tenantId: string, employeeId: string, range: { from?: string; to?: string }): Promise<Result<MyRosterResponse>> {
  const from = range.from ?? weekStart(todayIst());
  const to = range.to ?? addDays(from, 6);
  if (!isIsoDate(from) || !isIsoDate(to)) return fail(400, "Use real dates in YYYY-MM-DD.");
  if (to < from) return fail(400, "The end date must be on or after the start date.");
  if (dateRange(from, to).length > 62) return fail(400, "Ask for 62 days or fewer at a time.");
  const [roster, details] = await Promise.all([
    getRosterForRange(tenantId, [employeeId], from, to),
    prisma.shift.findMany({ where: { tenantId }, select: summarySelect }),
  ]);
  const byId = new Map(details.map((s) => [s.id, s]));
  return ok({
    from,
    to,
    days: (roster.days.get(employeeId) ?? []).map((d) => {
      const s = d.shiftId ? byId.get(d.shiftId) : undefined;
      const inst = s ? shiftInstance(d.date, s) : null;
      return {
        date: d.date,
        label: shortDay(d.date),
        isWeeklyOff: d.isWeeklyOff,
        isHalfDayOff: d.isHalfDayOff,
        source: d.source,
        shift: s ? toShiftSummary(s) : null,
        startsAt: inst?.start ?? null,
        endsAt: inst?.end ?? null,
      };
    }),
  });
}
