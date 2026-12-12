// Company-wide reports: headcount, attendance, leave, payroll, tasks, with
// filters and Excel/CSV export. See MODULES.md.
import { defineModule } from "./define";

export const reportsModule = defineModule({
  key: "reports",
  label: "Reports",
  permissions: [],
  nav: [
    { group: "Insights", href: "/reports", label: "Reports", icon: "bar-chart", any: ["reports.team", "reports.all"], after: "^" },
  ],
  routes: [{ prefix: "/reports", any: ["reports.team", "reports.all", "reports.payroll"] }],
  quickActions: [],
  apiLive: true,
  liveScreens: ["/reports"],
  endpoints: [
    "GET /api/v1/reports",
    "GET /api/v1/reports/{key}",
    "GET /api/v1/reports/{key}/export",
  ],
});
