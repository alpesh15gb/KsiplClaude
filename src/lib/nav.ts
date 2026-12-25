// Navigation per role (docs/ui-guide.md §4). Items a role cannot use are
// hidden, never greyed out.
import { canAny, type AppRole, type Permission } from "@/lib/rbac";
import { MODULE_DEFS, type NavGroupKey } from "@/lib/modules";

export type NavItem = {
  href: string;
  label: string;
  icon: string; // lucide icon name, resolved in components/layout/icons.tsx
  any?: Permission[]; // shown when the role holds any of these
  roles?: AppRole[]; // or restrict to people holding one of these roles
  stub?: boolean; // module designed by a sibling thread, page is a placeholder
};

export type NavGroup = { key: NavGroupKey | "Admin"; label?: string; items: NavItem[] };

/** Section names shown in the sidebar and breadcrumbs. "Workforce" reads as
 *  "Company" for people who see everyone and "My work" for everyone else. */
export const SECTION_LABEL: Record<NavGroup["key"], string> = {
  main: "Main menu",
  Team: "My team",
  Workforce: "Company",
  Insights: "Insights",
  Setup: "Settings",
  Admin: "Administration",
};

const CORE_NAV_GROUPS: NavGroup[] = [
  {
    key: "main",
    items: [
      { href: "/", label: "Dashboard", icon: "home" },
      { href: "/approvals", label: "Approvals", icon: "inbox", any: ["approvals.inbox"] },
      { href: "/me", label: "My profile", icon: "user", roles: ["EMPLOYEE"] },
    ],
  },
  {
    key: "Team",
    items: [{ href: "/team", label: "Team overview", icon: "kanban", any: ["employee.view.team", "employee.view.all", "tasks.viewAll"] }],
  },
  {
    key: "Workforce",
    items: [{ href: "/people", label: "People", icon: "users", any: ["directory.view"] }],
  },
  {
    key: "Insights",
    items: [
      { href: "/org-chart", label: "Org chart", icon: "network", any: ["orgchart.view"] },
      { href: "/audit", label: "Audit log", icon: "scroll", any: ["audit.view"] },
    ],
  },
  {
    // Not drawn as a group: everything here lives on the Settings page (/settings).
    key: "Setup",
    items: [
      { href: "/setup", label: "Setup checklist", icon: "list-todo", any: ["org.manage"] },
      { href: "/organization", label: "Company profile", icon: "building", any: ["org.manage", "org.statutory.manage"] },
      { href: "/organization/branches", label: "Branches & sites", icon: "map-pin", any: ["org.manage"] },
      { href: "/organization/departments", label: "Departments", icon: "layers", any: ["org.manage"] },
      { href: "/organization/designations", label: "Designations", icon: "badge", any: ["org.manage"] },
      { href: "/master-data", label: "Master data", icon: "database", any: ["org.manage"] },
      { href: "/hierarchy", label: "Reporting & approval chains", icon: "git-fork", any: ["hierarchy.manage"] },
      { href: "/organization/payroll", label: "Payroll settings", icon: "indian-rupee", any: ["payroll.run", "settings.manage"] },
      { href: "/access", label: "Roles & access", icon: "shield", any: ["access.manage"] },
      { href: "/messaging", label: "Messages & alerts", icon: "message-square", any: ["settings.manage"] },
    ],
  },
];

/** Core groups with each registered module's entries inserted (src/lib/modules). */
function withModuleNav(core: NavGroup[]): NavGroup[] {
  const groups = core.map((g) => ({ ...g, items: [...g.items] }));
  for (const m of MODULE_DEFS) {
    for (const item of (m.nav ?? []) as (NavItem & { group: NavGroupKey; after?: string })[]) {
      const { group, after, ...navItem } = item;
      const g = groups.find((x) => x.key === group);
      if (!g) continue;
      const at = after ? g.items.findIndex((i) => i.href === after) : -1;
      if (after === "^") g.items.unshift(navItem);
      else if (at >= 0) g.items.splice(at + 1, 0, navItem);
      else g.items.push(navItem);
    }
  }
  return groups;
}

const ALL_GROUPS: NavGroup[] = withModuleNav(CORE_NAV_GROUPS);

/** Sidebar groups (Settings collapsed into one entry). */
export const NAV_GROUPS: NavGroup[] = ALL_GROUPS.filter((g) => g.key !== "Setup");

/** Every settings screen, listed on the Settings page. */
export const SETTINGS_ITEMS: NavItem[] = ALL_GROUPS.find((g) => g.key === "Setup")?.items ?? [];

function visible(roles: AppRole[], item: NavItem): boolean {
  if (item.roles && !item.roles.some((r) => roles.includes(r))) return false;
  if (item.any && !canAny(roles, item.any)) return false;
  return true;
}

/** Settings screens this person can open. */
export function settingsFor(roles: AppRole[]): NavItem[] {
  return SETTINGS_ITEMS.filter((i) => visible(roles, i));
}

const SEES_EVERYONE: AppRole[] = ["HR_ADMIN", "PAYROLL_ADMIN", "MD", "AUDITOR"];

/** Sidebar groups merged from every role held; hidden items are left out. */
export function navFor(roles: AppRole[]): NavGroup[] {
  const groups = NAV_GROUPS.map((g) => ({
    ...g,
    label: g.key === "main" ? undefined : g.key === "Workforce" && !roles.some((r) => SEES_EVERYONE.includes(r)) ? "My work" : SECTION_LABEL[g.key],
    items: g.items.filter((i) => visible(roles, i)),
  }));
  if (settingsFor(roles).length > 0) {
    groups.push({ key: "Admin", label: SECTION_LABEL.Admin, items: [{ href: "/settings", label: "Settings", icon: "settings" }] });
  }
  return groups.filter((g) => g.items.length > 0);
}

/** True when a path belongs to the Settings area (so the sidebar can light "Settings"). */
export function isSettingsPath(pathname: string): boolean {
  if (pathname === "/settings" || pathname.startsWith("/settings/")) return true;
  return SETTINGS_ITEMS.some((i) => pathname === i.href || pathname.startsWith(i.href + "/"));
}

/** Mobile bottom tabs, max 5 (ui-guide §4.1). "+" = quick action sheet. */
const HR_TABS: (NavItem | "plus")[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/people", label: "People", icon: "users" },
  { href: "/approvals", label: "Approvals", icon: "inbox" },
  { href: "/reports", label: "Reports", icon: "bar-chart" },
  { href: "/me", label: "Me", icon: "user" },
];

/** Tabs follow the highest role (spec §3.2). Payroll Admin uses the HR set. */
export const MOBILE_TABS: Record<AppRole, (NavItem | "plus")[]> = {
  HR_ADMIN: HR_TABS,
  PAYROLL_ADMIN: HR_TABS,
  AUDITOR: [
    { href: "/", label: "Home", icon: "home" },
    { href: "/reports", label: "Reports", icon: "bar-chart" },
    { href: "/audit", label: "Audit", icon: "scroll" },
    { href: "/org-chart", label: "Org chart", icon: "network" },
    { href: "/people", label: "People", icon: "users" },
  ],
  // Timesheet and attendance are what site staff open daily; leave and tasks stay one tap away under "+" and Home.
  EMPLOYEE: [
    { href: "/", label: "Home", icon: "home" },
    { href: "/timesheets", label: "Timesheet", icon: "clock" },
    "plus",
    { href: "/attendance", label: "Attendance", icon: "fingerprint" },
    { href: "/me", label: "Me", icon: "user" },
  ],
  MANAGER: [
    { href: "/", label: "Home", icon: "home" },
    { href: "/team", label: "Team", icon: "users" },
    "plus",
    { href: "/approvals", label: "Approvals", icon: "inbox" },
    { href: "/me", label: "Me", icon: "user" },
  ],
  MD: [
    { href: "/", label: "Home", icon: "home" },
    { href: "/team", label: "Teams", icon: "users" },
    { href: "/approvals", label: "Approvals", icon: "inbox" },
    { href: "/reports", label: "Reports", icon: "bar-chart" },
    { href: "/me", label: "Me", icon: "user" },
  ],
};

export type QuickAction = { href: string; label: string; icon: string; roles?: AppRole[]; permission?: Permission; module?: string };

const CORE_QUICK_ACTIONS: QuickAction[] = [
];

export const QUICK_ACTIONS: QuickAction[] = [...MODULE_DEFS.flatMap((m) => (m.quickActions ?? []) as QuickAction[]), ...CORE_QUICK_ACTIONS];
