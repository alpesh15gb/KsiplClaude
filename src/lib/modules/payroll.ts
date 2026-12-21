// Payroll module: salary structures, runs, payslips, statutory returns.
// Owned by the Payroll thread (see MODULES.md).
import { defineModule } from "./define";

export const payrollModule = defineModule({
  key: "payroll",
  label: "Payroll",
  permissions: [],
  nav: [
    { group: "Workforce", href: "/payroll", label: "Payroll", icon: "indian-rupee", any: ["payroll.self", "payroll.view", "payroll.approve", "reports.payroll"], after: "/timesheets" },
  ],
  routes: [
    { prefix: "/payroll", any: ["payroll.self", "payroll.view", "payroll.approve", "reports.payroll"] },
    { prefix: "/payroll/runs", any: ["payroll.view", "payroll.approve", "reports.payroll"] },
    { prefix: "/payroll/structures", any: ["payroll.view", "payroll.approve", "reports.payroll"] },
    { prefix: "/payroll/employees", any: ["payroll.view", "payroll.approve"] },
    { prefix: "/payroll/minimum-wage", any: ["payroll.view", "payroll.approve", "reports.payroll"] },
    { prefix: "/payroll/go-live", any: ["payroll.run"] },
    { prefix: "/payroll/payslips", any: ["payroll.self", "payroll.view", "payroll.approve", "reports.payroll"] },
    { prefix: "/payroll/tax", any: ["payroll.self"] },
  ],
  quickActions: [{ href: "/payroll/payslips", label: "Payslip", icon: "indian-rupee", permission: "payroll.self", module: "payroll" }],
  apiLive: true,
  liveScreens: ["/payroll/payslips", "/payroll/tax"],
  endpoints: [
    "GET /api/v1/payroll/payslips",
    "GET /api/v1/payroll/payslips/{id}",
    "GET /api/v1/payroll/payslips/{id}/pdf",
    "GET /api/v1/payroll/tax",
    "PUT /api/v1/payroll/tax",
    "GET /api/v1/payroll/summary",
  ],
});
