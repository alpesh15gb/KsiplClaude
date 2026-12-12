// Which modules are live in the API vs coming soon, and the mobile nav hint.
// Flip a module to "live" here when its v1 endpoints ship.
import "server-only";
import { canAny, type AppRole, type Permission } from "@/lib/rbac";
import { MOBILE_TABS, QUICK_ACTIONS } from "@/lib/nav";
import { MODULE_DEFS } from "@/lib/modules";
import type { ModuleInfo, ModuleKey, NavTab, QuickAction } from "@/shared/schemas";

type ModuleDef = { key: ModuleKey; name: string; live: boolean; description: string; any: Permission[]; roles?: AppRole[] };

const CORE_MODULES: ModuleDef[] = [
  { key: "people", name: "People", live: true, description: "Directory and profiles.", any: ["directory.view"] },
  { key: "org_chart", name: "Org chart", live: true, description: "Reporting lines and departments.", any: ["orgchart.view"] },
  { key: "profile", name: "My profile", live: true, description: "Your details, emergency contacts and signed-in devices.", any: ["org.view"], roles: ["EMPLOYEE"] },
  { key: "attendance", name: "Attendance", live: false, description: "Punch in and out with location, team attendance, regularisation.", any: ["attendance.self", "attendance.team", "attendance.all"] },
  { key: "leave", name: "Leave", live: false, description: "Balances, apply and approve leave, holiday calendar.", any: ["leave.self", "leave.team", "leave.all"] },
  { key: "timesheets", name: "Timesheets", live: false, description: "Log hours against projects and approve them.", any: ["timesheet.self", "timesheet.team"] },
  { key: "tasks", name: "Tasks", live: false, description: "Daily work allotment and updates.", any: ["tasks.self", "tasks.assign", "tasks.viewAll"] },
  { key: "payroll", name: "Payroll", live: false, description: "Payslips, tax declarations and Form 16.", any: ["payroll.self", "payroll.view"] },
  { key: "assets", name: "Assets", live: false, description: "Assets issued to you and asset requests.", any: ["assets.self", "assets.manage"] },
  { key: "reports", name: "Reports", live: false, description: "Team and company reports.", any: ["reports.team", "reports.all"] },
];

// A registered module (src/lib/modules) flips itself live with apiLive.
const REGISTRY_LIVE = new Map<string, boolean>(MODULE_DEFS.map((m) => [m.key, Boolean(m.apiLive)]));
export const MODULES: ModuleDef[] = CORE_MODULES.map((m) =>
  m.key === "timesheets" ? { ...m, live: REGISTRY_LIVE.get("tasks") ?? m.live } : { ...m, live: REGISTRY_LIVE.get(m.key) ?? m.live },
);

export function modulesFor(roles: AppRole[]): ModuleInfo[] {
  return MODULES.map((m) => ({
    key: m.key,
    name: m.name,
    status: m.live ? "live" : "coming_soon",
    description: m.description,
    available: canAny(roles, m.any) && (!m.roles || m.roles.some((r) => roles.includes(r))),
  }));
}

/** Screens (by web path) whose data the v1 API already serves. */
const LIVE_SCREENS = new Set(["/", "/me", "/people", "/org-chart", "/team", ...MODULE_DEFS.flatMap((m) => m.liveScreens ?? [])]);

const MODULE_BY_HREF: Record<string, ModuleKey> = {
  "/leave": "leave",
  "/attendance": "attendance",
  "/timesheets": "timesheets",
  "/assets": "assets",
  "/team": "tasks",
  "/team/attendance": "attendance",
};

/** Quick actions also need the permission the action uses. */
const QUICK_ACTION_PERMISSION: Record<string, Permission> = {
  "/leave": "leave.self",
  "/attendance": "attendance.self",
  "/timesheets": "timesheet.self",
  "/assets": "assets.self",
  "/team": "tasks.assign",
  "/team/attendance": "attendance.team",
};

const keyOf = (href: string) => (href === "/" ? "home" : href.slice(1).replace(/\//g, "_"));

export function navHint(roles: AppRole[], primary: AppRole): { tabs: NavTab[]; quickActions: QuickAction[] } {
  const tabs: NavTab[] = (MOBILE_TABS[primary] ?? MOBILE_TABS.EMPLOYEE).map((t) =>
    t === "plus"
      ? { kind: "plus", key: "plus", label: "New", icon: "plus" }
      : { kind: "link", key: keyOf(t.href), label: t.label, icon: t.icon, href: t.href, comingSoon: !LIVE_SCREENS.has(t.href) },
  );
  const live = new Set(MODULES.filter((m) => m.live).map((m) => m.key));
  const quickActions: QuickAction[] = QUICK_ACTIONS.filter((a) => {
    if (a.roles && !a.roles.some((r) => roles.includes(r))) return false;
    const perm = a.permission ?? QUICK_ACTION_PERMISSION[a.href];
    return perm ? canAny(roles, [perm]) : true;
  }).map((a) => {
    const mod = ((a.module as ModuleKey | undefined) ?? MODULE_BY_HREF[a.href] ?? "people") as ModuleKey;
    return { key: keyOf(a.href), label: a.label, icon: a.icon, href: a.href, module: mod, comingSoon: !live.has(mod) };
  });
  return { tabs, quickActions };
}
