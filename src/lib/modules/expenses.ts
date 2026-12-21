// Expenses module: expense claims with bills, salary advances and site cash (imprest),
// paid through payroll or outside it. See MODULES.md.
//
// Access:
//  - expenses.manage (HR Admin, payroll admin): everyone's claims and advances: approve, pay, put into payroll, settle site cash.
//  - expenses.view (MD, auditor): everyone's claims and advances, read-only, and the Excel.
//  - expenses.team (Supervisor): approve or send back their team's claims and advance requests.
//  - expenses.self (every employee): claim their own expenses and ask for an advance or site cash.
import { defineModule, type ModulePermissionDef } from "./define";

// Typed `never` on purpose, same as assets.ts: core typings don't accept module keys yet.
export const EXPENSES_MANAGE = "expenses.manage" as never;
export const EXPENSES_VIEW = "expenses.view" as never;
export const EXPENSES_TEAM = "expenses.team" as never;
export const EXPENSES_SELF = "expenses.self" as never;

export const expensesModule = defineModule({
  key: "expenses",
  label: "Expenses",
  permissions: [
    { key: "expenses.manage", label: "Approve and pay everyone's claims and advances, and put them into payroll", roles: ["HR_ADMIN", "PAYROLL_ADMIN"] },
    { key: "expenses.view", label: "See everyone's claims and advances (read-only)", roles: ["MD", "AUDITOR"] },
    { key: "expenses.team", label: "Approve their team's claims and advance requests", roles: ["MANAGER"] },
    { key: "expenses.self", label: "Claim their own expenses and ask for advances", roles: ["MD", "HR_ADMIN", "PAYROLL_ADMIN", "MANAGER", "EMPLOYEE"] },
  ] satisfies ModulePermissionDef<string>[] as unknown as readonly ModulePermissionDef<never>[],
  nav: [
    { group: "Workforce", href: "/expenses", label: "Expenses", icon: "receipt", any: [EXPENSES_MANAGE, EXPENSES_VIEW, EXPENSES_TEAM, EXPENSES_SELF], after: "/payroll" },
  ],
  routes: [
    { prefix: "/expenses", any: [EXPENSES_MANAGE, EXPENSES_VIEW, EXPENSES_TEAM, EXPENSES_SELF] },
  ],
  quickActions: [{ href: "/expenses", label: "Claim expense", icon: "receipt", permission: EXPENSES_SELF, module: "expenses" }],
});
