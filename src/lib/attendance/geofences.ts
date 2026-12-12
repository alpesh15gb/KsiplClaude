// Geofences (punch locations) for branches and project sites (spec 14.2.4).
// A fence belongs to exactly one branch or one project. Same (ctx, input) ->
// Result pattern as the org services, so the org server actions can call it.
import "server-only";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { NOT_FOUND, denied, diff, fail, ok, parse, writeAudit, zBool, zInt, zReq, type Result } from "@/lib/services/org-common";

export type GeofenceView = { id: string; name: string; lat: number; lng: number; radiusM: number; isActive: boolean; assignedCount: number };

const fenceSelect = {
  id: true,
  name: true,
  lat: true,
  lng: true,
  radiusM: true,
  isActive: true,
  _count: { select: { assignedEmployees: { where: { validTo: null } } } },
} satisfies Prisma.GeofenceSelect;

export function toGeofenceView(f: Prisma.GeofenceGetPayload<{ select: typeof fenceSelect }>): GeofenceView {
  return { id: f.id, name: f.name, lat: Number(f.lat), lng: Number(f.lng), radiusM: f.radiusM, isActive: f.isActive, assignedCount: f._count.assignedEmployees };
}

/** Fences grouped by owner id, for the branch and project lists. */
export async function geofencesByOwner(ctx: AppContext, kind: "branch" | "project") {
  const rows = await prisma.geofence.findMany({
    where: { tenantId: ctx.tenant.id, ...(kind === "branch" ? { branchId: { not: null } } : { projectId: { not: null } }) },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    select: { ...fenceSelect, branchId: true, projectId: true },
  });
  const m = new Map<string, GeofenceView[]>();
  for (const r of rows) {
    const key = (kind === "branch" ? r.branchId : r.projectId)!;
    m.set(key, [...(m.get(key) ?? []), toGeofenceView(r)]);
  }
  return m;
}

const coord = (label: string, min: number, max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" ? (v.trim() === "" ? undefined : Number(v.trim())) : v),
    z.number({ error: `Enter the ${label}` }).min(min, `Enter a ${label} between ${min} and ${max}`).max(max, `Enter a ${label} between ${min} and ${max}`),
  );

const geofenceSchema = z.object({
  id: z.string().optional(),
  branchId: z.string().optional().nullable(),
  projectId: z.string().optional().nullable(),
  name: zReq("a name for this location", 120),
  lat: coord("latitude", -90, 90),
  lng: coord("longitude", -180, 180),
  radiusM: zInt("radius", 25, 5000),
  isActive: zBool.optional(),
});

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export async function saveGeofence(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(geofenceSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const T = ctx.tenant.id;
  const data = { name: v.name, lat: round6(v.lat), lng: round6(v.lng), radiusM: v.radiusM, isActive: v.isActive ?? true };

  if (v.id) {
    const cur = await prisma.geofence.findFirst({ where: { id: v.id, tenantId: T } });
    if (!cur) return fail(404, NOT_FOUND);
    const d = diff({ name: cur.name, lat: Number(cur.lat), lng: Number(cur.lng), radiusM: cur.radiusM, isActive: cur.isActive }, data);
    if (!d.changed) return ok({ id: cur.id }, "No changes to save.");
    await prisma.geofence.update({ where: { id: cur.id }, data });
    await writeAudit(ctx, "attendance.geofence.update", "Geofence", cur.id, { before: d.before, after: d.after });
    return ok({ id: cur.id }, `${data.name} saved.`);
  }

  if (!!v.branchId === !!v.projectId) return fail(400, "A punch location belongs to one branch or one project.");
  if (v.branchId && !(await prisma.branch.findFirst({ where: { id: v.branchId, tenantId: T }, select: { id: true } }))) return fail(404, NOT_FOUND);
  if (v.projectId && !(await prisma.project.findFirst({ where: { id: v.projectId, tenantId: T }, select: { id: true } }))) return fail(404, NOT_FOUND);
  const f = await prisma.geofence.create({ data: { ...data, tenantId: T, branchId: v.branchId ?? null, projectId: v.projectId ?? null, createdById: ctx.user.id } });
  await writeAudit(ctx, "attendance.geofence.create", "Geofence", f.id, { after: { ...data, branchId: f.branchId, projectId: f.projectId } });
  return ok({ id: f.id }, `${f.name} added.`);
}

/** Delete only when nobody is assigned to it and no phone punch refers to it; otherwise turn it off. */
export async function deleteGeofence(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const id = String((input as { id?: unknown })?.id ?? "");
  const f = await prisma.geofence.findFirst({ where: { id, tenantId: ctx.tenant.id }, include: { _count: { select: { assignedEmployees: true } } } });
  if (!f) return fail(404, NOT_FOUND);
  const punches = await prisma.mobilePunchDetail.count({ where: { tenantId: ctx.tenant.id, geofenceId: f.id } });
  if (f._count.assignedEmployees || punches) {
    return fail(409, `${f.name} has ${punches ? "phone punches" : "people assigned"} on record, so it can't be deleted. Turn it off instead.`);
  }
  await prisma.geofence.delete({ where: { id: f.id } });
  await writeAudit(ctx, "attendance.geofence.delete", "Geofence", f.id, { before: { name: f.name, lat: Number(f.lat), lng: Number(f.lng), radiusM: f.radiusM, branchId: f.branchId, projectId: f.projectId } });
  return ok({ id: f.id }, `${f.name} deleted.`);
}

export type GeofenceOption = { id: string; name: string; radiusM: number; group: string; groupKind: "branch" | "project"; isActive: boolean };

/** Every fence, grouped by branch / project name, for the employee "assigned locations" picker. */
export async function geofenceOptions(tenantId: string): Promise<GeofenceOption[]> {
  const rows = await prisma.geofence.findMany({
    where: { tenantId },
    select: { id: true, name: true, radiusM: true, isActive: true, branch: { select: { name: true } }, project: { select: { name: true } } },
    orderBy: [{ name: "asc" }],
  });
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      radiusM: r.radiusM,
      isActive: r.isActive,
      group: r.branch?.name ?? (r.project ? `Project: ${r.project.name}` : "Other"),
      groupKind: (r.branch ? "branch" : "project") as "branch" | "project",
    }))
    .sort((a, b) => (a.groupKind === b.groupKind ? a.group.localeCompare(b.group) || a.name.localeCompare(b.name) : a.groupKind === "branch" ? -1 : 1));
}
