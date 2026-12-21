// Employee documents module: ID proofs, certificates, licences and letters, with
// expiry reminders. See MODULES.md.
//
// Access:
//  - documents.manage (HR Admin): everyone's documents: upload, verify, replace, download, expiry report.
//  - documents.view (MD): everyone's documents and the expiry report, read-only.
//  - documents.team (Supervisor): which documents their team has and when they expire, no files.
//  - documents.self (every employee): their own documents; what they upload waits for HR to verify.
import { defineModule, type ModulePermissionDef } from "./define";

// Typed `never` on purpose, same as assets.ts: core typings don't accept module keys yet.
export const DOCUMENTS_MANAGE = "documents.manage" as never;
export const DOCUMENTS_VIEW = "documents.view" as never;
export const DOCUMENTS_TEAM = "documents.team" as never;
export const DOCUMENTS_SELF = "documents.self" as never;

export const documentsModule = defineModule({
  key: "documents",
  label: "Documents",
  permissions: [
    { key: "documents.manage", label: "Upload, verify and download everyone's documents", roles: ["HR_ADMIN"] },
    { key: "documents.view", label: "See everyone's documents and expiry dates (read-only)", roles: ["MD"] },
    { key: "documents.team", label: "See which documents their team has and when they expire", roles: ["MANAGER"] },
    { key: "documents.self", label: "See and upload their own documents", roles: ["MD", "HR_ADMIN", "PAYROLL_ADMIN", "MANAGER", "EMPLOYEE"] },
  ] satisfies ModulePermissionDef<string>[] as unknown as readonly ModulePermissionDef<never>[],
  nav: [
    { group: "Workforce", href: "/documents", label: "Documents", icon: "file-text", any: [DOCUMENTS_MANAGE, DOCUMENTS_VIEW, DOCUMENTS_TEAM, DOCUMENTS_SELF], after: "/assets" },
  ],
  routes: [
    { prefix: "/documents", any: [DOCUMENTS_MANAGE, DOCUMENTS_VIEW, DOCUMENTS_TEAM, DOCUMENTS_SELF] },
  ],
});
