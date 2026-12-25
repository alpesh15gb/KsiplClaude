// Role-based access control (docs/spec.md §3). Pure functions only, no DB or
// Next.js imports, so every rule is unit-testable (tests/rbac.test.ts).
//
// Stored roles: MD, HR_ADMIN, PAYROLL_ADMIN, AUDITOR (UserRole rows).
// Derived roles: MANAGER (has ≥1 active direct report), EMPLOYEE (has an
// Employee record). A person's permissions are the union of all their roles.
import type { RoleKey } from "@prisma/client";
import { MODULE_DEFS, type ModulePermission } from "@/lib/modules";

export type AppRole = RoleKey | "MANAGER" | "EMPLOYEE";

/** Highest first: navigation follows the highest role held (spec §3.2). */
export const ROLE_ORDER: AppRole[] = ["MD", "HR_ADMIN", "PAYROLL_ADMIN", "AUDITOR", "MANAGER", "EMPLOYEE"];

export const ROLE_LABEL: Record<AppRole, string> = {
  MD: "Managing Director",
  HR_ADMIN: "HR Admin",
  PAYROLL_ADMIN: "Payroll Admin",
  AUDITOR: "Auditor",
  MANAGER: "Supervisor",
  EMPLOYEE: "Employee",
};

export const ROLE_DESCRIPTION: Record<AppRole, string> = {
  MD: "Sees everything, read-mostly. Final approver for payroll. Manages who is HR Admin.",
  HR_ADMIN: "People, master data, hierarchy, attendance corrections, leave policy, payroll preparation, devices.",
  PAYROLL_ADMIN: "Salary structures, payroll runs, statutory returns, bank files, tax declarations.",
  AUDITOR: "Read-only reports and audit log. Sensitive fields are masked.",
  MANAGER: "Automatic for anyone with a direct report: team attendance, approvals and work allotment.",
  EMPLOYEE: "Self-service: punches, leave, tasks, timesheets, payslips, assets.",
};

export type CorePermission =
  // Organization & setup
  | "org.view"
  | "org.manage" // company profile, legal entities, branches, departments, designations, masters
  | "org.statutory.manage" // PF/ESIC/PT/LWF/TAN registrations
  | "settings.manage"
  | "hierarchy.manage" // change reporting / dotted-line managers
  | "access.manage" // roles & access grants (MD/HR only; HR can't grant MD/HR)
  | "audit.view"
  // People
  | "directory.view"
  | "orgchart.view"
  | "employee.view.all" // full profile, company scope
  | "employee.view.team" // full profile, team scope
  | "employee.manage" // add, edit, deactivate
  // Modules (designed in sibling threads; stubs today)
  | "attendance.self"
  | "attendance.team"
  | "attendance.all"
  | "attendance.manage"
  | "devices.manage"
  | "leave.self"
  | "leave.team"
  | "leave.all"
  | "leave.manage"
  | "tasks.self"
  | "tasks.assign"
  | "tasks.viewAll"
  | "timesheet.self"
  | "timesheet.team"
  | "payroll.self"
  | "payroll.view"
  | "payroll.run"
  | "payroll.approve"
  | "assets.self"
  | "assets.manage"
  | "reports.team"
  | "reports.all"
  | "reports.payroll"
  | "approvals.inbox";

/** Core permissions plus every key a module declares in src/lib/modules/<module>.ts. */
export type Permission = CorePermission | ModulePermission;

const SELF: Permission[] = [
  "directory.view", "orgchart.view", "attendance.self", "leave.self", "tasks.self",
  "timesheet.self", "payroll.self", "assets.self", "approvals.inbox",
];

// Spec §3.4 permission matrix, condensed. Module permissions are merged in below.
const CORE_ROLE_PERMISSIONS: Record<AppRole, Set<Permission>> = {
  MD: new Set<Permission>([
    ...SELF, "org.view", "audit.view", "access.manage",
    "employee.view.all", "attendance.all", "leave.all", "tasks.assign", "tasks.viewAll",
    "timesheet.team", "payroll.view", "payroll.approve", "reports.all", "reports.payroll",
  ]),
  HR_ADMIN: new Set<Permission>([
    ...SELF, "org.view", "org.manage", "org.statutory.manage", "settings.manage", "hierarchy.manage",
    "access.manage", "audit.view", "employee.view.all", "employee.manage",
    "attendance.all", "attendance.manage", "devices.manage", "leave.all", "leave.manage",
    "timesheet.team", "payroll.view", "payroll.run", "assets.manage", "reports.all", "reports.payroll",
  ]),
  PAYROLL_ADMIN: new Set<Permission>([
    ...SELF, "org.view", "org.statutory.manage", "employee.view.all", "attendance.all",
    "leave.all", "payroll.view", "payroll.run", "reports.all", "reports.payroll",
  ]),
  AUDITOR: new Set<Permission>(["org.view", "audit.view", "reports.all", "reports.payroll", "directory.view", "orgchart.view"]),
  MANAGER: new Set<Permission>([
    ...SELF, "org.view", "employee.view.team", "attendance.team", "leave.team", "tasks.assign",
    "timesheet.team", "reports.team",
  ]),
  EMPLOYEE: new Set<Permission>([...SELF, "org.view"]),
};

function withModules(base: Record<AppRole, Set<Permission>>): Record<AppRole, ReadonlySet<Permission>> {
  for (const m of MODULE_DEFS) {
    const mod = m as { permissions?: readonly { key: string; roles: AppRole[] }[]; grants?: { role: AppRole; permissions: string[] }[] };
    for (const p of mod.permissions ?? []) for (const r of p.roles) base[r].add(p.key as Permission);
    for (const g of mod.grants ?? []) for (const p of g.permissions) base[g.role].add(p as Permission);
  }
  return base;
}

export const ROLE_PERMISSIONS: Record<AppRole, ReadonlySet<Permission>> = withModules(CORE_ROLE_PERMISSIONS);

/** Labels for module permissions (Roles & access shows them). */
export const MODULE_PERMISSION_LABELS: Record<string, string> = Object.fromEntries(
  MODULE_DEFS.flatMap((m) => ((m as { permissions?: readonly { key: string; label: string }[] }).permissions ?? []).map((p) => [p.key, p.label])),
);

/** Effective roles for a person, highest first. */
export function effectiveRoles(input: { stored: RoleKey[]; hasEmployee: boolean; directReportCount: number }): AppRole[] {
  const set = new Set<AppRole>(input.stored);
  if (input.directReportCount > 0) set.add("MANAGER");
  if (input.hasEmployee) set.add("EMPLOYEE");
  return ROLE_ORDER.filter((r) => set.has(r));
}

export function primaryRole(roles: AppRole[]): AppRole {
  return roles[0] ?? "EMPLOYEE";
}

export function can(roles: AppRole[], permission: Permission): boolean {
  return roles.some((r) => ROLE_PERMISSIONS[r]?.has(permission));
}

export function canAny(roles: AppRole[], permissions: Permission[]): boolean {
  return permissions.some((p) => can(roles, p));
}

export function permissionsOf(roles: AppRole[]): Permission[] {
  const out = new Set<Permission>();
  for (const r of roles) for (const p of ROLE_PERMISSIONS[r]) out.add(p);
  return [...out].sort();
}

// ─── Scope ─────────────────────────────────────────────────────────────────

/** What the scope checks need to know about the person acting. */
export type Actor = {
  userId: string;
  roles: AppRole[];
  employeeId: string | null;
  /** Everyone below the actor (direct only, or all levels if the tenant says so). */
  teamIds: ReadonlySet<string>;
  /** Direct reports only (team views open on these; teamIds may include all levels). */
  directIds?: ReadonlySet<string>;
  /** Employees whose dotted-line manager is the actor. */
  dottedIds?: ReadonlySet<string>;
  /** HR_ADMIN "Can see salary and bank details" switch. */
  hrCanSeeSalary?: boolean;
};

export type ProfileAccess = "full" | "work" | "directory";

/**
 * How much of an employee's profile the actor may see (spec §3.4, §4.4):
 * full = every group (sensitive fields still per fieldAccess),
 * work = Work + work contact groups (managers for their team),
 * directory = name, photo, designation, department, branch, work phone/email.
 */
export function profileAccess(actor: Actor, targetId: string): ProfileAccess {
  if (can(actor.roles, "employee.view.all")) return "full";
  if (actor.employeeId === targetId) return "full";
  if (can(actor.roles, "employee.view.team") && (actor.teamIds.has(targetId) || actor.dottedIds?.has(targetId))) return "work";
  return "directory";
}

export type FieldVisibility = "full" | "masked" | "last4" | "none";
export type SensitiveField = "pan" | "aadhaar" | "bank" | "uanEsic" | "personal" | "personalContact";

/** Spec §3.5 sensitive-field table. "masked" may be revealed (audited) only where noted in canReveal(). */
export function fieldAccess(actor: Actor, targetId: string, field: SensitiveField): FieldVisibility {
  const self = actor.employeeId === targetId;
  const r = (k: AppRole) => actor.roles.includes(k);
  const hr = r("HR_ADMIN");
  const hrSalary = hr && actor.hrCanSeeSalary !== false;
  const payroll = r("PAYROLL_ADMIN");
  const md = r("MD");
  const auditor = r("AUDITOR");
  const team = actor.teamIds.has(targetId) && r("MANAGER");

  switch (field) {
    case "aadhaar":
      return self || hr || payroll || md ? "last4" : "none";
    case "bank":
      if (payroll) return "full";
      if (hrSalary || md) return "masked";
      if (self) return "last4";
      return "none";
    case "pan":
      if (self || hr || payroll) return "full";
      if (md || auditor) return "masked";
      return "none";
    case "uanEsic":
      if (self || hr || payroll || md) return "full";
      if (auditor) return "masked";
      return "none";
    case "personal": // DOB, home address, family
      return self || hr || payroll || md ? "full" : "none";
    case "personalContact": // personal mobile, emergency contact
      return self || team || hr || payroll || md ? "full" : "none";
  }
}

/** Who may tap the eye icon to reveal a masked value (audited). */
export function canReveal(actor: Actor, field: SensitiveField): boolean {
  const hrSalary = actor.roles.includes("HR_ADMIN") && actor.hrCanSeeSalary !== false;
  if (field === "bank") return hrSalary || actor.roles.includes("PAYROLL_ADMIN");
  if (field === "pan") return actor.roles.includes("MD") || actor.roles.includes("HR_ADMIN") || actor.roles.includes("PAYROLL_ADMIN");
  return false;
}

/**
 * Roles & access (spec §3.1): only MD grants/revokes MD and HR_ADMIN;
 * HR_ADMIN manages PAYROLL_ADMIN and AUDITOR. Nobody removes the last MD
 * (checked by the caller with the live count).
 */
export function canGrantRole(actorRoles: AppRole[], role: RoleKey): boolean {
  if (role === "MD" || role === "HR_ADMIN") return actorRoles.includes("MD");
  return actorRoles.includes("MD") || actorRoles.includes("HR_ADMIN");
}

export function canRevokeRole(actorRoles: AppRole[], role: RoleKey, activeMdCount: number): boolean {
  if (role === "MD" && activeMdCount <= 1) return false;
  return canGrantRole(actorRoles, role);
}

/** Route prefixes and the permissions that open them (nav + page guards). */
const CORE_ROUTE_PERMISSIONS: { prefix: string; any: Permission[] }[] = [
  { prefix: "/setup", any: ["org.manage"] },
  { prefix: "/organization", any: ["org.manage", "org.statutory.manage"] },
  { prefix: "/hierarchy", any: ["hierarchy.manage"] },
  { prefix: "/access", any: ["access.manage"] },
  { prefix: "/messaging", any: ["settings.manage"] },
  { prefix: "/audit", any: ["audit.view"] },
  { prefix: "/people", any: ["employee.view.all", "employee.view.team", "directory.view"] },
  { prefix: "/org-chart", any: ["orgchart.view"] },
  { prefix: "/team", any: ["employee.view.team", "employee.view.all", "tasks.viewAll"] },
];

export const ROUTE_PERMISSIONS: { prefix: string; any: Permission[] }[] = [
  ...CORE_ROUTE_PERMISSIONS,
  ...MODULE_DEFS.flatMap((m) => ((m as { routes?: { prefix: string; any: string[] }[] }).routes ?? []) as { prefix: string; any: Permission[] }[]),
];

export function canAccessPath(roles: AppRole[], pathname: string): boolean {
  const rule = ROUTE_PERMISSIONS.filter((r) => pathname === r.prefix || pathname.startsWith(r.prefix + "/")).sort(
    (a, b) => b.prefix.length - a.prefix.length,
  )[0];
  return rule ? canAny(roles, rule.any) : true;
}
