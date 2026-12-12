"use server";

import { AuthError, assertPermission } from "@/lib/auth/session";
import { getDepartmentMembers, getOrgPath, getOrgSubtree, searchOrgPeople, type HierarchyResult } from "@/lib/services/hierarchy-service";
import type { AppContext } from "@/lib/auth/session";

// Read-only helpers for the lazily loaded org chart.
async function read<T>(fn: (ctx: AppContext) => Promise<HierarchyResult<T>>): Promise<HierarchyResult<T>> {
  try {
    return await fn(await assertPermission("orgchart.view"));
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("org chart action failed", e);
    return { ok: false, status: 400, error: "Couldn't load that part of the chart. Please try again." };
  }
}

export async function orgChildrenAction(rootId: string) {
  return read((ctx) => getOrgSubtree(ctx, { rootId, depth: 2 }));
}

export async function orgPathAction(id: string) {
  return read((ctx) => getOrgPath(ctx, { id }));
}

export async function orgSearchAction(q: string) {
  return read((ctx) => searchOrgPeople(ctx, { q }));
}

export async function deptMembersAction(departmentId: string) {
  return read((ctx) => getDepartmentMembers(ctx, { departmentId }));
}
