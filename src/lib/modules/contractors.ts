// Contract labour module: contractors, their workers on our sites, the monthly
// muster and wage sheet, and the principal employer's checks.
// See MODULES.md.
//
// Access:
//  - contractors.manage (HR Admin): contractors, workers, muster, verify wage sheets.
//  - contractors.view (MD, Payroll Admin, Auditor): everything, read-only.
//  - contractors.muster (Supervisor): mark the muster for workers on sites they manage.
import { defineModule, type ModulePermissionDef } from "./define";

// Typed `never` on purpose, same as assets.ts: core typings don't accept module keys yet.
export const CONTRACTORS_MANAGE = "contractors.manage" as never;
export const CONTRACTORS_VIEW = "contractors.view" as never;
export const CONTRACTORS_MUSTER = "contractors.muster" as never;

export const contractorsModule = defineModule({
  key: "contractors",
  label: "Contract labour",
  permissions: [
    { key: "contractors.manage", label: "Add contractors and their workers, keep the muster and verify wage sheets", roles: ["HR_ADMIN"] },
    { key: "contractors.view", label: "See contractors, workers, musters and wage sheets (read-only)", roles: ["MD", "PAYROLL_ADMIN", "AUDITOR"] },
    { key: "contractors.muster", label: "Mark the muster for contract workers on sites they manage", roles: ["MANAGER"] },
  ] satisfies ModulePermissionDef<string>[] as unknown as readonly ModulePermissionDef<never>[],
  nav: [
    { group: "Workforce", href: "/contractors", label: "Contract labour", icon: "hard-hat", any: [CONTRACTORS_MANAGE, CONTRACTORS_VIEW, CONTRACTORS_MUSTER], after: "/documents" },
  ],
  routes: [{ prefix: "/contractors", any: [CONTRACTORS_MANAGE, CONTRACTORS_VIEW, CONTRACTORS_MUSTER] }],
  endpoints: ["GET /api/v1/contractors/day?date=YYYY-MM-DD", "POST /api/v1/contractors/day"],
});
