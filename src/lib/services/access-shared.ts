// Plain-word labels for roles, access grants and permissions. Pure and
// client-safe (no DB imports) so both server pages and client forms use it.
import type { GrantAction, RoleKey, ScopeType } from "@prisma/client";
import { MODULE_PERMISSION_LABELS, ROLE_LABEL, ROLE_PERMISSIONS, ROLE_ORDER, type AppRole, type Permission } from "@/lib/rbac";

export const GRANTABLE_ROLES: RoleKey[] = ["MD", "HR_ADMIN", "PAYROLL_ADMIN", "AUDITOR"];

export const GRANT_ACTION_LABEL: Record<GrantAction, string> = {
  APPROVE_LEAVE: "approve leave",
  APPROVE_ATTENDANCE: "approve attendance requests",
  APPROVE_TIMESHEETS: "approve timesheets",
  VIEW_ATTENDANCE: "view attendance",
  VIEW_LEAVE_CALENDAR: "view the leave calendar",
  ASSIGN_TASKS: "assign tasks",
  VIEW_TASK_BOARD: "view the task board",
  VIEW_REPORTS: "view reports",
  MANAGE_ASSETS: "manage assets",
};

export const GRANT_ACTIONS = Object.keys(GRANT_ACTION_LABEL) as GrantAction[];

export const SCOPE_TYPE_LABEL: Record<ScopeType, string> = {
  COMPANY: "Whole company",
  BRANCH: "Chosen branches",
  DEPARTMENT: "Chosen departments",
  EMPLOYEES: "Chosen employees",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "10 Dec 2026, 4:05 PM" in IST. */
export function formatDateTimeIst(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  const ist = new Date(date.getTime() + 5.5 * 3600_000);
  const h = ist.getUTCHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(ist.getUTCDate()).padStart(2, "0")} ${MONTHS[ist.getUTCMonth()]} ${ist.getUTCFullYear()}, ${h12}:${String(ist.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Today's date in IST as "YYYY-MM-DD" (for date inputs). */
export function todayIstYmd(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

export function sentenceCase(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** "Arjun, Meera and 3 more" */
export function joinNames(names: string[], max = 3): string {
  if (names.length === 0) return "nobody";
  if (names.length <= max) {
    if (names.length === 1) return names[0];
    return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  }
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/** Scope in words: "whole company", "Pune HO and Mumbai Branch", "Planning & Billing (and sub-departments)". */
export function scopeInWords(scopeType: ScopeType, names: string[]): string {
  switch (scopeType) {
    case "COMPANY":
      return "the whole company";
    case "BRANCH":
      return `${joinNames(names)} ${names.length === 1 ? "branch" : "branches"}`;
    case "DEPARTMENT":
      return `${joinNames(names)} ${names.length === 1 ? "department" : "departments"}`;
    case "EMPLOYEES":
      return joinNames(names);
  }
}

// ─── "Who can see what" ────────────────────────────────────────────────────

const MODULE_TITLE: Record<string, string> = { timesheet: "Timesheets", tasks: "Tasks", attendance: "Attendance", leave: "Leave", payroll: "Payroll", assets: "Assets", reports: "Reports" };

/** Permissions a module adds itself carry their own label (lib/modules). */
function moduleText(p: string): { module: string; text: string } | undefined {
  const text = MODULE_PERMISSION_LABELS[p];
  if (!text) return undefined;
  const prefix = p.split(".")[0];
  return { module: MODULE_TITLE[prefix] ?? prefix.charAt(0).toUpperCase() + prefix.slice(1), text };
}

const PERMISSION_TEXT: Record<Permission, { module: string; text: string }> = {
  "org.view": { module: "Organization", text: "See the company profile, branches and departments" },
  "org.manage": { module: "Organization", text: "Edit the company profile, branches, departments, designations and master data" },
  "org.statutory.manage": { module: "Organization", text: "Edit PF, ESIC, PT, LWF and TAN registrations" },
  "settings.manage": { module: "Organization", text: "Change company settings" },
  "hierarchy.manage": { module: "Hierarchy", text: "Change reporting and dotted-line managers" },
  "access.manage": { module: "Hierarchy", text: "Give and remove roles and access grants" },
  "audit.view": { module: "Reports", text: "Read the audit log" },
  "directory.view": { module: "People", text: "See the colleague directory" },
  "orgchart.view": { module: "People", text: "See the org chart" },
  "employee.view.all": { module: "People", text: "Open anyone's full profile" },
  "employee.view.team": { module: "People", text: "Open their team's work profiles" },
  "employee.manage": { module: "People", text: "Add, edit and deactivate employees" },
  "attendance.self": { module: "Attendance", text: "See their own attendance and raise regularisations" },
  "attendance.team": { module: "Attendance", text: "See their team's attendance" },
  "attendance.all": { module: "Attendance", text: "See everyone's attendance" },
  "attendance.manage": { module: "Attendance", text: "Correct attendance and lock the month" },
  "devices.manage": { module: "Attendance", text: "Manage biometric devices and code mapping" },
  "leave.self": { module: "Leave", text: "Apply for their own leave" },
  "leave.team": { module: "Leave", text: "See their team's leave" },
  "leave.all": { module: "Leave", text: "See everyone's leave balances and calendar" },
  "leave.manage": { module: "Leave", text: "Set leave policy and adjust balances" },
  "tasks.self": { module: "Work allotment", text: "Work on tasks given to them" },
  "tasks.assign": { module: "Work allotment", text: "Assign work to their team" },
  "tasks.viewAll": { module: "Work allotment", text: "See every team's work board" },
  "timesheet.self": { module: "Timesheets", text: "Log their own timesheet" },
  "timesheet.team": { module: "Timesheets", text: "Review timesheets" },
  "payroll.self": { module: "Payroll", text: "See their own payslips and tax" },
  "payroll.view": { module: "Payroll", text: "See payroll runs" },
  "payroll.run": { module: "Payroll", text: "Prepare and compute payroll" },
  "payroll.approve": { module: "Payroll", text: "Give final approval to payroll" },
  "assets.self": { module: "Assets", text: "Request and return their own assets" },
  "assets.manage": { module: "Assets", text: "Issue and recover company assets" },
  "reports.team": { module: "Reports", text: "Run reports for their team" },
  "reports.all": { module: "Reports", text: "Run company-wide reports" },
  "reports.payroll": { module: "Reports", text: "Run payroll, salary and statutory reports" },
  "approvals.inbox": { module: "Approvals", text: "Approve requests that come to them" },
};

const MODULE_ORDER = ["Organization", "Hierarchy", "People", "Attendance", "Leave", "Work allotment", "Timesheets", "Payroll", "Assets", "Approvals", "Reports"];

export type RoleSummary = { role: AppRole; label: string; derived: boolean; modules: { module: string; items: string[] }[]; notes: string[] };

const ROLE_NOTES: Partial<Record<AppRole, string[]>> = {
  MD: ["Sensitive fields such as PAN and bank are masked; PAN can be revealed (logged).", "Only an MD can give or remove the MD and HR Admin roles."],
  HR_ADMIN: ["Can't give the MD or HR Admin role.", "If “Can see salary” is off, salary and bank details stay hidden."],
  PAYROLL_ADMIN: ["Sees full bank details because bank files need them."],
  AUDITOR: ["Read-only. No edits, no approvals.", "PAN, UAN and ESIC numbers are masked."],
  MANAGER: ["Nobody assigns this by hand. It comes from having direct reports."],
  EMPLOYEE: ["Everyone with an employee record gets this, whatever other roles they hold."],
};

export function roleSummaries(): RoleSummary[] {
  return ROLE_ORDER.map((role) => {
    const byModule = new Map<string, string[]>();
    for (const p of ROLE_PERMISSIONS[role]) {
      const t = PERMISSION_TEXT[p] ?? moduleText(p);
      if (!t) continue;
      const arr = byModule.get(t.module) ?? [];
      arr.push(t.text);
      byModule.set(t.module, arr);
    }
    return {
      role,
      label: ROLE_LABEL[role],
      derived: role === "MANAGER" || role === "EMPLOYEE",
      modules: MODULE_ORDER.filter((m) => byModule.has(m)).map((m) => ({ module: m, items: byModule.get(m)! })),
      notes: ROLE_NOTES[role] ?? [],
    };
  });
}
