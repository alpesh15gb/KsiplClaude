// Org chart (reporting forest / department forest) and masters for pickers.
import "server-only";
import { prisma } from "@/lib/db";
import { buildForest, type TreeNode } from "@/lib/hierarchy";
import type { DepartmentNode, Masters, OrgChartResponse, OrgNode } from "@/shared/schemas";
import { ACTIVE_STATUSES, displayName, personSelect, toPerson } from "./people";

const byLevelThenName = (a: { level: number; name: string }, b: { level: number; name: string }) =>
  a.level - b.level || a.name.localeCompare(b.name);

/** Levels sent by default: from the top, and under a rootId. */
export const ORG_DEFAULT_DEPTH = 3;
export const ORG_SUBTREE_DEPTH = 2;

/**
 * Reporting forest. Cut at `depth` levels (default 3 from the top) so a
 * 2,500-person company doesn't arrive in one payload; with `rootId`, that
 * person's node and `depth` levels below it (default 2). depth "all" = everything.
 * A node whose children are fewer than directReportsCount has more to fetch.
 */
export async function reportingChart(
  tenantId: string,
  opts: { rootId?: string | null; depth?: number | "all" } = {},
): Promise<OrgChartResponse | null> {
  const rows = await prisma.employee.findMany({
    where: { tenantId, status: { in: ACTIVE_STATUSES } },
    select: {
      id: true,
      code: true,
      fullName: true,
      preferredName: true,
      photoUrl: true,
      reportingManagerId: true,
      designation: { select: { id: true, name: true, level: true } },
      department: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
    },
  });
  type Row = (typeof rows)[number] & { managerId: string | null };
  const forest = buildForest<Row>(rows.map((r) => ({ ...r, managerId: r.reportingManagerId })));
  const sortKey = (n: Row) => ({ level: n.designation?.level ?? 99, name: n.fullName });
  const toNode = (n: TreeNode<Row>, seen: Set<string> = new Set()): OrgNode => {
    seen.add(n.id);
    const children = [...n.children]
      .filter((c) => !seen.has(c.id))
      .sort((a, b) => byLevelThenName(sortKey(a), sortKey(b)))
      .map((c) => toNode(c, seen));
    return {
      id: n.id,
      code: n.code,
      fullName: n.fullName,
      displayName: displayName(n),
      photoUrl: n.photoUrl,
      designation: n.designation ? { id: n.designation.id, name: n.designation.name } : null,
      department: n.department,
      branch: n.branch,
      managerId: n.managerId,
      directReportsCount: children.length,
      totalCount: children.reduce((sum, c) => sum + 1 + c.totalCount, 0),
      children,
    };
  };
  const seen = new Set<string>();
  const full = forest.sort((a, b) => byLevelThenName(sortKey(a), sortKey(b))).map((r) => toNode(r, seen));

  let roots = full;
  if (opts.rootId) {
    const find = (list: OrgNode[]): OrgNode | null => {
      for (const n of list) {
        if (n.id === opts.rootId) return n;
        const hit = find(n.children);
        if (hit) return hit;
      }
      return null;
    };
    const node = find(full);
    if (!node) return null;
    roots = [node];
  }
  const depth = opts.depth === "all" ? null : (opts.depth ?? (opts.rootId ? ORG_SUBTREE_DEPTH + 1 : ORG_DEFAULT_DEPTH));
  const cut = (n: OrgNode, level: number): OrgNode => ({ ...n, children: depth !== null && level >= depth - 1 ? [] : n.children.map((c) => cut(c, level + 1)) });
  return {
    view: "reporting",
    total: rows.length,
    rootId: opts.rootId ?? null,
    depth,
    roots: roots.map((r) => cut(r, 0)),
  };
}

export async function departmentChart(tenantId: string): Promise<OrgChartResponse> {
  const [depts, people] = await Promise.all([
    prisma.department.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, code: true, name: true, parentId: true, head: { select: { ...personSelect, status: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.employee.findMany({
      where: { tenantId, status: { in: ACTIVE_STATUSES }, departmentId: { not: null } },
      select: { ...personSelect, departmentId: true, designation: { select: { name: true, level: true } } },
    }),
  ]);
  const members = new Map<string, typeof people>();
  for (const p of people) {
    const list = members.get(p.departmentId!) ?? [];
    list.push(p);
    members.set(p.departmentId!, list);
  }
  const ids = new Set(depts.map((d) => d.id));
  const forest = buildForest(depts.map((d) => ({ ...d, managerId: d.parentId && ids.has(d.parentId) ? d.parentId : null })));
  const toNode = (d: (typeof forest)[number]): DepartmentNode => {
    const list = (members.get(d.id) ?? []).sort((a, b) =>
      byLevelThenName({ level: a.designation?.level ?? 99, name: a.fullName }, { level: b.designation?.level ?? 99, name: b.fullName }),
    );
    return {
      id: d.id,
      code: d.code,
      name: d.name,
      parentId: d.managerId,
      head: d.head && ACTIVE_STATUSES.includes(d.head.status) ? toPerson(d.head) : null,
      headcount: list.length,
      members: list.map(toPerson),
      children: d.children.map(toNode),
    };
  };
  return { view: "department", total: people.length, roots: forest.map(toNode) };
}

export async function loadMasters(tenantId: string): Promise<Masters> {
  const where = { tenantId, isActive: true };
  const [departments, designations, branches, legalEntities, employmentTypes, grades] = await Promise.all([
    prisma.department.findMany({ where, select: { id: true, name: true, code: true, parentId: true }, orderBy: { name: "asc" } }),
    prisma.designation.findMany({ where, select: { id: true, name: true, code: true }, orderBy: [{ level: "asc" }, { name: "asc" }] }),
    prisma.branch.findMany({ where, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
    prisma.legalEntity.findMany({ where, select: { id: true, name: true }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] }),
    prisma.employmentType.findMany({ where, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
    prisma.grade.findMany({ where, select: { id: true, name: true }, orderBy: { rank: "asc" } }),
  ]);
  return {
    departments,
    designations,
    branches,
    legalEntities: legalEntities.map((l) => ({ ...l, code: null })),
    employmentTypes,
    grades: grades.map((g) => ({ ...g, code: null })),
  };
}
