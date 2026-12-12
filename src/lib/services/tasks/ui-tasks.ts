// Small server-side helpers for the Tasks screens (My tasks, task detail,
// assign). They read only; every write still goes through tasks.ts so scope
// checks, history and notifications stay in one place. Server-only.
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { ACTIVE, activePeople, assignableIds, assignsCompanyWide, canAssign, peopleByIds, type PersonLite } from "./people";
import { recentAssignees } from "./tasks";

/** A person as the pickers show them (plain JSON, safe to pass to the client). */
export type PersonOption = {
  id: string;
  name: string;
  code: string;
  photoUrl: string | null;
  designation: string | null;
  department: string | null;
  branch: string | null;
};

export type PeopleGroup = { key: string; label: string; ids: string[] };

export const toOption = (p: PersonLite): PersonOption => ({
  id: p.id,
  name: p.name,
  code: p.code,
  photoUrl: p.photoUrl,
  designation: p.designation,
  department: p.department,
  branch: p.branch,
});

/** Above this many people the picker searches on the server instead of sending everyone. */
const LOCAL_LIMIT = 400;

/** "Assign task" button and screen: MD, or anyone with people below them. */
export function mayAssign(ctx: AppContext): boolean {
  return can(ctx.roles, "tasks.assign") && canAssign(ctx);
}

/**
 * Everything the people picker needs: the list (or a starter list when the
 * scope is company-wide and large), recent chips and group chips.
 */
export async function assignPeople(ctx: AppContext, preselectId?: string | null) {
  const allowed = await assignableIds(ctx);
  const recentIds = (await recentAssignees(ctx, 6)).filter((id) => allowed.has(id));
  const searchRemote = allowed.size > LOCAL_LIMIT;
  const direct = [...(ctx.actor.directIds ?? new Set<string>())].filter((id) => allowed.has(id));

  let people: PersonLite[];
  if (!searchRemote) {
    people = allowed.size ? await activePeople(ctx.tenant.id, { ids: [...allowed] }) : [];
  } else {
    const ids = new Set([...direct, ...recentIds, ...(preselectId && allowed.has(preselectId) ? [preselectId] : [])]);
    people = ids.size ? await activePeople(ctx.tenant.id, { ids: [...ids] }) : [];
  }

  // Group chips: whole team (direct reports), then departments and sites with 2+ people.
  const groups: PeopleGroup[] = [];
  const teamPool = searchRemote ? people.filter((p) => direct.includes(p.id)) : people;
  if (direct.length > 1) groups.push({ key: "team", label: "Whole team", ids: direct });
  if (!searchRemote && people.length > direct.length && people.length > 1 && people.length <= 200) {
    groups.push({ key: "everyone", label: assignsCompanyWide(ctx) ? "Everyone" : "Everyone below me", ids: people.map((p) => p.id) });
  }
  const byDept = new Map<string, { label: string; ids: string[] }>();
  const bySite = new Map<string, { label: string; ids: string[] }>();
  for (const p of teamPool) {
    if (p.departmentId && p.department) {
      const g = byDept.get(p.departmentId) ?? { label: p.department, ids: [] };
      g.ids.push(p.id);
      byDept.set(p.departmentId, g);
    }
    if (p.branchId && p.branch) {
      const g = bySite.get(p.branchId) ?? { label: p.branch, ids: [] };
      g.ids.push(p.id);
      bySite.set(p.branchId, g);
    }
  }
  const distinct = (m: Map<string, { label: string; ids: string[] }>) => m.size > 1;
  if (distinct(byDept)) for (const [k, g] of byDept) if (g.ids.length > 1) groups.push({ key: `dept:${k}`, label: `Department: ${g.label}`, ids: g.ids });
  if (distinct(bySite)) for (const [k, g] of bySite) if (g.ids.length > 1) groups.push({ key: `site:${k}`, label: `Site: ${g.label}`, ids: g.ids });

  const preselect = preselectId && allowed.has(preselectId) ? preselectId : null;
  return {
    people: people.map(toOption),
    recentIds,
    groups: groups.slice(0, 8),
    total: allowed.size,
    searchRemote,
    preselectId: preselect,
    companyWide: assignsCompanyWide(ctx),
  };
}

/** Server search over the people the actor may assign to (name or code). */
export async function searchAssignable(ctx: AppContext, q: string, limit = 20): Promise<PersonOption[]> {
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const allowed = await assignableIds(ctx);
  if (!allowed.size) return [];
  const rows = await prisma.employee.findMany({
    where: {
      tenantId: ctx.tenant.id,
      status: { in: [...ACTIVE] },
      OR: [
        { fullName: { contains: term, mode: "insensitive" } },
        { preferredName: { contains: term, mode: "insensitive" } },
        { code: { contains: term, mode: "insensitive" } },
      ],
    },
    select: { id: true },
    orderBy: { fullName: "asc" },
    take: 200,
  });
  const ids = rows.map((r) => r.id).filter((id) => allowed.has(id)).slice(0, limit);
  const map = await peopleByIds(ctx.tenant.id, ids);
  return ids.map((id) => map.get(id)).filter((p): p is PersonLite => !!p).map(toOption);
}

/** Last project this assigner used for each assignee (spec §7.1 default). */
export async function lastProjectByAssignee(ctx: AppContext): Promise<Record<string, string>> {
  if (!ctx.employee) return {};
  const rows = await prisma.task.findMany({
    where: { tenantId: ctx.tenant.id, assignedByEmployeeId: ctx.employee.id, projectId: { not: null }, origin: { in: ["ASSIGNED", "RECURRING"] } },
    select: { assigneeEmployeeId: true, projectId: true },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const out: Record<string, string> = {};
  for (const r of rows) if (r.projectId && !out[r.assigneeEmployeeId]) out[r.assigneeEmployeeId] = r.projectId;
  return out;
}

/**
 * Marks tasks as seen by their assignee. Starting or finishing a task from the
 * list counts as opening it, so it leaves the "New" section.
 */
export async function markSeen(ctx: AppContext, ids: string[]) {
  if (!ctx.employee || !ids.length) return 0;
  const r = await prisma.task.updateMany({
    where: { tenantId: ctx.tenant.id, id: { in: ids.slice(0, 500) }, assigneeEmployeeId: ctx.employee.id, seenAt: null },
    data: { seenAt: new Date() },
  });
  return r.count;
}

/** Whether the employee has a reporting manager (proposals need one). */
export async function hasManager(ctx: AppContext): Promise<boolean> {
  if (!ctx.employee) return false;
  const e = await prisma.employee.findUnique({ where: { id: ctx.employee.id }, select: { reportingManagerId: true } });
  return !!e?.reportingManagerId;
}
