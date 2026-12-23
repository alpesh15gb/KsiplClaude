// Attendance module: my attendance, team attendance, shifts & rosters,
// devices & punching. Mounts packages/attendance-engine. Owned by the
// Attendance thread (see MODULES.md).
import { defineModule } from "./define";

export const attendanceModule = defineModule({
  key: "attendance",
  label: "Attendance, shifts & devices",
  permissions: [],
  nav: [
    { group: "Team", href: "/team/attendance", label: "Team attendance", icon: "calendar-check", any: ["attendance.team"], after: "/team" },
    { group: "Workforce", href: "/attendance", label: "Attendance", icon: "fingerprint", any: ["attendance.self", "attendance.all"], after: "/people" },
    { group: "Team", href: "/shifts", label: "Shifts & rosters", icon: "clock", any: ["attendance.manage", "attendance.all", "attendance.team"], after: "/team/attendance" },
    { group: "Setup", href: "/devices", label: "Devices & punching", icon: "cpu", any: ["devices.manage"], after: "/shifts" },
  ],
  // Longest prefix wins (rbac.canAccessPath), so the order here doesn't matter.
  routes: [
    { prefix: "/attendance", any: ["attendance.self", "attendance.team", "attendance.all"] },
    { prefix: "/attendance/payroll", any: ["attendance.all"] },
    { prefix: "/attendance/reports", any: ["attendance.all", "attendance.team"] },
    { prefix: "/attendance/print", any: ["attendance.all", "attendance.team"] },
    { prefix: "/attendance/export", any: ["attendance.all", "attendance.team"] },
    { prefix: "/attendance/alerts", any: ["attendance.manage", "devices.manage"] },
    { prefix: "/attendance/settings", any: ["attendance.manage"] },
    { prefix: "/attendance/punch-checks", any: ["attendance.manage", "attendance.all"] },
    { prefix: "/team/attendance", any: ["attendance.team", "attendance.all"] },
    { prefix: "/shifts", any: ["attendance.manage", "attendance.all", "attendance.team"] },
    { prefix: "/devices", any: ["devices.manage"] },
  ],
  quickActions: [
    { href: "/attendance", label: "Regularise", icon: "fingerprint", permission: "attendance.self", module: "attendance" },
    { href: "/team/attendance", label: "Mark team attendance", icon: "calendar-check", roles: ["MANAGER"], permission: "attendance.team", module: "attendance" },
  ],
  apiLive: true,
  liveScreens: ["/attendance", "/team/attendance"],
  // GET /api/v1/attendance/punch-settings, POST /api/v1/attendance/mobile-punch and GET /api/v1/me/shift are
  // listed with the core endpoints (src/app/api/v1/route.ts). Details: docs/api/attendance.md.
  endpoints: [
    "GET /api/v1/attendance/month?month=YYYY-MM",
    "GET /api/v1/attendance/day?date=YYYY-MM-DD",
    "GET /api/v1/attendance/regularisations?month=YYYY-MM",
    "POST /api/v1/attendance/regularisations",
    "POST /api/v1/attendance/regularisations/{id}/withdraw",
    "GET /api/v1/attendance/team/today?date=YYYY-MM-DD",
  ],
});
