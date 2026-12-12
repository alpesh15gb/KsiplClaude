// Master data: grades, cost centres, projects (+ members), employment types
// and exit reasons (spec §4.3). Rule for all masters: delete only when no
// record uses the row; otherwise deactivate (projects are closed instead).
import { z } from "zod";
import type { ExitCategory, GratuityRule, ProjectStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { geofencesByOwner } from "@/lib/attendance/geofences";
import type { AppContext } from "@/lib/auth/session";
import {
  ACTIVE_STATUSES,
  NOT_FOUND,
  denied,
  diff,
  fail,
  ok,
  parse,
  prismaFailure,
  writeAudit,
  zBool,
  zCode,
  zInt,
  zOpt,
  zOptDate,
  zOptNum,
  zRefId,
  zReq,
  type Result,
} from "./org-common";

const idOnly = z.object({ id: z.string().min(1) });
const idActive = z.object({ id: z.string().min(1), active: zBool });

/* eslint-disable @typescript-eslint/no-explicit-any */
type Delegate = {
  findFirst(args: any): Promise<any>;
  create(args: any): Promise<any>;
  update(args: any): Promise<any>;
  delete(args: any): Promise<any>;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

type MasterConfig<S extends z.ZodType> = {
  entity: string; // AuditLog entityType, e.g. "Grade"
  key: string; // audit action prefix, e.g. "grade"
  noun: string; // "grade" in messages
  model: () => Delegate;
  schema: S;
  label: (row: Record<string, unknown>) => string;
  /** Extra checks (duplicates, references). Return a failure or null. */
  check?: (ctx: AppContext, v: z.output<S>, selfId?: string) => Promise<ReturnType<typeof fail> | null>;
  toData?: (v: z.output<S>) => Record<string, unknown>;
  /** How many records use this row (blocks delete). */
  usage: (ctx: AppContext, id: string) => Promise<number>;
  /** Optional block on deactivation. */
  deactivateBlock?: (ctx: AppContext, row: Record<string, unknown>) => Promise<ReturnType<typeof fail> | null>;
};

function master<S extends z.ZodType>(cfg: MasterConfig<S>) {
  const toData = (v: z.output<S>) => (cfg.toData ? cfg.toData(v) : (v as Record<string, unknown>));
  return {
    async create(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
      const no = denied(ctx, "org.manage");
      if (no) return no;
      const p = parse(cfg.schema, input);
      if (!p.ok) return p;
      const bad = await cfg.check?.(ctx, p.data);
      if (bad) return bad;
      const data = toData(p.data);
      try {
        const row = await cfg.model().create({ data: { ...data, tenantId: ctx.tenant.id } });
        await writeAudit(ctx, `org.${cfg.key}.create`, cfg.entity, row.id, { after: data });
        return ok({ id: row.id as string }, `${cfg.label(row)} added.`);
      } catch (e) {
        return prismaFailure(e, cfg.noun);
      }
    },
    async update(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
      const no = denied(ctx, "org.manage");
      if (no) return no;
      const id = String((input as { id?: unknown })?.id ?? "");
      const current = await cfg.model().findFirst({ where: { id, tenantId: ctx.tenant.id } });
      if (!current) return fail(404, NOT_FOUND);
      const p = parse(cfg.schema, input);
      if (!p.ok) return p;
      const bad = await cfg.check?.(ctx, p.data, id);
      if (bad) return bad;
      const data = toData(p.data);
      if (data.isActive === false && current.isActive && cfg.deactivateBlock) {
        const blocked = await cfg.deactivateBlock(ctx, current);
        if (blocked) return blocked;
      }
      const d = diff(current, data);
      if (!d.changed) return ok({ id }, "No changes to save.");
      try {
        const row = await cfg.model().update({ where: { id }, data });
        await writeAudit(ctx, `org.${cfg.key}.update`, cfg.entity, id, { before: d.before, after: d.after });
        return ok({ id }, `${cfg.label(row)} saved.`);
      } catch (e) {
        return prismaFailure(e, cfg.noun);
      }
    },
    async setActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
      const no = denied(ctx, "org.manage");
      if (no) return no;
      const p = parse(idActive, input);
      if (!p.ok) return p;
      const row = await cfg.model().findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
      if (!row) return fail(404, NOT_FOUND);
      if (!p.data.active && cfg.deactivateBlock) {
        const blocked = await cfg.deactivateBlock(ctx, row);
        if (blocked) return blocked;
      }
      await cfg.model().update({ where: { id: row.id }, data: { isActive: p.data.active } });
      await writeAudit(ctx, `org.${cfg.key}.${p.data.active ? "reactivate" : "deactivate"}`, cfg.entity, row.id, {
        before: { isActive: row.isActive },
        after: { isActive: p.data.active },
      });
      return ok({ id: row.id }, `${cfg.label(row)} ${p.data.active ? "reactivated" : "deactivated"}.`);
    },
    async remove(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
      const no = denied(ctx, "org.manage");
      if (no) return no;
      const p = parse(idOnly, input);
      if (!p.ok) return p;
      const row = await cfg.model().findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
      if (!row) return fail(404, NOT_FOUND);
      const used = await cfg.usage(ctx, row.id);
      if (used > 0) return fail(409, `${cfg.label(row)} is in use, so it can't be deleted. Deactivate it instead.`);
      try {
        await cfg.model().delete({ where: { id: row.id } });
      } catch (e) {
        return prismaFailure(e, cfg.noun);
      }
      await writeAudit(ctx, `org.${cfg.key}.delete`, cfg.entity, row.id, { before: row });
      return ok({ id: row.id }, `${cfg.label(row)} deleted.`);
    },
  };
}

const sum = (...n: number[]) => n.reduce((a, b) => a + b, 0);

// ─── Grades ────────────────────────────────────────────────────────────────

export const gradeSchema = z
  .object({
    name: zReq("the grade name", 40),
    rank: zInt("rank", 1, 99),
    ctcMinRupees: zOptNum("minimum CTC", 0, 1_00_00_00_000),
    ctcMaxRupees: zOptNum("maximum CTC", 0, 1_00_00_00_000),
    isActive: zBool.optional(),
  })
  .superRefine((v, c) => {
    if (v.ctcMinRupees !== null && v.ctcMaxRupees !== null && v.ctcMinRupees > v.ctcMaxRupees) {
      c.addIssue({ code: "custom", path: ["ctcMaxRupees"], message: "Maximum CTC should be more than the minimum" });
    }
  });

const grades = master({
  entity: "Grade",
  key: "grade",
  noun: "grade",
  model: () => prisma.grade,
  schema: gradeSchema,
  label: (r) => `Grade ${r.name}`,
  toData: ({ ctcMinRupees, ctcMaxRupees, ...v }) => ({
    ...v,
    ctcMinPaise: ctcMinRupees === null ? null : BigInt(Math.round(ctcMinRupees * 100)),
    ctcMaxPaise: ctcMaxRupees === null ? null : BigInt(Math.round(ctcMaxRupees * 100)),
  }),
  check: async (ctx, v, selfId) => {
    const dupe = await prisma.grade.findFirst({ where: { tenantId: ctx.tenant.id, name: { equals: v.name, mode: "insensitive" }, NOT: selfId ? { id: selfId } : undefined } });
    return dupe ? fail(409, "Another grade already has this name.", { name: ["Already used"] }) : null;
  },
  usage: async (ctx, id) => {
    const T = ctx.tenant.id;
    return sum(
      await prisma.designation.count({ where: { tenantId: T, defaultGradeId: id } }),
      await prisma.employee.count({ where: { tenantId: T, gradeId: id } }),
      await prisma.employeeJob.count({ where: { tenantId: T, gradeId: id } }),
    );
  },
});
export const createGrade = grades.create;
export const updateGrade = grades.update;
export const setGradeActive = grades.setActive;
export const deleteGrade = grades.remove;

export async function listGrades(ctx: AppContext) {
  const T = ctx.tenant.id;
  const [rows, emp] = await Promise.all([
    prisma.grade.findMany({ where: { tenantId: T }, orderBy: [{ rank: "asc" }, { name: "asc" }], include: { _count: { select: { designations: true } } } }),
    prisma.employee.groupBy({ by: ["gradeId"], where: { tenantId: T, status: { in: ACTIVE_STATUSES } }, _count: true }),
  ]);
  const m = new Map(emp.map((e) => [e.gradeId, e._count]));
  return rows.map(({ ctcMinPaise, ctcMaxPaise, ...r }) => ({
    ...r,
    ctcMinRupees: ctcMinPaise === null ? null : Number(ctcMinPaise) / 100,
    ctcMaxRupees: ctcMaxPaise === null ? null : Number(ctcMaxPaise) / 100,
    headcount: m.get(r.id) ?? 0,
  }));
}

// ─── Cost centres ──────────────────────────────────────────────────────────

export const costCentreSchema = z.object({
  code: zCode("a cost centre code"),
  name: zReq("the cost centre name", 120),
  legalEntityId: z.string({ error: "Pick a legal entity" }).min(1, "Pick a legal entity"),
  isActive: zBool.optional(),
});

const costCentres = master({
  entity: "CostCentre",
  key: "costCentre",
  noun: "cost centre",
  model: () => prisma.costCentre,
  schema: costCentreSchema,
  label: (r) => `${r.name}`,
  check: async (ctx, v, selfId) => {
    const T = ctx.tenant.id;
    const [le, dupe] = await Promise.all([
      prisma.legalEntity.findFirst({ where: { id: v.legalEntityId, tenantId: T } }),
      prisma.costCentre.findFirst({ where: { tenantId: T, code: v.code, NOT: selfId ? { id: selfId } : undefined } }),
    ]);
    if (!le) return fail(400, "Pick a legal entity", { legalEntityId: ["Pick a legal entity"] });
    if (dupe) return fail(409, `${dupe.name} already uses the code ${v.code}.`, { code: ["Already used by another cost centre"] });
    return null;
  },
  usage: async (ctx, id) => {
    const T = ctx.tenant.id;
    return sum(
      await prisma.department.count({ where: { tenantId: T, costCentreId: id } }),
      await prisma.project.count({ where: { tenantId: T, costCentreId: id } }),
      await prisma.employee.count({ where: { tenantId: T, costCentreId: id } }),
      await prisma.employeeJob.count({ where: { tenantId: T, costCentreId: id } }),
    );
  },
});
export const createCostCentre = costCentres.create;
export const updateCostCentre = costCentres.update;
export const setCostCentreActive = costCentres.setActive;
export const deleteCostCentre = costCentres.remove;

export async function listCostCentres(ctx: AppContext) {
  const T = ctx.tenant.id;
  const [rows, emp] = await Promise.all([
    prisma.costCentre.findMany({
      where: { tenantId: T },
      orderBy: [{ isActive: "desc" }, { code: "asc" }],
      include: { legalEntity: { select: { id: true, name: true } }, _count: { select: { departments: true, projects: true } } },
    }),
    prisma.employee.groupBy({ by: ["costCentreId"], where: { tenantId: T, status: { in: ACTIVE_STATUSES } }, _count: true }),
  ]);
  const m = new Map(emp.map((e) => [e.costCentreId, e._count]));
  return rows.map((r) => ({ ...r, headcount: m.get(r.id) ?? 0 }));
}

// ─── Employment types ──────────────────────────────────────────────────────

export const GRATUITY_LABEL: Record<GratuityRule, string> = {
  STANDARD: "Standard (after 5 years)",
  FIXED_TERM_PRO_RATA: "Pro rata after 1 year (fixed-term)",
  NONE: "Not eligible",
};

export const employmentTypeSchema = z.object({
  code: zCode("a code"),
  name: zReq("the name", 60),
  defaultProbationMonths: zInt("probation months", 0, 24),
  noticeDays: zInt("notice days", 0, 180),
  probationNoticeDays: zInt("notice days during probation", 0, 180),
  endDateRequired: zBool,
  gratuityRule: z.enum(["STANDARD", "FIXED_TERM_PRO_RATA", "NONE"], { error: "Pick a gratuity rule" }),
  pfDefault: zBool,
  esiDefault: zBool,
  isActive: zBool.optional(),
});

const employmentTypes = master({
  entity: "EmploymentType",
  key: "employmentType",
  noun: "employment type",
  model: () => prisma.employmentType,
  schema: employmentTypeSchema,
  label: (r) => `${r.name}`,
  check: async (ctx, v, selfId) => {
    const dupe = await prisma.employmentType.findFirst({ where: { tenantId: ctx.tenant.id, code: v.code, NOT: selfId ? { id: selfId } : undefined } });
    return dupe ? fail(409, `${dupe.name} already uses the code ${v.code}.`, { code: ["Already used"] }) : null;
  },
  usage: async (ctx, id) => {
    const T = ctx.tenant.id;
    return sum(
      await prisma.employee.count({ where: { tenantId: T, employmentTypeId: id } }),
      await prisma.employeeJob.count({ where: { tenantId: T, employmentTypeId: id } }),
    );
  },
  deactivateBlock: async (ctx, row) => {
    const n = await prisma.employee.count({ where: { tenantId: ctx.tenant.id, employmentTypeId: String(row.id), status: { in: ACTIVE_STATUSES } } });
    return n ? fail(409, `${n} active employee${n === 1 ? " is" : "s are"} on ${row.name}. Change their employment type first.`) : null;
  },
});
export const createEmploymentType = employmentTypes.create;
export const updateEmploymentType = employmentTypes.update;
export const setEmploymentTypeActive = employmentTypes.setActive;
export const deleteEmploymentType = employmentTypes.remove;

export async function listEmploymentTypes(ctx: AppContext) {
  const T = ctx.tenant.id;
  const [rows, emp] = await Promise.all([
    prisma.employmentType.findMany({ where: { tenantId: T }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.employee.groupBy({ by: ["employmentTypeId"], where: { tenantId: T, status: { in: ACTIVE_STATUSES } }, _count: true }),
  ]);
  const m = new Map(emp.map((e) => [e.employmentTypeId, e._count]));
  return rows.map((r) => ({ ...r, headcount: m.get(r.id) ?? 0 }));
}

// ─── Exit reasons ──────────────────────────────────────────────────────────

export const EXIT_CATEGORY_LABEL: Record<ExitCategory, string> = {
  VOLUNTARY: "Voluntary",
  INVOLUNTARY: "Involuntary",
  OTHER: "Other",
};

export const exitReasonSchema = z.object({
  name: zReq("the reason", 80),
  category: z.enum(["VOLUNTARY", "INVOLUNTARY", "OTHER"], { error: "Pick a category" }),
  regrettable: zBool,
  isActive: zBool.optional(),
});

const exitReasons = master({
  entity: "ExitReason",
  key: "exitReason",
  noun: "exit reason",
  model: () => prisma.exitReason,
  schema: exitReasonSchema,
  label: (r) => `"${r.name}"`,
  check: async (ctx, v, selfId) => {
    const dupe = await prisma.exitReason.findFirst({ where: { tenantId: ctx.tenant.id, name: { equals: v.name, mode: "insensitive" }, NOT: selfId ? { id: selfId } : undefined } });
    return dupe ? fail(409, "This exit reason already exists.", { name: ["Already exists"] }) : null;
  },
  // No module stores exits yet; the database still refuses a delete if one does later.
  usage: async () => 0,
});
export const createExitReason = exitReasons.create;
export const updateExitReason = exitReasons.update;
export const setExitReasonActive = exitReasons.setActive;
export const deleteExitReason = exitReasons.remove;

export async function listExitReasons(ctx: AppContext) {
  return prisma.exitReason.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: [{ isActive: "desc" }, { category: "asc" }, { name: "asc" }] });
}

// ─── Projects & sites ──────────────────────────────────────────────────────

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  PLANNED: "Planned",
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  CLOSED: "Closed",
};

export const projectSchema = z
  .object({
    code: zCode("a project code"),
    name: zReq("the project name", 160),
    clientName: zOpt(160),
    branchId: zRefId,
    managerEmployeeId: zRefId,
    costCentreId: zRefId,
    startDate: zOptDate("start date"),
    endDate: zOptDate("end date"),
    status: z.enum(["PLANNED", "ACTIVE", "ON_HOLD", "CLOSED"], { error: "Pick a status" }),
  })
  .superRefine((v, c) => {
    if (v.startDate && v.endDate && v.endDate < v.startDate) c.addIssue({ code: "custom", path: ["endDate"], message: "End date can't be before the start date" });
  });

async function checkProject(ctx: AppContext, v: z.output<typeof projectSchema>, selfId?: string) {
  const T = ctx.tenant.id;
  const [dupe, branch, mgr, cc] = await Promise.all([
    prisma.project.findFirst({ where: { tenantId: T, code: v.code, NOT: selfId ? { id: selfId } : undefined } }),
    v.branchId ? prisma.branch.findFirst({ where: { id: v.branchId, tenantId: T } }) : null,
    v.managerEmployeeId ? prisma.employee.findFirst({ where: { id: v.managerEmployeeId, tenantId: T, status: { in: ACTIVE_STATUSES } } }) : null,
    v.costCentreId ? prisma.costCentre.findFirst({ where: { id: v.costCentreId, tenantId: T } }) : null,
  ]);
  const errors: Record<string, string[]> = {};
  if (dupe) errors.code = [`Already used by ${dupe.name}`];
  if (v.branchId && !branch) errors.branchId = ["Pick a branch or site from the list"];
  if (v.managerEmployeeId && !mgr) errors.managerEmployeeId = ["Pick an active employee"];
  if (v.costCentreId && !cc) errors.costCentreId = ["Pick a cost centre from the list"];
  if (Object.keys(errors).length) return fail(400, Object.values(errors)[0][0], errors);
  return null;
}

export async function listProjects(ctx: AppContext) {
  const rows = await prisma.project.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: [{ status: "asc" }, { name: "asc" }],
    include: {
      branch: { select: { id: true, name: true } },
      manager: { select: { id: true, fullName: true, code: true } },
      costCentre: { select: { id: true, code: true, name: true } },
      members: {
        orderBy: [{ toDate: { sort: "asc", nulls: "first" } }, { fromDate: "desc" }],
        include: { employee: { select: { id: true, fullName: true, code: true, status: true, designation: { select: { name: true } } } } },
      },
    },
  });
  const today = todayUtc();
  // Punch locations (geofences) of each project site, for phone punching.
  const fences = await geofencesByOwner(ctx, "project");
  return rows.map((r) => ({ ...r, currentMemberCount: r.members.filter((m) => !m.toDate || m.toDate >= today).length, geofences: fences.get(r.id) ?? [] }));
}

export async function createProject(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(projectSchema, input);
  if (!p.ok) return p;
  const bad = await checkProject(ctx, p.data);
  if (bad) return bad;
  try {
    const pr = await prisma.project.create({ data: { ...p.data, tenantId: ctx.tenant.id } });
    await writeAudit(ctx, "org.project.create", "Project", pr.id, { after: p.data });
    return ok({ id: pr.id }, `${pr.name} added.`);
  } catch (e) {
    return prismaFailure(e, "project");
  }
}

export async function updateProject(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const id = String((input as { id?: unknown })?.id ?? "");
  const current = await prisma.project.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!current) return fail(404, NOT_FOUND);
  const p = parse(projectSchema, input);
  if (!p.ok) return p;
  const bad = await checkProject(ctx, p.data, id);
  if (bad) return bad;
  const d = diff(current as unknown as Record<string, unknown>, p.data);
  if (!d.changed) return ok({ id }, "No changes to save.");
  try {
    await prisma.project.update({ where: { id }, data: p.data });
  } catch (e) {
    return prismaFailure(e, "project");
  }
  await writeAudit(ctx, "org.project.update", "Project", id, { before: d.before, after: d.after });
  return ok({ id }, `${p.data.name} saved.`);
}

/** Projects have no active flag: "deactivate" closes the project, reopening sets it active. */
export async function setProjectClosed(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(z.object({ id: z.string().min(1), closed: zBool }), input);
  if (!p.ok) return p;
  const pr = await prisma.project.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
  if (!pr) return fail(404, NOT_FOUND);
  const status: ProjectStatus = p.data.closed ? "CLOSED" : "ACTIVE";
  const data: { status: ProjectStatus; endDate?: Date } = { status };
  if (p.data.closed && !pr.endDate) data.endDate = todayUtc();
  await prisma.project.update({ where: { id: pr.id }, data });
  await writeAudit(ctx, p.data.closed ? "org.project.close" : "org.project.reopen", "Project", pr.id, {
    before: { status: pr.status, endDate: pr.endDate },
    after: data,
  });
  return ok({ id: pr.id }, p.data.closed ? `${pr.name} closed.` : `${pr.name} reopened.`);
}

export async function deleteProject(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const pr = await prisma.project.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id }, include: { _count: { select: { members: true } } } });
  if (!pr) return fail(404, NOT_FOUND);
  if (pr._count.members) return fail(409, `${pr.name} has team members on record, so it can't be deleted. Close it instead.`);
  try {
    await prisma.project.delete({ where: { id: pr.id } });
  } catch (e) {
    // Tasks or timesheets booked to it (other modules) block the delete.
    return prismaFailure(e, "project");
  }
  await writeAudit(ctx, "org.project.delete", "Project", pr.id, { before: { code: pr.code, name: pr.name } });
  return ok({ id: pr.id }, `${pr.name} deleted.`);
}

function todayUtc() {
  const n = new Date(Date.now() + 5.5 * 3600 * 1000); // IST calendar day
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
}

export const projectMemberSchema = z.object({
  projectId: z.string().min(1),
  employeeId: z.string({ error: "Pick an employee" }).min(1, "Pick an employee"),
  fromDate: zOptDate("from date"),
});

/** Tagging someone to a project never changes their reporting line (spec §4.2). */
export async function addProjectMember(ctx: AppContext, input: unknown): Promise<Result<{ projectId: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(projectMemberSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const [pr, emp] = await Promise.all([
    prisma.project.findFirst({ where: { id: p.data.projectId, tenantId: T } }),
    prisma.employee.findFirst({ where: { id: p.data.employeeId, tenantId: T, status: { in: ACTIVE_STATUSES } } }),
  ]);
  if (!pr) return fail(404, NOT_FOUND);
  if (!emp) return fail(400, "Pick an active employee", { employeeId: ["Pick an active employee"] });
  const fromDate = p.data.fromDate ?? todayUtc();
  const open = await prisma.projectMember.findFirst({
    where: { projectId: pr.id, employeeId: emp.id, OR: [{ toDate: null }, { toDate: { gte: fromDate } }] },
  });
  if (open) return fail(409, `${emp.fullName} is already on ${pr.name}.`, { employeeId: ["Already on this project"] });
  try {
    await prisma.projectMember.create({ data: { projectId: pr.id, employeeId: emp.id, fromDate } });
  } catch (e) {
    return prismaFailure(e, "project member");
  }
  await writeAudit(ctx, "org.project.member.add", "Project", pr.id, { after: { employeeId: emp.id, fromDate } });
  return ok({ projectId: pr.id }, `${emp.fullName} added to ${pr.name}.`);
}

const memberKey = z.object({ projectId: z.string().min(1), employeeId: z.string().min(1), fromDate: zOptDate("from date") });

/** Ends a membership today (keeps history). */
export async function endProjectMember(ctx: AppContext, input: unknown): Promise<Result<{ projectId: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(memberKey, input);
  if (!p.ok) return p;
  const pr = await prisma.project.findFirst({ where: { id: p.data.projectId, tenantId: ctx.tenant.id } });
  if (!pr || !p.data.fromDate) return fail(404, NOT_FOUND);
  const key = { projectId: pr.id, employeeId: p.data.employeeId, fromDate: p.data.fromDate };
  const m = await prisma.projectMember.findUnique({ where: { projectId_employeeId_fromDate: key }, include: { employee: { select: { fullName: true } } } });
  if (!m) return fail(404, NOT_FOUND);
  const today = todayUtc();
  const toDate = m.fromDate > today ? m.fromDate : today;
  await prisma.projectMember.update({ where: { projectId_employeeId_fromDate: key }, data: { toDate } });
  await writeAudit(ctx, "org.project.member.end", "Project", pr.id, { before: { employeeId: m.employeeId, toDate: m.toDate }, after: { employeeId: m.employeeId, toDate } });
  return ok({ projectId: pr.id }, `${m.employee.fullName} taken off ${pr.name}.`);
}

/** Removes a membership row entered by mistake. */
export async function removeProjectMember(ctx: AppContext, input: unknown): Promise<Result<{ projectId: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(memberKey, input);
  if (!p.ok) return p;
  const pr = await prisma.project.findFirst({ where: { id: p.data.projectId, tenantId: ctx.tenant.id } });
  if (!pr || !p.data.fromDate) return fail(404, NOT_FOUND);
  const key = { projectId: pr.id, employeeId: p.data.employeeId, fromDate: p.data.fromDate };
  try {
    await prisma.projectMember.delete({ where: { projectId_employeeId_fromDate: key } });
  } catch (e) {
    return prismaFailure(e, "project member");
  }
  await writeAudit(ctx, "org.project.member.remove", "Project", pr.id, { before: key });
  return ok({ projectId: pr.id }, "Removed from the project.");
}
