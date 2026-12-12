// Shifts & rosters: shift master, weekly-off patterns and rotations (spec §5.1,
// §5.6, §14.2.4). Same pattern as the org services: `(ctx, input)` functions
// that check permissions, scope every query to the tenant, validate with zod,
// audit every write and return a Result. Plans, the roster and
// getRosterForRange live in shifts-plans.ts; pure rules in shifts-core.ts.
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { queueForRulesEdit, recalculatingNote, recomputeSoon } from "@/lib/services/attendance/shift-recompute";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { NOT_FOUND, denied, diff, fail, ok, parse, prismaFailure, writeAudit, zBool, zCode, zInt, zOptInt, zReq, type FieldErrors, type Result } from "./org-common";
import {
  SHIFT_COLOURS,
  crossesMidnight,
  dbDate,
  describeRule,
  formatTimings,
  isTime,
  parseHours,
  parseRotationSteps,
  parseWeeklyOffRule,
  todayIst,
  validateShiftRules,
  type RotationStep,
  type ShiftTypeKey,
  type WeeklyOffRule,
} from "./shifts-core";

export type { Result } from "./org-common";

/** Pages that show shift data (revalidated after writes). */
export const SHIFT_PATHS = ["/shifts"];

/** Read access: HR (manage), company-wide attendance viewers, and supervisors for their team. */
export const SHIFT_VIEW_PERMS = ["attendance.manage", "attendance.all", "attendance.team"] as const;

export function canManageShifts(ctx: AppContext) {
  return can(ctx.roles, "attendance.manage");
}


// ─── Zod helpers ───────────────────────────────────────────────────────────

const zTime = (label: string) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 5) : null), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, `Pick ${label}`).nullable());

/**
 * Duration in minutes. A number is taken as minutes (JSON API); a string is
 * hours as typed in the form: "7:30", "7.5" or "8".
 */
function hoursToMinutes(v: unknown, optional: boolean): unknown {
  if (v === null || v === undefined || v === "") return optional ? null : undefined;
  if (typeof v === "number") return v;
  return parseHours(String(v)) ?? NaN;
}

const minutesNumber = (label: string, min: number, max: number) => {
  const range = `${label[0].toUpperCase()}${label.slice(1)} must be between ${min / 60} and ${max / 60} hours`;
  return z.number({ error: `Enter ${label} as hours, like 7:30` }).int().min(min, range).max(max, range);
};

/**
 * Duration in minutes. A number is taken as minutes (JSON API); a string is
 * hours as typed in the form: "7:30", "7.5" or "8".
 */
const zHours = (label: string, min: number, max: number) => z.preprocess((v) => hoursToMinutes(v, false), minutesNumber(label, min, max));
const zOptHours = (label: string, min: number, max: number) => z.preprocess((v) => hoursToMinutes(v, true), minutesNumber(label, min, max).nullable());

const zColour = z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : null), z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour").nullable());
const zDayList = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? [] : Array.isArray(v) ? v : [v]).map((x) => Number(x)),
    z.array(z.number().int().min(min).max(max)),
  );

const idOnly = z.object({ id: z.string().min(1).max(40) });
const idActive = z.object({ id: z.string().min(1).max(40), active: zBool });

function withErrors(errors: Record<string, string>) {
  const fe: FieldErrors = {};
  for (const [k, m] of Object.entries(errors)) fe[k] = [m];
  const keys = Object.keys(fe);
  return fail(400, keys.length > 1 ? "Some details need fixing. Check the highlighted fields." : errors[keys[0]], fe);
}

// ─── Shifts ────────────────────────────────────────────────────────────────

const shiftSchema = z.object({
  name: zReq("a shift name", 60),
  code: zCode("a short code"),
  type: z.enum(["FIXED", "FLEXIBLE"], { error: "Pick fixed or flexible" }),
  startTime: zTime("a start time"),
  endTime: zTime("an end time"),
  breakMinutes: zInt("break", 0, 240),
  requiredMinutes: zOptHours("required hours", 60, 960),
  bandStart: zTime("when the band opens"),
  bandEnd: zTime("when the band closes"),
  coreStart: zTime("a core start"),
  coreEnd: zTime("a core end"),
  graceInMin: zInt("late grace", 0, 240),
  graceOutMin: zInt("early-going grace", 0, 240),
  fullDayMinMinutes: zHours("full-day hours", 30, 1080),
  halfDayMinMinutes: zHours("half-day hours", 15, 900),
  veryLateAfterMin: zOptInt("very late", 1, 720),
  otAfterMin: zOptInt("overtime threshold", 0, 600),
  windowBeforeMin: zHours("window before start", 0, 720),
  windowAfterMin: zHours("window after end", 0, 720),
  colour: zColour,
});

export type ShiftRow = {
  id: string;
  code: string;
  name: string;
  type: ShiftTypeKey;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  breakMinutes: number;
  requiredMinutes: number | null;
  bandStart: string | null;
  bandEnd: string | null;
  coreStart: string | null;
  coreEnd: string | null;
  graceInMin: number;
  graceOutMin: number;
  fullDayMinMinutes: number;
  halfDayMinMinutes: number;
  veryLateAfterMin: number | null;
  otAfterMin: number | null;
  windowBeforeMin: number;
  windowAfterMin: number;
  colour: string | null;
  isActive: boolean;
  timingsLabel: string;
  /** People whose current plan uses this shift (directly). */
  people: number;
  /** Plans (any date), roster days or rotations refer to it: can't be deleted. */
  inUse: boolean;
};

const shiftSelect = {
  id: true, code: true, name: true, type: true, startTime: true, endTime: true, crossesMidnight: true, breakMinutes: true,
  requiredMinutes: true, bandStart: true, bandEnd: true, coreStart: true, coreEnd: true, graceInMin: true, graceOutMin: true,
  fullDayMinMinutes: true, halfDayMinMinutes: true, veryLateAfterMin: true, otAfterMin: true, windowBeforeMin: true,
  windowAfterMin: true, colour: true, isActive: true,
} satisfies Prisma.ShiftSelect;

/** Where an employee plan is in force today. */
function openTodayWhere(tenantId: string): Prisma.EmployeeShiftPlanWhereInput {
  const today = dbDate(todayIst());
  return { tenantId, validFrom: { lte: today }, OR: [{ validTo: null }, { validTo: { gte: today } }] };
}

async function rotationShiftIds(tenantId: string): Promise<Set<string>> {
  const rows = await prisma.shiftRotation.findMany({ where: { tenantId }, select: { steps: true, cycleDays: true } });
  const set = new Set<string>();
  for (const r of rows) for (const s of parseRotationSteps(r.steps, r.cycleDays)) if (s.shiftId) set.add(s.shiftId);
  return set;
}

export async function listShifts(ctx: AppContext): Promise<ShiftRow[]> {
  const t = ctx.tenant.id;
  const [shifts, current, ever, rostered, inRotations] = await Promise.all([
    prisma.shift.findMany({ where: { tenantId: t, deletedAt: null }, select: shiftSelect, orderBy: [{ isActive: "desc" }, { startTime: "asc" }, { code: "asc" }] }),
    prisma.employeeShiftPlan.groupBy({ by: ["shiftId"], where: { ...openTodayWhere(t), shiftId: { not: null } }, _count: { _all: true } }),
    prisma.employeeShiftPlan.groupBy({ by: ["shiftId"], where: { tenantId: t, shiftId: { not: null } }, _count: { _all: true } }),
    prisma.shiftAssignment.groupBy({ by: ["shiftId"], where: { tenantId: t, shiftId: { not: null } }, _count: { _all: true } }),
    rotationShiftIds(t),
  ]);
  const people = new Map(current.map((r) => [r.shiftId, r._count._all]));
  const used = new Set([...ever.map((r) => r.shiftId), ...rostered.map((r) => r.shiftId), ...inRotations]);
  return shifts.map((s) => ({
    ...s,
    timingsLabel: formatTimings(s.startTime, s.endTime),
    people: people.get(s.id) ?? 0,
    inUse: used.has(s.id),
  }));
}

function shiftData(v: z.output<typeof shiftSchema>) {
  const flex = v.type === "FLEXIBLE";
  const start = (flex ? v.bandStart : v.startTime)!;
  const end = (flex ? v.bandEnd : v.endTime)!;
  return {
    name: v.name,
    code: v.code,
    type: v.type,
    startTime: start,
    endTime: end,
    crossesMidnight: crossesMidnight(start, end),
    breakMinutes: v.breakMinutes,
    requiredMinutes: flex ? v.requiredMinutes : null,
    bandStart: flex ? v.bandStart : null,
    bandEnd: flex ? v.bandEnd : null,
    coreStart: flex ? v.coreStart : null,
    coreEnd: flex ? v.coreEnd : null,
    graceInMin: v.graceInMin,
    graceOutMin: v.graceOutMin,
    fullDayMinMinutes: v.fullDayMinMinutes,
    halfDayMinMinutes: v.halfDayMinMinutes,
    veryLateAfterMin: v.veryLateAfterMin,
    otAfterMin: v.otAfterMin,
    windowBeforeMin: v.windowBeforeMin,
    windowAfterMin: v.windowAfterMin,
    colour: v.colour,
  };
}

function checkShift(v: z.output<typeof shiftSchema>) {
  const { errors } = validateShiftRules({
    type: v.type,
    startTime: v.startTime ?? "",
    endTime: v.endTime ?? "",
    breakMinutes: v.breakMinutes,
    requiredMinutes: v.requiredMinutes,
    bandStart: v.bandStart,
    bandEnd: v.bandEnd,
    coreStart: v.coreStart,
    coreEnd: v.coreEnd,
    graceInMin: v.graceInMin,
    graceOutMin: v.graceOutMin,
    fullDayMinMinutes: v.fullDayMinMinutes,
    halfDayMinMinutes: v.halfDayMinMinutes,
    veryLateAfterMin: v.veryLateAfterMin,
    otAfterMin: v.otAfterMin,
    windowBeforeMin: v.windowBeforeMin,
    windowAfterMin: v.windowAfterMin,
  });
  if (v.type === "FLEXIBLE" && (!isTime(v.bandStart) || !isTime(v.bandEnd))) {
    if (!isTime(v.bandStart)) errors.bandStart = "Pick when the band opens";
    if (!isTime(v.bandEnd)) errors.bandEnd = "Pick when the band closes";
  }
  return Object.keys(errors).length ? withErrors(errors) : null;
}

/** Create (no id) or update (with id). */
export async function saveShift(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const id = typeof (input as { id?: unknown })?.id === "string" ? String((input as { id: string }).id) : "";
  const p = parse(shiftSchema, input);
  if (!p.ok) return p;
  const bad = checkShift(p.data);
  if (bad) return bad;
  const data = shiftData(p.data);
  const t = ctx.tenant.id;
  const dupe = await prisma.shift.findFirst({ where: { tenantId: t, code: data.code, deletedAt: null, NOT: id ? { id } : undefined }, select: { id: true } });
  if (dupe) return fail(409, "Another shift already uses this code.", { code: ["Already in use. Pick another code."] });
  try {
    if (!id) {
      const row = await prisma.shift.create({ data: { ...data, colour: data.colour ?? SHIFT_COLOURS[0], tenantId: t, createdById: ctx.user.id } });
      await writeAudit(ctx, "shift.create", "Shift", row.id, { after: data });
      return ok({ id: row.id }, `Shift ${data.code} added.`);
    }
    const current = await prisma.shift.findFirst({ where: { id, tenantId: t, deletedAt: null }, select: shiftSelect });
    if (!current) return fail(404, NOT_FOUND);
    const d = diff(current as unknown as Record<string, unknown>, data);
    if (!d.changed) return ok({ id }, "No changes to save.");
    await prisma.shift.update({ where: { id }, data });
    await writeAudit(ctx, "shift.update", "Shift", id, { before: d.before, after: d.after });
    const q = await queueForRulesEdit(t, { shiftId: id }, "shift.update");
    if (q.days) await recomputeSoon(t);
    return ok({ id }, `Shift ${data.code} saved.${recalculatingNote(q) || " Attendance from now on uses the new rules."}`);
  } catch (e) {
    return prismaFailure(e, "shift");
  }
}

export async function setShiftActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(idActive, input);
  if (!p.ok) return p;
  const s = await prisma.shift.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id, deletedAt: null }, select: { id: true, code: true, isActive: true } });
  if (!s) return fail(404, NOT_FOUND);
  if (s.isActive === p.data.active) return ok({ id: s.id });
  await prisma.shift.update({ where: { id: s.id }, data: { isActive: p.data.active } });
  await writeAudit(ctx, p.data.active ? "shift.activate" : "shift.deactivate", "Shift", s.id, { before: { isActive: s.isActive }, after: { isActive: p.data.active } });
  // Inactive shifts aren't offered to shift auto-detection, so open days of people on it can change.
  const q = await queueForRulesEdit(ctx.tenant.id, { shiftId: s.id }, p.data.active ? "shift.activate" : "shift.deactivate");
  if (q.days) await recomputeSoon(ctx.tenant.id);
  return ok({ id: s.id }, p.data.active ? `Shift ${s.code} is active again.` : `Shift ${s.code} deactivated. People already on it keep it until you assign another.`);
}

export async function deleteShift(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const t = ctx.tenant.id;
  const s = await prisma.shift.findFirst({ where: { id: p.data.id, tenantId: t, deletedAt: null }, select: shiftSelect });
  if (!s) return fail(404, NOT_FOUND);
  const [plans, days, rot] = await Promise.all([
    prisma.employeeShiftPlan.count({ where: { tenantId: t, shiftId: s.id } }),
    prisma.shiftAssignment.count({ where: { tenantId: t, shiftId: s.id } }),
    rotationShiftIds(t),
  ]);
  if (plans || days || rot.has(s.id)) return fail(409, `Shift ${s.code} is used on plans, the roster or a rotation, so it can't be deleted. Deactivate it instead.`);
  try {
    await prisma.shift.delete({ where: { id: s.id } });
  } catch (e) {
    return prismaFailure(e, "shift");
  }
  await writeAudit(ctx, "shift.delete", "Shift", s.id, { before: s });
  return ok({ id: s.id }, `Shift ${s.code} deleted.`);
}

// ─── Weekly-off patterns ───────────────────────────────────────────────────

const patternSchema = z.object({
  name: zReq("a name", 80),
  days: zDayList(0, 6),
  saturdays: zDayList(1, 5),
  halfDays: zDayList(0, 6),
  halfSaturdays: zDayList(1, 5),
  isDefault: zBool,
});

export type PatternRow = {
  id: string;
  name: string;
  rule: WeeklyOffRule | null;
  halfDayOffs: WeeklyOffRule | null;
  description: string;
  halfDescription: string | null;
  isDefault: boolean;
  isActive: boolean;
  people: number;
  inUse: boolean;
};

export async function listWeeklyOffPatterns(ctx: AppContext): Promise<PatternRow[]> {
  const t = ctx.tenant.id;
  const [rows, current, ever] = await Promise.all([
    prisma.weeklyOffPattern.findMany({ where: { tenantId: t }, orderBy: [{ isDefault: "desc" }, { isActive: "desc" }, { name: "asc" }] }),
    prisma.employeeShiftPlan.groupBy({ by: ["weeklyOffPatternId"], where: { ...openTodayWhere(t), weeklyOffPatternId: { not: null } }, _count: { _all: true } }),
    prisma.employeeShiftPlan.groupBy({ by: ["weeklyOffPatternId"], where: { tenantId: t, weeklyOffPatternId: { not: null } }, _count: { _all: true } }),
  ]);
  const people = new Map(current.map((r) => [r.weeklyOffPatternId, r._count._all]));
  const used = new Set(ever.map((r) => r.weeklyOffPatternId));
  return rows.map((r) => {
    const rule = parseWeeklyOffRule(r.rule);
    const half = parseWeeklyOffRule(r.halfDayOffs);
    return {
      id: r.id,
      name: r.name,
      rule,
      halfDayOffs: half,
      description: describeRule(rule),
      halfDescription: half ? `Half day off: ${describeRule(half)}` : null,
      isDefault: r.isDefault,
      isActive: r.isActive,
      people: people.get(r.id) ?? 0,
      inUse: used.has(r.id),
    };
  });
}

export async function saveWeeklyOffPattern(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const id = typeof (input as { id?: unknown })?.id === "string" ? String((input as { id: string }).id) : "";
  const p = parse(patternSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const rule = parseWeeklyOffRule({ days: v.days, saturdays: v.saturdays });
  if (!rule) return withErrors({ days: "Pick at least one day off" });
  const half = parseWeeklyOffRule({ days: v.halfDays, saturdays: v.halfSaturdays });
  if (half) {
    const clash = [0, 1, 2, 3, 4, 5].filter((d) => rule.days.includes(d) && half.days.includes(d));
    if (clash.length || (rule.days.includes(6) && (half.days.includes(6) || half.saturdays.length))) return withErrors({ halfDays: "A day can't be both a full and a half day off" });
    if (half.saturdays.some((n) => rule.saturdays.includes(n)) || (half.days.includes(6) && rule.saturdays.length)) {
      return withErrors({ halfDays: "A Saturday can't be both a full and a half day off" });
    }
  }
  const t = ctx.tenant.id;
  const data = { name: v.name, rule: rule as unknown as Prisma.InputJsonValue, halfDayOffs: (half ?? undefined) as unknown as Prisma.InputJsonValue | undefined };
  try {
    const result = await prisma.$transaction(async (tx) => {
      if (v.isDefault) await tx.weeklyOffPattern.updateMany({ where: { tenantId: t, isDefault: true, NOT: id ? { id } : undefined }, data: { isDefault: false } });
      if (!id) {
        const row = await tx.weeklyOffPattern.create({ data: { ...data, halfDayOffs: data.halfDayOffs ?? undefined, isDefault: v.isDefault, tenantId: t } });
        return { id: row.id, before: null };
      }
      const cur = await tx.weeklyOffPattern.findFirst({ where: { id, tenantId: t } });
      if (!cur) return null;
      await tx.weeklyOffPattern.update({
        where: { id },
        // The default stays the default until another pattern takes over.
        data: { name: v.name, rule: data.rule, halfDayOffs: half ? data.halfDayOffs : Prisma.DbNull, isDefault: cur.isDefault || v.isDefault },
      });
      return { id, before: { name: cur.name, rule: cur.rule, halfDayOffs: cur.halfDayOffs, isDefault: cur.isDefault } };
    });
    if (!result) return fail(404, NOT_FOUND);
    const after = { name: v.name, rule, halfDayOffs: half, isDefault: v.isDefault };
    await writeAudit(ctx, id ? "weeklyOff.update" : "weeklyOff.create", "WeeklyOffPattern", result.id, { before: result.before ?? undefined, after });
    if (!id) return ok({ id: result.id }, `${v.name} added.`);
    const q = await queueForRulesEdit(t, { patternId: id }, "weeklyOff.update");
    if (q.days) await recomputeSoon(t);
    return ok({ id: result.id }, `${v.name} saved.${recalculatingNote(q)}`);
  } catch (e) {
    return prismaFailure(e, "weekly-off pattern");
  }
}

export async function setWeeklyOffDefault(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const t = ctx.tenant.id;
  const row = await prisma.weeklyOffPattern.findFirst({ where: { id: p.data.id, tenantId: t } });
  if (!row) return fail(404, NOT_FOUND);
  if (!row.isActive) return fail(400, "Reactivate this pattern before making it the default.");
  const prev = await prisma.weeklyOffPattern.findFirst({ where: { tenantId: t, isDefault: true }, select: { id: true, name: true } });
  await prisma.$transaction([
    prisma.weeklyOffPattern.updateMany({ where: { tenantId: t, isDefault: true }, data: { isDefault: false } }),
    prisma.weeklyOffPattern.update({ where: { id: row.id }, data: { isDefault: true } }),
  ]);
  await writeAudit(ctx, "weeklyOff.setDefault", "WeeklyOffPattern", row.id, { before: { default: prev?.name ?? null }, after: { default: row.name } });
  return ok({ id: row.id }, `${row.name} is now the default for new joiners and new plans.`);
}

export async function setWeeklyOffActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(idActive, input);
  if (!p.ok) return p;
  const row = await prisma.weeklyOffPattern.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
  if (!row) return fail(404, NOT_FOUND);
  if (!p.data.active && row.isDefault) return fail(400, "This is the default pattern. Make another one the default first.");
  await prisma.weeklyOffPattern.update({ where: { id: row.id }, data: { isActive: p.data.active } });
  await writeAudit(ctx, p.data.active ? "weeklyOff.activate" : "weeklyOff.deactivate", "WeeklyOffPattern", row.id, { before: { isActive: row.isActive }, after: { isActive: p.data.active } });
  return ok({ id: row.id }, p.data.active ? `${row.name} is active again.` : `${row.name} deactivated.`);
}

export async function deleteWeeklyOffPattern(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const t = ctx.tenant.id;
  const row = await prisma.weeklyOffPattern.findFirst({ where: { id: p.data.id, tenantId: t } });
  if (!row) return fail(404, NOT_FOUND);
  if (row.isDefault) return fail(400, "This is the default pattern. Make another one the default first.");
  const used = await prisma.employeeShiftPlan.count({ where: { tenantId: t, weeklyOffPatternId: row.id } });
  if (used) return fail(409, `${row.name} is used on shift plans, so it can't be deleted. Deactivate it instead.`);
  try {
    await prisma.weeklyOffPattern.delete({ where: { id: row.id } });
  } catch (e) {
    return prismaFailure(e, "weekly-off pattern");
  }
  await writeAudit(ctx, "weeklyOff.delete", "WeeklyOffPattern", row.id, { before: { name: row.name, rule: row.rule, halfDayOffs: row.halfDayOffs } });
  return ok({ id: row.id }, `${row.name} deleted.`);
}

// ─── Rotations ─────────────────────────────────────────────────────────────

const rotationSchema = z.object({
  name: zReq("a name", 80),
  cycleDays: zInt("cycle length", 1, 56),
  /** One entry per day of the cycle: a shift id, or "WO" for weekly off. */
  steps: z.preprocess((v) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []), z.array(z.string().max(40))),
});

export type RotationRow = {
  id: string;
  name: string;
  cycleDays: number;
  steps: RotationStep[];
  summary: string;
  isActive: boolean;
  people: number;
  inUse: boolean;
};

export async function listRotations(ctx: AppContext): Promise<RotationRow[]> {
  const t = ctx.tenant.id;
  const [rows, shifts, current, ever] = await Promise.all([
    prisma.shiftRotation.findMany({ where: { tenantId: t }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.shift.findMany({ where: { tenantId: t }, select: { id: true, code: true } }),
    prisma.employeeShiftPlan.groupBy({ by: ["rotationId"], where: { ...openTodayWhere(t), rotationId: { not: null } }, _count: { _all: true } }),
    prisma.employeeShiftPlan.groupBy({ by: ["rotationId"], where: { tenantId: t, rotationId: { not: null } }, _count: { _all: true } }),
  ]);
  const code = new Map(shifts.map((s) => [s.id, s.code]));
  const people = new Map(current.map((r) => [r.rotationId, r._count._all]));
  const used = new Set(ever.map((r) => r.rotationId));
  return rows.map((r) => {
    const steps = parseRotationSteps(r.steps, r.cycleDays);
    return { id: r.id, name: r.name, cycleDays: r.cycleDays, steps, summary: summariseSteps(steps, code), isActive: r.isActive, people: people.get(r.id) ?? 0, inUse: used.has(r.id) };
  });
}

/** "6 × SITE, 1 × WO" (runs in order). */
export function summariseSteps(steps: RotationStep[], code: Map<string, string>): string {
  const runs: { label: string; n: number }[] = [];
  for (const s of steps) {
    const label = s.weeklyOff ? "WO" : (code.get(s.shiftId ?? "") ?? "?");
    const last = runs[runs.length - 1];
    if (last && last.label === label) last.n++;
    else runs.push({ label, n: 1 });
  }
  return runs.map((r) => `${r.n} × ${r.label}`).join(", ");
}

export async function saveRotation(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const id = typeof (input as { id?: unknown })?.id === "string" ? String((input as { id: string }).id) : "";
  const p = parse(rotationSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const t = ctx.tenant.id;
  if (v.steps.length !== v.cycleDays) return withErrors({ steps: "Set a shift or weekly off for every day of the cycle" });
  const ids = [...new Set(v.steps.filter((s) => s !== "WO"))];
  if (!ids.length) return withErrors({ steps: "Add at least one working day" });
  const found = await prisma.shift.findMany({ where: { tenantId: t, id: { in: ids }, deletedAt: null }, select: { id: true, isActive: true } });
  if (found.length !== ids.length) return withErrors({ steps: "One of the shifts no longer exists. Pick again." });
  const current = id ? await prisma.shiftRotation.findFirst({ where: { id, tenantId: t } }) : null;
  if (id && !current) return fail(404, NOT_FOUND);
  // Inactive shifts may stay where they already were, but can't be newly added.
  const before = current ? new Set(parseRotationSteps(current.steps, current.cycleDays).map((s) => s.shiftId)) : new Set<string | null | undefined>();
  if (found.some((s) => !s.isActive && !before.has(s.id))) return withErrors({ steps: "Inactive shifts can't be added to a rotation" });
  const steps: RotationStep[] = v.steps.map((s, day) => (s === "WO" ? { day, weeklyOff: true } : { day, shiftId: s }));
  const data = { name: v.name, cycleDays: v.cycleDays, steps: steps as unknown as Prisma.InputJsonValue };
  try {
    if (!current) {
      const row = await prisma.shiftRotation.create({ data: { ...data, tenantId: t } });
      await writeAudit(ctx, "rotation.create", "ShiftRotation", row.id, { after: { name: v.name, cycleDays: v.cycleDays, steps } });
      return ok({ id: row.id }, `${v.name} added.`);
    }
    await prisma.shiftRotation.update({ where: { id: current.id }, data });
    await writeAudit(ctx, "rotation.update", "ShiftRotation", current.id, {
      before: { name: current.name, cycleDays: current.cycleDays, steps: current.steps },
      after: { name: v.name, cycleDays: v.cycleDays, steps },
    });
    const q = await queueForRulesEdit(t, { rotationId: current.id }, "rotation.update");
    if (q.days) await recomputeSoon(t);
    return ok({ id: current.id }, `${v.name} saved.${recalculatingNote(q)}`);
  } catch (e) {
    return prismaFailure(e, "rotation");
  }
}

export async function setRotationActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(idActive, input);
  if (!p.ok) return p;
  const row = await prisma.shiftRotation.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
  if (!row) return fail(404, NOT_FOUND);
  await prisma.shiftRotation.update({ where: { id: row.id }, data: { isActive: p.data.active } });
  await writeAudit(ctx, p.data.active ? "rotation.activate" : "rotation.deactivate", "ShiftRotation", row.id, { before: { isActive: row.isActive }, after: { isActive: p.data.active } });
  return ok({ id: row.id }, p.data.active ? `${row.name} is active again.` : `${row.name} deactivated. People already on it keep it until you assign another.`);
}

export async function deleteRotation(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const t = ctx.tenant.id;
  const row = await prisma.shiftRotation.findFirst({ where: { id: p.data.id, tenantId: t } });
  if (!row) return fail(404, NOT_FOUND);
  const used = await prisma.employeeShiftPlan.count({ where: { tenantId: t, rotationId: row.id } });
  if (used) return fail(409, `${row.name} is used on shift plans, so it can't be deleted. Deactivate it instead.`);
  try {
    await prisma.shiftRotation.delete({ where: { id: row.id } });
  } catch (e) {
    return prismaFailure(e, "rotation");
  }
  await writeAudit(ctx, "rotation.delete", "ShiftRotation", row.id, { before: { name: row.name, cycleDays: row.cycleDays, steps: row.steps } });
  return ok({ id: row.id }, `${row.name} deleted.`);
}
