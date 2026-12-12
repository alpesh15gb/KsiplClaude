// Leave & holidays module. Owned by the Leave thread (see MODULES.md).
import { defineModule } from "./define";

export const leaveModule = defineModule({
  key: "leave",
  label: "Leave & holidays",
  permissions: [],
  nav: [
    { group: "Workforce", href: "/leave", label: "Leave", icon: "plane", any: ["leave.self", "leave.team", "leave.all"], after: "/attendance" },
    { group: "Workforce", href: "/leave/holidays", label: "Holidays", icon: "calendar-check", any: ["leave.self", "leave.all"], after: "/leave" },
    { group: "Setup", href: "/leave/settings", label: "Leave settings", icon: "plane", any: ["leave.manage"] },
  ],
  routes: [
    { prefix: "/leave", any: ["leave.self", "leave.team", "leave.all"] },
    { prefix: "/leave/team", any: ["leave.team", "leave.all"] },
    { prefix: "/leave/approvals", any: ["leave.team", "leave.all", "leave.manage"] },
    { prefix: "/leave/settings", any: ["leave.manage"] },
    { prefix: "/leave/balances", any: ["leave.manage", "leave.all"] },
    { prefix: "/leave/year-end", any: ["leave.manage"] },
    { prefix: "/leave/reports", any: ["leave.all", "leave.manage", "leave.team"] },
  ],
  quickActions: [{ href: "/leave/apply", label: "Apply leave", icon: "plane", permission: "leave.self", module: "leave" }],
  apiLive: true,
  liveScreens: ["/leave", "/leave/apply", "/leave/holidays", "/leave/approvals", "/leave/team"],
  endpoints: [
    "GET /api/v1/leave/balances",
    "GET /api/v1/leave/types",
    "POST /api/v1/leave/preview",
    "GET /api/v1/leave/requests",
    "POST /api/v1/leave/requests",
    "GET /api/v1/leave/requests/{id}",
    "POST /api/v1/leave/requests/{id}/withdraw",
    "POST /api/v1/leave/requests/{id}/cancel",
    "GET /api/v1/leave/approvals",
    "POST /api/v1/leave/approvals/{id}/decide",
    "GET /api/v1/leave/calendar",
    "GET /api/v1/leave/holidays",
    "POST /api/v1/leave/holidays/{id}/pick",
    "GET /api/v1/leave/comp-off",
    "POST /api/v1/leave/comp-off",
    "GET /api/v1/leave/ledger",
  ],
});
