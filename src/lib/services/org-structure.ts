// Branches & sites, departments (tree) and designations (spec §4.2, §4.3).
import { z } from "zod";
import type { BranchType } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { PATTERNS, STATE_BY_CODE } from "@/lib/constants/india";
import { geofencesByOwner } from "@/lib/attendance/geofences";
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
  zOptCode,
  zInt,
  zOpt,
  zOptId,
  zOptNum,
  zRefId,
  zReq,
  type Result,
} from "./org-common";

const idOnly = z.object({ id: z.string().min(1) });
const idActive = z.object({ id: z.string().min(1), active: zBool });

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

async function headcountBy(ctx: AppContext, by: "branchId" | "departmentId" | "designationId") {
  const rows = await prisma.employee.groupBy({
    by: [by],
    where: { tenantId: ctx.tenant.id, status: { in: ACTIVE_STATUSES } },
    _count: true,
  });
  const m = new Map<string, number>();
  for (const r of rows) {
    const key = (r as unknown as Record<string, string | null>)[by];
    if (key) m.set(key, r._count);
  }
  return m;
}

// ─── Branches & sites ──────────────────────────────────────────────────────

export const BRANCH_TYPE_LABEL: Record<BranchType, string> = {
  OFFICE: "Office",
  FACTORY: "Factory",
  PROJECT_SITE: "Project site",
  WAREHOUSE: "Warehouse",
};

export const branchSchema = z
  .object({
    code: zCode("a branch code"),
    name: zReq("the branch name", 120),
    type: z.enum(["OFFICE", "FACTORY", "PROJECT_SITE", "WAREHOUSE"], { error: "Pick a type" }),
    legalEntityId: z.string({ error: "Pick a legal entity" }).min(1, "Pick a legal entity"),
    addressLine1: zOpt(200),
    addressLine2: zOpt(200),
    city: zOpt(80),
    stateCode: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
      z.string({ error: "Pick a state" }).refine((s) => !!STATE_BY_CODE[s], "Pick a state"),
    ),
    pincode: zOptId(PATTERNS.pincode, "PIN code is 6 digits and can't start with 0"),
    // Map pin only. Punch locations are Geofence rows (src/lib/attendance/geofences.ts);
    // geofenceRadiusM is no longer edited or used.
    latitude: zOptNum("latitude", -90, 90),
    longitude: zOptNum("longitude", -180, 180),
    attendanceSource: z.enum(["BIOMETRIC", "MOBILE", "BOTH"], { error: "Pick how people here mark attendance" }).default("BIOMETRIC"),
    geofenceOutside: z.enum(["BLOCK", "FLAG"], { error: "Pick what happens outside the punch locations" }).default("BLOCK"),
    selfieRequired: zBool.optional(),
    isActive: zBool.optional(),
  })
  .superRefine((v, c) => {
    if ((v.latitude === null) !== (v.longitude === null)) {
      c.addIssue({ code: "custom", path: [v.latitude === null ? "latitude" : "longitude"], message: "Enter both latitude and longitude, or neither" });
    }
  });

export async function listBranches(ctx: AppContext) {
  const [rows, counts, fences] = await Promise.all([
    prisma.branch.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      include: { legalEntity: { select: { id: true, name: true } }, _count: { select: { projects: true } } },
    }),
    headcountBy(ctx, "branchId"),
    geofencesByOwner(ctx, "branch"),
  ]);
  // geofenceRadiusM is legacy: punch locations live in Geofence rows now.
  return rows.map((row) => {
    const { geofenceRadiusM, ...r } = row;
    void geofenceRadiusM;
    return { ...r, employeeCount: counts.get(r.id) ?? 0, geofences: fences.get(r.id) ?? [] };
  });
}

async function checkBranchRefs(ctx: AppContext, legalEntityId: string, code: string, selfId?: string) {
  const le = await prisma.legalEntity.findFirst({ where: { id: legalEntityId, tenantId: ctx.tenant.id } });
  if (!le) return fail(400, "Pick a legal entity", { legalEntityId: ["Pick a legal entity"] });
  const dupe = await prisma.branch.findFirst({ where: { tenantId: ctx.tenant.id, code, NOT: selfId ? { id: selfId } : undefined } });
  if (dupe) return fail(409, `${dupe.name} already uses the code ${code}.`, { code: ["Already used by another branch"] });
  return null;
}

export async function createBranch(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(branchSchema, input);
  if (!p.ok) return p;
  const { isActive, ...v } = p.data;
  const bad = await checkBranchRefs(ctx, v.legalEntityId, v.code);
  if (bad) return bad;
  try {
    const b = await prisma.branch.create({ data: { ...v, selfieRequired: v.selfieRequired ?? true, isActive: isActive ?? true, tenantId: ctx.tenant.id } });
    await writeAudit(ctx, "org.branch.create", "Branch", b.id, { after: v });
    return ok({ id: b.id }, `${b.name} added.`);
  } catch (e) {
    return prismaFailure(e, "branch");
  }
}

export async function updateBranch(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const id = String((input as { id?: unknown })?.id ?? "");
  const current = await prisma.branch.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!current) return fail(404, NOT_FOUND);
  const p = parse(branchSchema, input);
  if (!p.ok) return p;
  const { isActive, ...v } = p.data;
  const bad = await checkBranchRefs(ctx, v.legalEntityId, v.code, id);
  if (bad) return bad;
  if (isActive === false && current.isActive) {
    const blocked = await branchDeactivateBlock(ctx, id);
    if (blocked) return blocked;
  }
  const data = { ...v, ...(isActive === undefined ? {} : { isActive }) };
  const d = diff(current as unknown as Record<string, unknown>, data);
  if (!d.changed) return ok({ id }, "No changes to save.");
  try {
    await prisma.branch.update({ where: { id }, data });
  } catch (e) {
    return prismaFailure(e, "branch");
  }
  await writeAudit(ctx, "org.branch.update", "Branch", id, { before: d.before, after: d.after });
  return ok({ id }, `${v.name} saved.`);
}

async function branchDeactivateBlock(ctx: AppContext, id: string) {
  const n = await prisma.employee.count({ where: { tenantId: ctx.tenant.id, branchId: id, status: { in: ACTIVE_STATUSES } } });
  return n ? fail(409, `${plural(n, "active employee")} work here. Transfer them to another branch before deactivating it.`) : null;
}

export async function setBranchActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idActive, input);
  if (!p.ok) return p;
  const b = await prisma.branch.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
  if (!b) return fail(404, NOT_FOUND);
  if (!p.data.active) {
    const blocked = await branchDeactivateBlock(ctx, b.id);
    if (blocked) return blocked;
  }
  await prisma.branch.update({ where: { id: b.id }, data: { isActive: p.data.active } });
  await writeAudit(ctx, p.data.active ? "org.branch.reactivate" : "org.branch.deactivate", "Branch", b.id, {
    before: { isActive: b.isActive },
    after: { isActive: p.data.active },
  });
  return ok({ id: b.id }, p.data.active ? `${b.name} reactivated.` : `${b.name} deactivated.`);
}

export async function deleteBranch(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const b = await prisma.branch.findFirst({
    where: { id: p.data.id, tenantId: ctx.tenant.id },
    include: { _count: { select: { employees: true, projects: true, jobs: true } } },
  });
  if (!b) return fail(404, NOT_FOUND);
  if (b._count.employees + b._count.projects + b._count.jobs > 0) {
    return fail(409, `${b.name} is used by employees or projects, so it can't be deleted. Deactivate it instead.`);
  }
  try {
    await prisma.branch.delete({ where: { id: b.id } });
  } catch (e) {
    return prismaFailure(e, "branch");
  }
  await writeAudit(ctx, "org.branch.delete", "Branch", b.id, { before: { code: b.code, name: b.name } });
  return ok({ id: b.id }, `${b.name} deleted.`);
}

// ─── Departments ───────────────────────────────────────────────────────────

export const departmentSchema = z.object({
  code: zCode("a department code"),
  name: zReq("the department name", 120),
  description: zOpt(300),
  parentId: zRefId,
  headId: zRefId,
  costCentreId: zRefId,
  isActive: zBool.optional(),
});

export type DepartmentRow = Awaited<ReturnType<typeof listDepartments>>[number];

/** Departments in tree order (parents before children) with depth and headcounts. */
export async function listDepartments(ctx: AppContext) {
  const [rows, counts] = await Promise.all([
    prisma.department.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: { name: "asc" },
      include: {
        head: { select: { id: true, fullName: true, code: true, status: true } },
        costCentre: { select: { id: true, code: true, name: true } },
      },
    }),
    headcountBy(ctx, "departmentId"),
  ]);
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<string | null, typeof rows>();
  for (const r of rows) {
    const key = r.parentId && ids.has(r.parentId) ? r.parentId : null;
    children.set(key, [...(children.get(key) ?? []), r]);
  }
  type Out = (typeof rows)[number] & { depth: number; childCount: number; headcount: number; totalHeadcount: number; ancestors: string[] };
  const out: Out[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number, ancestors: string[]): number => {
    let total = 0;
    for (const r of children.get(parent) ?? []) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const node: Out = { ...r, depth, childCount: (children.get(r.id) ?? []).length, headcount: counts.get(r.id) ?? 0, totalHeadcount: 0, ancestors };
      out.push(node);
      node.totalHeadcount = node.headcount + walk(r.id, depth + 1, [...ancestors, r.id]);
      total += node.totalHeadcount;
    }
    return total;
  };
  walk(null, 0, []);
  // Anything left over sits in a broken loop; show it at the top level.
  for (const r of rows) if (!seen.has(r.id)) out.push({ ...r, depth: 0, childCount: 0, headcount: counts.get(r.id) ?? 0, totalHeadcount: counts.get(r.id) ?? 0, ancestors: [] });
  return out;
}

/** True when `parentId` is `id` itself or sits anywhere below `id`. */
export function isOwnAncestor(all: { id: string; parentId: string | null }[], id: string, parentId: string | null): boolean {
  if (!parentId) return false;
  const parentOf = new Map(all.map((d) => [d.id, d.parentId]));
  let cur: string | null | undefined = parentId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    if (cur === id) return true;
    seen.add(cur);
    cur = parentOf.get(cur);
  }
  return false;
}

async function checkDepartment(ctx: AppContext, v: z.output<typeof departmentSchema>, selfId?: string) {
  const T = ctx.tenant.id;
  const errors: Record<string, string[]> = {};
  const [dupeCode, all, head, cc] = await Promise.all([
    prisma.department.findFirst({ where: { tenantId: T, code: v.code, NOT: selfId ? { id: selfId } : undefined } }),
    prisma.department.findMany({ where: { tenantId: T }, select: { id: true, parentId: true, name: true, isActive: true } }),
    v.headId ? prisma.employee.findFirst({ where: { id: v.headId, tenantId: T, status: { in: ACTIVE_STATUSES } } }) : null,
    v.costCentreId ? prisma.costCentre.findFirst({ where: { id: v.costCentreId, tenantId: T } }) : null,
  ]);
  if (dupeCode) errors.code = [`Already used by ${dupeCode.name}`];
  if (v.parentId) {
    const parent = all.find((d) => d.id === v.parentId);
    if (!parent) errors.parentId = ["Pick a parent department from the list"];
    else if (selfId && isOwnAncestor(all, selfId, v.parentId)) errors.parentId = ["A department can't sit under itself or one of its own sub-departments"];
    else if (!parent.isActive && v.isActive !== false) errors.parentId = ["That department is inactive. Pick an active parent"];
  }
  const sibling = all.find(
    (d) => d.id !== selfId && (d.parentId ?? null) === (v.parentId ?? null) && d.name.trim().toLowerCase() === v.name.toLowerCase(),
  );
  if (sibling) errors.name = ["Another department with this name already sits at this level"];
  if (v.headId && !head) errors.headId = ["Pick an active employee"];
  if (v.costCentreId && !cc) errors.costCentreId = ["Pick a cost centre from the list"];
  if (Object.keys(errors).length) return fail(400, Object.values(errors)[0][0], errors);
  return null;
}

async function departmentDeactivateBlock(ctx: AppContext, id: string, name: string) {
  const [emps, kids] = await Promise.all([
    prisma.employee.count({ where: { tenantId: ctx.tenant.id, departmentId: id, status: { in: ACTIVE_STATUSES } } }),
    prisma.department.count({ where: { tenantId: ctx.tenant.id, parentId: id, isActive: true } }),
  ]);
  if (emps || kids) {
    const bits = [emps ? plural(emps, "active employee") : null, kids ? plural(kids, "active sub-department") : null].filter(Boolean).join(" and ");
    return fail(409, `${name} still has ${bits}. Move or deactivate them first.`);
  }
  return null;
}

export async function createDepartment(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(departmentSchema, input);
  if (!p.ok) return p;
  const bad = await checkDepartment(ctx, p.data);
  if (bad) return bad;
  const { isActive, ...v } = p.data;
  try {
    const d = await prisma.department.create({ data: { ...v, isActive: isActive ?? true, tenantId: ctx.tenant.id } });
    await writeAudit(ctx, "org.department.create", "Department", d.id, { after: v });
    return ok({ id: d.id }, `${d.name} added.`);
  } catch (e) {
    return prismaFailure(e, "department");
  }
}

export async function updateDepartment(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const id = String((input as { id?: unknown })?.id ?? "");
  const current = await prisma.department.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!current) return fail(404, NOT_FOUND);
  const p = parse(departmentSchema, input);
  if (!p.ok) return p;
  const bad = await checkDepartment(ctx, p.data, id);
  if (bad) return bad;
  const { isActive, ...v } = p.data;
  if (isActive === false && current.isActive) {
    const blocked = await departmentDeactivateBlock(ctx, id, current.name);
    if (blocked) return blocked;
  }
  const data = { ...v, ...(isActive === undefined ? {} : { isActive }) };
  const d = diff(current as unknown as Record<string, unknown>, data);
  if (!d.changed) return ok({ id }, "No changes to save.");
  try {
    await prisma.department.update({ where: { id }, data });
  } catch (e) {
    return prismaFailure(e, "department");
  }
  await writeAudit(ctx, "org.department.update", "Department", id, { before: d.before, after: d.after });
  return ok({ id }, `${v.name} saved.`);
}

export async function setDepartmentActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idActive, input);
  if (!p.ok) return p;
  const dep = await prisma.department.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id }, include: { parent: true } });
  if (!dep) return fail(404, NOT_FOUND);
  if (!p.data.active) {
    const blocked = await departmentDeactivateBlock(ctx, dep.id, dep.name);
    if (blocked) return blocked;
  } else if (dep.parent && !dep.parent.isActive) {
    return fail(409, `${dep.parent.name} is inactive. Reactivate it first, or move ${dep.name} under another department.`);
  }
  await prisma.department.update({ where: { id: dep.id }, data: { isActive: p.data.active } });
  await writeAudit(ctx, p.data.active ? "org.department.reactivate" : "org.department.deactivate", "Department", dep.id, {
    before: { isActive: dep.isActive },
    after: { isActive: p.data.active },
  });
  return ok({ id: dep.id }, p.data.active ? `${dep.name} reactivated.` : `${dep.name} deactivated.`);
}

export async function deleteDepartment(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const dep = await prisma.department.findFirst({
    where: { id: p.data.id, tenantId: ctx.tenant.id },
    include: { _count: { select: { employees: true, jobs: true, children: true } } },
  });
  if (!dep) return fail(404, NOT_FOUND);
  if (dep._count.children) return fail(409, `${dep.name} has sub-departments. Move or delete them first.`);
  if (dep._count.employees + dep._count.jobs > 0) return fail(409, `${dep.name} is used on employee records, so it can't be deleted. Deactivate it instead.`);
  try {
    await prisma.department.delete({ where: { id: dep.id } });
  } catch (e) {
    return prismaFailure(e, "department");
  }
  await writeAudit(ctx, "org.department.delete", "Department", dep.id, { before: { code: dep.code, name: dep.name } });
  return ok({ id: dep.id }, `${dep.name} deleted.`);
}

// ─── Designations ──────────────────────────────────────────────────────────

export const designationSchema = z.object({
  name: zReq("the designation name", 120),
  code: zOptCode(),
  level: zInt("level", 1, 20),
  defaultGradeId: zRefId,
  isActive: zBool.optional(),
});

export async function listDesignations(ctx: AppContext) {
  const [rows, counts] = await Promise.all([
    prisma.designation.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: [{ level: "asc" }, { name: "asc" }],
      include: { defaultGrade: { select: { id: true, name: true } } },
    }),
    headcountBy(ctx, "designationId"),
  ]);
  return rows.map((r) => ({ ...r, headcount: counts.get(r.id) ?? 0 }));
}

async function checkDesignation(ctx: AppContext, v: z.output<typeof designationSchema>, selfId?: string) {
  const T = ctx.tenant.id;
  const not = selfId ? { id: selfId } : undefined;
  const [byName, byCode, grade] = await Promise.all([
    prisma.designation.findFirst({ where: { tenantId: T, name: { equals: v.name, mode: "insensitive" }, NOT: not } }),
    v.code ? prisma.designation.findFirst({ where: { tenantId: T, code: v.code, isActive: true, NOT: not } }) : null,
    v.defaultGradeId ? prisma.grade.findFirst({ where: { id: v.defaultGradeId, tenantId: T } }) : null,
  ]);
  const errors: Record<string, string[]> = {};
  if (byName) errors.name = ["Another designation already has this name"];
  if (byCode) errors.code = [`Already used by ${byCode.name}`];
  if (v.defaultGradeId && !grade) errors.defaultGradeId = ["Pick a grade from the list"];
  if (Object.keys(errors).length) return fail(400, Object.values(errors)[0][0], errors);
  return null;
}

async function designationDeactivateBlock(ctx: AppContext, id: string, name: string) {
  const n = await prisma.employee.count({ where: { tenantId: ctx.tenant.id, designationId: id, status: { in: ACTIVE_STATUSES } } });
  return n ? fail(409, `${plural(n, "active employee")} hold the designation ${name}. Change their designation first.`) : null;
}

export async function createDesignation(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(designationSchema, input);
  if (!p.ok) return p;
  const bad = await checkDesignation(ctx, p.data);
  if (bad) return bad;
  const { isActive, ...v } = p.data;
  try {
    const d = await prisma.designation.create({ data: { ...v, isActive: isActive ?? true, tenantId: ctx.tenant.id } });
    await writeAudit(ctx, "org.designation.create", "Designation", d.id, { after: v });
    return ok({ id: d.id }, `${d.name} added.`);
  } catch (e) {
    return prismaFailure(e, "designation");
  }
}

export async function updateDesignation(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const id = String((input as { id?: unknown })?.id ?? "");
  const current = await prisma.designation.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!current) return fail(404, NOT_FOUND);
  const p = parse(designationSchema, input);
  if (!p.ok) return p;
  const bad = await checkDesignation(ctx, p.data, id);
  if (bad) return bad;
  const { isActive, ...v } = p.data;
  if (isActive === false && current.isActive) {
    const blocked = await designationDeactivateBlock(ctx, id, current.name);
    if (blocked) return blocked;
  }
  const data = { ...v, ...(isActive === undefined ? {} : { isActive }) };
  const d = diff(current as unknown as Record<string, unknown>, data);
  if (!d.changed) return ok({ id }, "No changes to save.");
  try {
    await prisma.designation.update({ where: { id }, data });
  } catch (e) {
    return prismaFailure(e, "designation");
  }
  await writeAudit(ctx, "org.designation.update", "Designation", id, { before: d.before, after: d.after });
  return ok({ id }, `${v.name} saved.`);
}

export async function setDesignationActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idActive, input);
  if (!p.ok) return p;
  const d = await prisma.designation.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
  if (!d) return fail(404, NOT_FOUND);
  if (!p.data.active) {
    const blocked = await designationDeactivateBlock(ctx, d.id, d.name);
    if (blocked) return blocked;
  }
  await prisma.designation.update({ where: { id: d.id }, data: { isActive: p.data.active } });
  await writeAudit(ctx, p.data.active ? "org.designation.reactivate" : "org.designation.deactivate", "Designation", d.id, {
    before: { isActive: d.isActive },
    after: { isActive: p.data.active },
  });
  return ok({ id: d.id }, p.data.active ? `${d.name} reactivated.` : `${d.name} deactivated.`);
}

export async function deleteDesignation(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const d = await prisma.designation.findFirst({
    where: { id: p.data.id, tenantId: ctx.tenant.id },
    include: { _count: { select: { employees: true, jobs: true } } },
  });
  if (!d) return fail(404, NOT_FOUND);
  if (d._count.employees + d._count.jobs > 0) return fail(409, `${d.name} is used on employee records, so it can't be deleted. Deactivate it instead.`);
  try {
    await prisma.designation.delete({ where: { id: d.id } });
  } catch (e) {
    return prismaFailure(e, "designation");
  }
  await writeAudit(ctx, "org.designation.delete", "Designation", d.id, { before: { name: d.name, level: d.level } });
  return ok({ id: d.id }, `${d.name} deleted.`);
}
