// Tasks & timesheets module (supervisor work allotment, done/pending report).
// Owned by the Tasks thread (see MODULES.md).
import { defineModule, type ModulePermissionDef } from "./define";

/**
 * Module permission keys, for route handlers and screens:
 * `can(ctx.roles, TASKS_REPORT_VIEW)`. Typed `never` on purpose, see the note
 * on `permissions` below; at runtime they are the plain strings.
 */
export const TASKS_REPORT_VIEW = "tasks.report.view" as never;
export const TASKS_SETTINGS_MANAGE = "tasks.settings.manage" as never;

export const tasksModule = defineModule({
  key: "tasks",
  label: "Tasks & timesheets",
  // Declared through a cast for now: core typings don't accept module keys yet
  // (src/lib/api/me.ts returns permissionsOf() as the shared PermissionSchema
  // enum, src/lib/services/access-shared.ts has Record<Permission, …>), so a
  // typed declaration breaks `tsc` in core files. rbac.ts still merges these
  // into ROLE_PERMISSIONS at runtime. Drop the cast once core accepts module keys.
  permissions: [
    {
      key: "tasks.report.view",
      label: "See the company-wide work report (done/pending) read-only",
      roles: ["MD", "HR_ADMIN", "AUDITOR"],
    },
    {
      key: "tasks.settings.manage",
      label: "Change task settings, categories and shared task templates",
      roles: ["HR_ADMIN", "MD"],
    },
  ] satisfies ModulePermissionDef<string>[] as unknown as readonly ModulePermissionDef<never>[],
  nav: [
    { group: "main", href: "/tasks", label: "My tasks", icon: "list-checks", any: ["tasks.self"], after: "/me" },
    { group: "Team", href: "/tasks/report", label: "Work report", icon: "bar-chart", any: ["tasks.assign", "tasks.viewAll", TASKS_REPORT_VIEW], after: "/team" },
    { group: "Team", href: "/timesheets/team", label: "Team timesheets", icon: "calendar-check", any: ["timesheet.team"], after: "/tasks/report" },
    { group: "Workforce", href: "/timesheets", label: "Timesheets", icon: "clock", any: ["timesheet.self", "timesheet.team"], after: "/leave" },
    { group: "Workforce", href: "/timesheets/qs", label: "QS board", icon: "receipt", any: ["timesheet.self", "timesheet.team"], after: "/timesheets" },
  ],
  routes: [
    { prefix: "/tasks", any: ["tasks.self", "tasks.assign", "tasks.viewAll"] },
    { prefix: "/tasks/report", any: ["tasks.assign", "tasks.viewAll", TASKS_REPORT_VIEW] },
    { prefix: "/tasks/settings", any: [TASKS_SETTINGS_MANAGE] },
    { prefix: "/timesheets", any: ["timesheet.self", "timesheet.team"] },
    { prefix: "/timesheets/team", any: ["timesheet.team"] },
  ],
  quickActions: [
    { href: "/timesheets", label: "Log timesheet", icon: "clock", permission: "timesheet.self", module: "timesheets" },
    { href: "/tasks/assign", label: "Assign task", icon: "list-checks", roles: ["MANAGER", "MD"], permission: "tasks.assign", module: "tasks" },
    { href: "/tasks", label: "My tasks", icon: "list-checks", roles: ["EMPLOYEE"], permission: "tasks.self", module: "tasks" },
  ],
  apiLive: true,
  liveScreens: ["/tasks", "/tasks/report", "/timesheets", "/timesheets/qs"],
  endpoints: [
    "GET /api/v1/tasks/mine",
    "POST /api/v1/tasks",
    "POST /api/v1/tasks/undo",
    "GET /api/v1/tasks/:id",
    "PATCH /api/v1/tasks/:id",
    "POST /api/v1/tasks/:id/status",
    "POST /api/v1/tasks/:id/verify",
    "POST /api/v1/tasks/:id/reopen",
    "POST /api/v1/tasks/:id/reassign",
    "POST /api/v1/tasks/:id/cancel",
    "POST /api/v1/tasks/:id/restore",
    "POST /api/v1/tasks/:id/checklist",
    "POST /api/v1/tasks/:id/checklist/:itemId",
    "POST /api/v1/tasks/:id/comments",
    "POST /api/v1/tasks/:id/attachments",
    "GET /api/v1/tasks/:id/attachments/:attachmentId",
    "POST /api/v1/tasks/carry-forward",
    "POST /api/v1/tasks/extend-due",
    "POST /api/v1/tasks/verify",
    "GET /api/v1/tasks/board?period=&scope=&manager=&from=&to=",
    "GET /api/v1/tasks/summary?date=&manager=",
    "GET /api/v1/tasks/rollup?period=&view=manager|department",
    "GET /api/v1/tasks/digest?kind=daily|weekly",
    "GET /api/v1/tasks/proposals",
    "POST /api/v1/tasks/proposals",
    "GET /api/v1/tasks/options?q=",
    "GET /api/v1/tasks/notifications",
    "POST /api/v1/tasks/notifications/read",
    "GET /api/v1/tasks/timesheets/week?date=&employee=",
    "POST /api/v1/tasks/timesheets/entries",
    "PATCH /api/v1/tasks/timesheets/entries/:id",
    "DELETE /api/v1/tasks/timesheets/entries/:id",
    "POST /api/v1/tasks/timesheets/copy-last",
    "POST /api/v1/tasks/timesheets/submit",
    "POST /api/v1/tasks/timesheets/:id/withdraw",
    "POST /api/v1/tasks/timesheets/:id/decision",
    "POST /api/v1/tasks/timesheets/:id/unlock",
    "GET /api/v1/tasks/timesheets/team?date=&scope=",
    "POST /api/v1/tasks/jobs (x-cron-secret, not Bearer)",
  ],
});
