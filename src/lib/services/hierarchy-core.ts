// Pure, client-safe helpers and shared types for the reporting hierarchy
// (spec §3.6–3.8). No DB or Next.js imports, so both the service and client
// components (change-manager drawer, org chart) can use them.
//
// Nothing here knows about levels like "MD" or "Supervisor": any active
// person can report to any other active person, at any depth.
import type { EmployeeStatus, LineChangeStatus, LineType } from "@prisma/client";
import { getManagerChain, getReportingTree, type Edge } from "@/lib/hierarchy";

/** People who are part of the live hierarchy (can have and be managers). */
export const CURRENT_STATUSES: EmployeeStatus[] = ["ACTIVE", "ON_NOTICE", "INVITED"];
/** People shown on the org chart (brief: active and on notice only). */
export const CHART_STATUSES: EmployeeStatus[] = ["ACTIVE", "ON_NOTICE"];

export function isCurrent(status: EmployeeStatus | string | null | undefined): boolean {
  return !!status && (CURRENT_STATUSES as string[]).includes(status);
}

export const LINE_TYPE_LABEL: Record<LineType, string> = {
  REPORTING: "Reporting manager",
  DOTTED: "Dotted-line manager",
};

export const LINE_STATUS_LABEL: Record<LineChangeStatus, string> = {
  SCHEDULED: "Scheduled",
  APPLIED: "Applied",
  CANCELLED: "Cancelled",
  UNDONE: "Undone",
};

export const EMPLOYEE_STATUS_LABEL: Record<EmployeeStatus, string> = {
  DRAFT: "Draft",
  INVITED: "Invited",
  ACTIVE: "Active",
  ON_NOTICE: "On notice",
  EXITED: "Exited",
};

// ─── Dates (calendar dates, IST) ───────────────────────────────────────────

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/** Today's calendar date in IST as "YYYY-MM-DD". */
export function todayIST(now: Date = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" -> Date at UTC midnight (how @db.Date columns are stored). */
export function dateOnly(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(s: string, days: number): string {
  const d = dateOnly(s);
  d.setUTCDate(d.getUTCDate() + days);
  return isoDate(d);
}

/**
 * Earliest effective date HR may pick. Spec §3.6 allows backdating to the
 * start of the current unlocked payroll month; until payroll exposes its
 * lock state we use the 1st of the current month (IST).
 */
export function earliestBackdate(now: Date = new Date()): string {
  return todayIST(now).slice(0, 8) + "01";
}

// ─── Cycle checks with a reason people can read ────────────────────────────

export type NameLookup = (id: string) => string;

/**
 * Why `candidateId` can't be `employeeId`'s reporting manager, or null if it
 * can. Example: "Deepa reports to Ravi, so Ravi can't report to Deepa."
 */
export function reportingBlockReason(edges: Edge[], employeeId: string, candidateId: string, name: NameLookup): string | null {
  if (candidateId === employeeId) return "Someone can't report to themselves.";
  if (!getReportingTree(edges, employeeId).has(candidateId)) return null;
  // Chain from the candidate up to the employee: candidate -> ... -> employee.
  const chain = getManagerChain(edges, candidateId);
  const upTo = chain.indexOf(employeeId);
  const via = upTo > 0 ? chain.slice(0, upTo) : [];
  const c = name(candidateId);
  const e = name(employeeId);
  const viaText = via.length ? ` (through ${via.map(name).join(" → ")})` : "";
  return `${c} reports to ${e}${viaText}, so ${e} can't report to ${c}.`;
}

/** Find reporting loops among edges. Each loop is listed once, as ids in order. */
export function findCycles(edges: Edge[]): string[][] {
  const managerOf = new Map(edges.map((e) => [e.id, e.managerId]));
  const state = new Map<string, 1 | 2>(); // 1 = on current path, 2 = done
  const cycles: string[][] = [];
  for (const start of managerOf.keys()) {
    if (state.has(start)) continue;
    const path: string[] = [];
    let cur: string | null | undefined = start;
    while (cur && managerOf.has(cur) && !state.has(cur)) {
      state.set(cur, 1);
      path.push(cur);
      cur = managerOf.get(cur);
    }
    if (cur && state.get(cur) === 1) {
      const idx = path.indexOf(cur);
      if (idx >= 0) cycles.push(path.slice(idx));
    }
    for (const p of path) state.set(p, 2);
  }
  return cycles;
}

/** Apply pending reporting changes (in date order) up to and including `upTo`. */
export function projectEdges(
  edges: Edge[],
  scheduled: { employeeId: string; newManagerId: string | null; effectiveFrom: string }[],
  upTo: string,
): Edge[] {
  const map = new Map(edges.map((e) => [e.id, e.managerId]));
  for (const s of [...scheduled].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))) {
    if (s.effectiveFrom > upTo) break;
    map.set(s.employeeId, s.newManagerId);
  }
  return [...map.entries()].map(([id, managerId]) => ({ id, managerId }));
}

/** Short, friendly name for sentences: preferred name, else first name. */
export function shortNameOf(fullName: string, preferredName?: string | null): string {
  return preferredName?.trim() || fullName.trim().split(/\s+/)[0] || fullName;
}

/**
 * Org forest from a flat list. Roots are people with no manager or whose
 * manager isn't in the list. Any loop (shouldn't exist) is broken so nobody
 * disappears. Children are ordered by designation level, then name.
 */
export function buildOrgForest(people: OrgPerson[]): OrgNode[] {
  const byId = new Map<string, OrgNode>();
  for (const p of people) byId.set(p.id, { ...p, directCount: 0, totalCount: 0, children: [] });
  const parentOf = (n: OrgNode) => (n.managerId && n.managerId !== n.id ? byId.get(n.managerId) : undefined);
  const roots = [...byId.values()].filter((n) => !parentOf(n));
  // Break loops: anyone not reachable from a root becomes a root.
  const reach = new Set<string>();
  const kids = new Map<string, OrgNode[]>();
  for (const n of byId.values()) {
    const p = parentOf(n);
    if (p) kids.set(p.id, [...(kids.get(p.id) ?? []), n]);
  }
  const mark = (start: OrgNode) => {
    const stack = [start];
    while (stack.length) {
      const n = stack.pop()!;
      if (reach.has(n.id)) continue;
      reach.add(n.id);
      stack.push(...(kids.get(n.id) ?? []));
    }
  };
  roots.forEach(mark);
  for (const n of byId.values()) {
    if (!reach.has(n.id)) {
      roots.push(n);
      mark(n);
    }
  }
  const rootIds = new Set(roots.map((r) => r.id));
  for (const n of byId.values()) {
    if (rootIds.has(n.id)) continue;
    parentOf(n)!.children.push(n);
  }
  const cmp = (a: OrgNode, b: OrgNode) =>
    (a.designationLevel ?? 999) - (b.designationLevel ?? 999) || a.name.localeCompare(b.name);
  const finish = (n: OrgNode, seen: Set<string>): number => {
    seen.add(n.id);
    n.children = n.children.filter((c) => !seen.has(c.id)).sort(cmp);
    n.directCount = n.children.length;
    n.totalCount = n.children.reduce((sum, c) => sum + 1 + finish(c, seen), 0);
    return n.totalCount;
  };
  const seen = new Set<string>();
  roots.sort(cmp).forEach((r) => finish(r, seen));
  return roots;
}

/** Every node in a forest, depth-first. */
export function flattenForest(forest: OrgNode[]): OrgNode[] {
  const out: OrgNode[] = [];
  const walk = (n: OrgNode) => {
    out.push(n);
    n.children.forEach(walk);
  };
  forest.forEach(walk);
  return out;
}

/** "Arjun, Meera and 3 more" */
export function joinNameList(names: string[], max = 3): string {
  if (names.length === 0) return "nobody";
  if (names.length <= max) return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

// ─── Shared shapes (serialisable, sent to client components) ───────────────

/** Directory-level info only: safe for every employee to see. */
export type OrgPerson = {
  id: string;
  name: string; // full name
  shortName: string; // preferred name if set, else first name
  photoUrl: string | null;
  designation: string | null;
  designationLevel: number | null;
  department: string | null;
  branch: string | null;
  status: EmployeeStatus;
  managerId: string | null;
  /** People this person also works with on a dotted line (their dotted-line manager). */
  dottedManager: { id: string; name: string } | null;
};

export type OrgNode = OrgPerson & {
  directCount: number;
  totalCount: number; // everyone below, any depth
  children: OrgNode[];
};

export type DeptNode = {
  id: string;
  name: string;
  code: string;
  head: { id: string; name: string; designation: string | null } | null;
  /** Members directly in this department. */
  members: { id: string; name: string; designation: string | null; photoUrl: string | null }[];
  headcount: number; // including sub-departments
  children: DeptNode[];
};

export type OrgChartData = {
  forest: OrgNode[];
  departments: DeptNode[];
  /** People on the chart with no department. */
  unassigned: DeptNode["members"];
  total: number;
  myEmployeeId: string | null;
};

export type ReportingRow = {
  id: string;
  code: string;
  name: string; // full name
  shortName: string;
  photoUrl: string | null;
  status: EmployeeStatus;
  designation: string | null;
  designationLevel: number | null;
  departmentId: string | null;
  department: string | null;
  branchId: string | null;
  branch: string | null;
  reportingManagerId: string | null;
  dottedLineManagerId: string | null;
  directCount: number;
  scheduledCount: number;
};

export type ManagerRef = { id: string; name: string; shortName: string; status: EmployeeStatus; designation: string | null };

export type ScheduledChangeRow = {
  id: string;
  employeeId: string;
  employeeName: string;
  lineType: LineType;
  oldManagerName: string | null;
  newManagerName: string | null;
  effectiveFrom: string;
  reason: string | null;
  batchId: string | null;
  createdBy: string | null;
};

export type HistoryRow = {
  id: string;
  lineType: LineType;
  status: LineChangeStatus;
  oldManagerName: string | null;
  newManagerName: string | null;
  effectiveFrom: string;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
  batchId: string | null;
};

export type ProblemKind = "NO_MANAGER" | "MANAGER_LEFT" | "MANAGER_ON_NOTICE" | "DOTTED_LEFT" | "CYCLE" | "MANAGER_MISSING";

export type HierarchyProblem = {
  kind: ProblemKind;
  severity: "danger" | "warning";
  employeeIds: string[];
  message: string;
};
