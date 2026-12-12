// Role and permission names, copied from src/lib/rbac.ts so this folder has
// no server imports and the mobile app can copy it as is.
// Keep in sync with rbac.ts (src/lib/api/contract-check.ts fails to compile if they drift).

export const APP_ROLES = ["MD", "HR_ADMIN", "PAYROLL_ADMIN", "AUDITOR", "MANAGER", "EMPLOYEE"] as const;
export type AppRole = (typeof APP_ROLES)[number];

export const ROLE_LABEL: Record<AppRole, string> = {
  MD: "Managing Director",
  HR_ADMIN: "HR Admin",
  PAYROLL_ADMIN: "Payroll Admin",
  AUDITOR: "Auditor",
  MANAGER: "Supervisor",
  EMPLOYEE: "Employee",
};

export const PERMISSIONS = [
  "org.view",
  "org.manage",
  "org.statutory.manage",
  "settings.manage",
  "hierarchy.manage",
  "access.manage",
  "audit.view",
  "directory.view",
  "orgchart.view",
  "employee.view.all",
  "employee.view.team",
  "employee.manage",
  "attendance.self",
  "attendance.team",
  "attendance.all",
  "attendance.manage",
  "devices.manage",
  "leave.self",
  "leave.team",
  "leave.all",
  "leave.manage",
  "tasks.self",
  "tasks.assign",
  "tasks.viewAll",
  "timesheet.self",
  "timesheet.team",
  "payroll.self",
  "payroll.view",
  "payroll.run",
  "payroll.approve",
  "assets.self",
  "assets.manage",
  "reports.team",
  "reports.all",
  "reports.payroll",
  "approvals.inbox",
] as const;
export type CorePermission = (typeof PERMISSIONS)[number];
/**
 * Modules (leave, tasks, …) can add their own permission keys on the server
 * (src/lib/modules/<module>.ts). They reach the app as plain strings in
 * /me's permissions list, so the client type stays open for them.
 */
export type Permission = CorePermission | (string & {});

export const PROFILE_ACCESS = ["full", "work", "directory"] as const;
export type ProfileAccess = (typeof PROFILE_ACCESS)[number];

export const FIELD_VISIBILITY = ["full", "masked", "last4"] as const;
/** "none" never reaches the client: the field is sent as null instead. */
export type FieldVisibility = (typeof FIELD_VISIBILITY)[number];

export const EMPLOYEE_STATUSES = ["DRAFT", "INVITED", "ACTIVE", "ON_NOTICE", "EXITED"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const WORK_MODES = ["OFFICE", "ON_SITE", "FIELD"] as const;
export const BRANCH_TYPES = ["OFFICE", "FACTORY", "PROJECT_SITE", "WAREHOUSE"] as const;
export const GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export const MARITAL_STATUSES = ["SINGLE", "MARRIED", "DIVORCED", "WIDOWED"] as const;
export const PROBATION_STATUSES = ["NOT_APPLICABLE", "ON_PROBATION", "CONFIRMED", "EXTENDED"] as const;
export const BANK_ACCOUNT_TYPES = ["SAVINGS", "CURRENT", "SALARY"] as const;
export const PAYMENT_MODES = ["BANK_TRANSFER", "CHEQUE", "CASH"] as const;
export const SESSION_CHANNELS = ["WEB", "API", "JOB"] as const;

export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;

/** ISO 3166-2:IN style state / UT codes (same list as src/lib/constants/india.ts). */
export const STATE_CODES = [
  "AN", "AP", "AR", "AS", "BR", "CH", "CT", "DH", "DL", "GA", "GJ", "HR", "HP", "JK", "JH", "KA", "KL", "LA",
  "LD", "MP", "MH", "MN", "ML", "MZ", "NL", "OR", "PY", "PB", "SK", "TN", "TG", "TR", "UP", "UT", "WB",
] as const;
