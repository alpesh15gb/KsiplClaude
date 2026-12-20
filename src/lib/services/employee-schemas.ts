// Zod schemas, labels and small helpers for employee records (spec §4.4).
// Client-safe: no DB, crypto or Next.js server imports, so the add/edit forms
// can validate each step with the same rules the server enforces.
import { z } from "zod";
import { PATTERNS, BLOOD_GROUPS } from "@/lib/constants/india";

// ─── Result type shared by server actions and forms ────────────────────────

export type ActionResult<T = undefined> =
  | { ok: true; data?: T; message?: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

export function issuesToFieldErrors(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) {
    const key = i.path.map(String).join(".") || "_form";
    if (!out[key]) out[key] = i.message;
  }
  return out;
}

// ─── Building blocks ───────────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Optional text: "" means "not given". */
const opt = <T extends z.ZodType>(schema: T) => z.union([z.literal(""), schema]).optional();
const text = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`);
const dateStr = (msg = "Enter a valid date") => z.string().regex(DATE_RE, msg);

export const mobileField = z.string().trim().regex(PATTERNS.mobile, "Enter a 10-digit mobile number starting with 6, 7, 8 or 9");
export const emailField = z.string().trim().toLowerCase().max(120, "Keep this under 120 characters").pipe(z.email("Enter a valid email address"));
export const panField = z.string().trim().toUpperCase().regex(PATTERNS.pan, "PAN looks like ABCDE1234F (5 letters, 4 digits, 1 letter)");
export const ifscField = z.string().trim().toUpperCase().regex(PATTERNS.ifsc, "IFSC is 11 characters, like HDFC0001234 (5th character is 0)");
export const uanField = z.string().trim().regex(PATTERNS.uan, "UAN is 12 digits");
export const esicField = z.string().trim().regex(PATTERNS.esic, "ESIC IP number is 10 digits (or 17)");
export const aadhaarLast4Field = z.string().trim().regex(PATTERNS.aadhaarLast4, "Enter only the last 4 digits");
export const accountNumberField = z.string().trim().regex(PATTERNS.bankAccount, "Account number is 9 to 18 digits");
export const codeField = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9\-_/]{0,19}$/, "Use letters, digits, - or / (up to 20)");
export const biometricField = z.string().trim().regex(/^[A-Za-z0-9]{1,20}$/, "Use letters and digits only (up to 20)");

export const GENDERS = ["MALE", "FEMALE", "OTHER"] as const;
export const MARITAL = ["SINGLE", "MARRIED", "DIVORCED", "WIDOWED"] as const;
export const WORK_MODES = ["OFFICE", "ON_SITE", "FIELD"] as const;
export const ACCOUNT_TYPES = ["SAVINGS", "CURRENT", "SALARY"] as const;
export const PAYMENT_MODES = ["BANK_TRANSFER", "CHEQUE", "CASH"] as const;
export const PROBATION = ["NOT_APPLICABLE", "ON_PROBATION", "CONFIRMED", "EXTENDED"] as const;
/** Job changes HR can record from the profile (JOIN and REHIRE are system-created). */
export const JOB_CHANGE_TYPES = ["TRANSFER", "PROMOTION", "MANAGER_CHANGE", "TYPE_CHANGE", "REDESIGNATION"] as const;
export const PF_OPTIONS = ["CEILING", "FULL_WAGES", "FULL_WAGES_EMPLOYEE_ONLY", "EXCLUDED"] as const;
export const PF_OPTION_LABELS: Record<(typeof PF_OPTIONS)[number], string> = {
  CEILING: "On ceiling (up to the PF wage limit)",
  FULL_WAGES: "Full wages, employer matches",
  FULL_WAGES_EMPLOYEE_ONLY: "Full wages, employer on ceiling",
  EXCLUDED: "Excluded (no PF)",
};
export const STATUSES = ["DRAFT", "INVITED", "ACTIVE", "ON_NOTICE", "EXITED"] as const;

export const LABELS = {
  gender: { MALE: "Male", FEMALE: "Female", OTHER: "Other" } as Record<string, string>,
  marital: { SINGLE: "Single", MARRIED: "Married", DIVORCED: "Divorced", WIDOWED: "Widowed" } as Record<string, string>,
  workMode: { OFFICE: "Office", ON_SITE: "On site", FIELD: "Field" } as Record<string, string>,
  accountType: { SAVINGS: "Savings", CURRENT: "Current", SALARY: "Salary" } as Record<string, string>,
  paymentMode: { BANK_TRANSFER: "Bank transfer", CHEQUE: "Cheque", CASH: "Cash" } as Record<string, string>,
  probation: { NOT_APPLICABLE: "Not applicable", ON_PROBATION: "On probation", CONFIRMED: "Confirmed", EXTENDED: "Probation extended" } as Record<string, string>,
  changeType: {
    JOIN: "Joined",
    TRANSFER: "Transfer",
    PROMOTION: "Promotion",
    MANAGER_CHANGE: "Manager change",
    TYPE_CHANGE: "Employment type change",
    REDESIGNATION: "Re-designation",
    REHIRE: "Rehired",
  } as Record<string, string>,
  status: { DRAFT: "Draft", INVITED: "Invited", ACTIVE: "Active", ON_NOTICE: "On notice", EXITED: "Exited" } as Record<string, string>,
  lineStatus: { SCHEDULED: "Scheduled", APPLIED: "Applied", CANCELLED: "Cancelled", UNDONE: "Undone" } as Record<string, string>,
};

// ─── Masking (display only; never decrypts) ────────────────────────────────

export const maskPan = (last4: string | null | undefined) => (last4 ? `XXXXXX${last4}` : "—");
export const maskAadhaar = (last4: string | null | undefined) => (last4 ? `XXXX XXXX ${last4}` : "—");
export const maskAccount = (last4: string | null | undefined) => (last4 ? `XXXXXX${last4}` : "—");

// ─── Address ───────────────────────────────────────────────────────────────

export const addressSchema = z.object({
  line1: opt(text(120)),
  line2: opt(text(120)),
  city: opt(text(60)),
  district: opt(text(60)),
  stateCode: opt(z.string().trim().max(4)),
  pincode: opt(z.string().trim().regex(PATTERNS.pincode, "PIN code is 6 digits and can't start with 0")),
});
export type AddressInput = z.infer<typeof addressSchema>;

// ─── Add employee: 3 steps ─────────────────────────────────────────────────

export const basicsSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the full name as per PAN").max(120),
  preferredName: opt(text(60)),
  mobile: mobileField,
  workEmail: opt(emailField),
  gender: opt(z.enum(GENDERS)),
  dateOfBirth: opt(dateStr()),
  dateOfJoining: dateStr("Enter the date of joining"),
});

export const jobSchema = z.object({
  legalEntityId: z.string().min(1, "Choose the legal entity"),
  branchId: z.string().min(1, "Choose the branch or site"),
  departmentId: z.string().min(1, "Choose the department"),
  designationId: z.string().min(1, "Choose the designation"),
  gradeId: opt(z.string()),
  employmentTypeId: z.string().min(1, "Choose the employment type"),
  reportingManagerId: opt(z.string()),
  workMode: z.enum(WORK_MODES),
  code: codeField,
  codeEdited: z.boolean().default(false),
  biometricCode: opt(biometricField),
});

const statutoryBase = z.object({
  pan: opt(panField),
  aadhaarLast4: opt(aadhaarLast4Field),
  uan: opt(uanField),
  esicIp: opt(esicField),
  pfApplicable: z.boolean(),
  esiApplicable: z.boolean(),
  ptApplicable: z.boolean(),
  bankHolderName: opt(text(120)),
  bankAccountNumber: opt(accountNumberField),
  bankAccountConfirm: z.string().trim().optional(),
  ifsc: opt(ifscField),
  bankName: opt(text(80)),
  accountType: z.enum(ACCOUNT_TYPES).default("SAVINGS"),
});

type BankLike = { bankHolderName?: string; bankAccountNumber?: string; bankAccountConfirm?: string; ifsc?: string };
function refineBank(v: BankLike, ctx: z.RefinementCtx) {
  const any = !!(v.bankHolderName || v.bankAccountNumber || v.ifsc);
  if (!any) return;
  if (!v.bankHolderName) ctx.addIssue({ code: "custom", path: ["bankHolderName"], message: "Enter the account holder's name" });
  if (!v.bankAccountNumber) ctx.addIssue({ code: "custom", path: ["bankAccountNumber"], message: "Enter the account number" });
  if (!v.ifsc) ctx.addIssue({ code: "custom", path: ["ifsc"], message: "Enter the IFSC" });
  if (v.bankAccountNumber && (v.bankAccountConfirm ?? "").trim() !== v.bankAccountNumber)
    ctx.addIssue({ code: "custom", path: ["bankAccountConfirm"], message: "The two account numbers don't match" });
}

export const statutorySchema = statutoryBase.superRefine(refineBank);

export const createEmployeeSchema = z
  .object({
    ...basicsSchema.shape,
    ...jobSchema.shape,
    ...statutoryBase.shape,
    status: z.enum(["DRAFT", "ACTIVE"]),
  })
  .superRefine((v, ctx) => {
    refineBank(v, ctx);
    if (v.dateOfBirth && v.dateOfBirth >= v.dateOfJoining)
      ctx.addIssue({ code: "custom", path: ["dateOfBirth"], message: "Date of birth must be before the joining date" });
  });
export type CreateEmployeeInput = z.input<typeof createEmployeeSchema>;

// ─── Edit sections ─────────────────────────────────────────────────────────

export const personalSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the full name as per PAN").max(120),
  preferredName: opt(text(60)),
  dateOfBirth: opt(dateStr()),
  gender: opt(z.enum(GENDERS)),
  maritalStatus: opt(z.enum(MARITAL)),
  bloodGroup: opt(z.enum(BLOOD_GROUPS as [string, ...string[]])),
  nationality: opt(text(40)),
  fatherOrSpouseName: opt(text(120)),
  disabilityCategory: opt(text(80)),
});
export type PersonalInput = z.input<typeof personalSchema>;

export const contactSchema = z.object({
  mobile: mobileField,
  altMobile: opt(mobileField),
  personalEmail: opt(emailField),
  workEmail: opt(emailField),
  whatsappOptIn: z.boolean(),
  currentAddress: addressSchema,
  permanentAddress: addressSchema,
});
export type ContactInput = z.input<typeof contactSchema>;

export const statutoryEditSchema = z.object({
  pan: opt(panField), // blank = keep the stored PAN
  clearPan: z.boolean().default(false),
  aadhaarLast4: opt(aadhaarLast4Field),
  uan: opt(uanField),
  prevPfMemberId: opt(text(30)),
  /** PF account / member ID with this employer (from the ECR or the PF portal). */
  pfMemberId: opt(text(30)),
  esicIp: opt(esicField),
  pfApplicable: z.boolean(),
  esiApplicable: z.boolean(),
  ptApplicable: z.boolean(),
  vpfPercent: opt(z.string().regex(/^\d{1,2}$|^100$/, "Enter a whole percentage from 0 to 100")),
  pfOption: z.enum(PF_OPTIONS).default("CEILING"),
  /** VPF as a percent of PF wages, or a fixed rupee amount each month. */
  vpfMode: z.enum(["NONE", "PERCENT", "AMOUNT"]).default("NONE"),
  vpfAmount: opt(z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/, "Enter the monthly amount in rupees, like 2000")),
  internationalWorker: z.boolean().default(false),
  epsMember: z.boolean().default(true),
  higherPension: z.boolean().default(false),
  /** How salary is paid. Saved on the person and on their current bank account. */
  paymentMode: z.enum(PAYMENT_MODES).optional(),
}).superRefine((v, c) => {
  if (v.vpfMode === "PERCENT" && !v.vpfPercent) c.addIssue({ code: "custom", path: ["vpfPercent"], message: "Enter the VPF percentage" });
  if (v.vpfMode === "AMOUNT" && !v.vpfAmount) c.addIssue({ code: "custom", path: ["vpfAmount"], message: "Enter the monthly VPF amount" });
  if (v.higherPension && !v.epsMember) c.addIssue({ code: "custom", path: ["higherPension"], message: "Higher pension needs EPS membership" });
});
export type StatutoryEditInput = z.input<typeof statutoryEditSchema>;

export const bankEditSchema = z
  .object({
    holderName: z.string().trim().min(2, "Enter the account holder's name").max(120),
    accountNumber: accountNumberField,
    accountConfirm: z.string().trim(),
    ifsc: ifscField,
    bankName: opt(text(80)),
    branchName: opt(text(80)),
    accountType: z.enum(ACCOUNT_TYPES),
    paymentMode: z.enum(PAYMENT_MODES),
    effectiveFrom: dateStr("Enter the date this account applies from"),
  })
  .refine((v) => v.accountConfirm === v.accountNumber, { path: ["accountConfirm"], message: "The two account numbers don't match" });
export type BankEditInput = z.input<typeof bankEditSchema>;

export const emergencyContactSchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(80),
  relationship: z.string().trim().min(2, "Enter the relationship").max(40),
  mobile: mobileField,
});
export const emergencyContactsSchema = z.object({
  contacts: z.array(emergencyContactSchema).max(3, "You can keep up to 3 emergency contacts"),
});
export type EmergencyContactsInput = z.input<typeof emergencyContactsSchema>;

export const jobChangeSchema = z.object({
  changeType: z.enum(JOB_CHANGE_TYPES),
  effectiveFrom: dateStr("Enter the effective date"),
  legalEntityId: z.string().min(1, "Choose the legal entity"),
  branchId: z.string().min(1, "Choose the branch or site"),
  departmentId: z.string().min(1, "Choose the department"),
  designationId: z.string().min(1, "Choose the designation"),
  gradeId: opt(z.string()),
  employmentTypeId: z.string().min(1, "Choose the employment type"),
  costCentreId: opt(z.string()),
  reportingManagerId: opt(z.string()),
  dottedLineManagerId: opt(z.string()),
  workMode: z.enum(WORK_MODES),
  reason: opt(text(300)),
});
export type JobChangeInput = z.input<typeof jobChangeSchema>;

export const employmentDetailsSchema = z.object({
  biometricCode: opt(biometricField),
  /** When a changed Machine ID takes effect (punches from this date match the new ID). */
  machineIdFrom: opt(dateStr()),
  dateOfJoining: dateStr("Enter the date of joining"),
  probationStatus: z.enum(PROBATION),
  confirmationDueDate: opt(dateStr()),
  confirmationDate: opt(dateStr()),
  noticeDays: opt(z.string().regex(/^\d{1,3}$/, "Enter days as a number")),
  contractorName: opt(text(120)),
});
export type EmploymentDetailsInput = z.input<typeof employmentDetailsSchema>;

export const noticeSchema = z.object({
  lastWorkingDay: dateStr("Enter the last working day"),
  exitReasonId: opt(z.string()),
  note: opt(text(300)),
});
export type NoticeInput = z.input<typeof noticeSchema>;

export const exitSchema = z.object({
  dateOfExit: dateStr("Enter the last working day"),
  exitReasonId: z.string().min(1, "Choose the exit reason"),
  rehireEligible: z.boolean(),
  note: opt(text(300)),
});
export type ExitInput = z.input<typeof exitSchema>;

export const revealSchema = z.object({
  field: z.enum(["pan", "bank"]),
  reason: z.string().trim().max(200).optional(),
});

/** What employees may change themselves (spec §4.4 "Self" fields, per brief). */
export const selfServiceSchema = z.object({
  preferredName: opt(text(60)),
  bloodGroup: opt(z.enum(BLOOD_GROUPS as [string, ...string[]])),
  personalEmail: opt(emailField),
  currentAddress: addressSchema,
});
export type SelfServiceInput = z.input<typeof selfServiceSchema>;

// ─── Directory params ──────────────────────────────────────────────────────

export const DIRECTORY_SORTS = {
  name: "Name A–Z",
  "-name": "Name Z–A",
  code: "Employee ID",
  "-doj": "Newest joiners",
  doj: "Longest serving",
  department: "Department",
} as const;
export type DirectorySort = keyof typeof DIRECTORY_SORTS;

export type DirectoryParams = {
  q?: string;
  department?: string;
  branch?: string;
  designation?: string;
  entity?: string;
  type?: string;
  status?: string; // ACTIVE | DRAFT | INVITED | ON_NOTICE | EXITED | ALL
  sort?: string;
  page?: number;
  /** "biometric" = people who punch on the machine but have no Machine ID. */
  missing?: "biometric";
};

export function parseDirectoryParams(sp: Record<string, string | string[] | undefined>): DirectoryParams {
  const one = (k: string) => {
    const v = sp[k];
    const s = Array.isArray(v) ? v[0] : v;
    return s && s.trim() ? s.trim().slice(0, 100) : undefined;
  };
  const page = Number(one("page") ?? "1");
  return {
    q: one("q"),
    department: one("department"),
    branch: one("branch"),
    designation: one("designation"),
    entity: one("entity"),
    type: one("type"),
    status: one("status"),
    sort: one("sort"),
    missing: one("missing") === "biometric" ? "biometric" : undefined,
    page: Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1,
  };
}

// ─── Attendance settings (HR) ──────────────────────────────────────────────

export const attendanceSettingsSchema = z.object({
  /** "" = follow the branch setting. */
  attendanceSource: z.enum(["", "BIOMETRIC", "MOBILE", "BOTH"]).default(""),
  /** Geofence ids assigned to this person as their own punch locations. */
  punchLocationIds: z.array(z.string().min(1)).max(50, "Pick up to 50 punch locations").default([]),
});
export type AttendanceSettingsInput = z.input<typeof attendanceSettingsSchema>;

/** ESI is decided for a whole contribution period: 1 Apr to 30 Sep, or 1 Oct to 31 Mar. */
export const esiDecisionSchema = z.object({
  periodStart: dateStr("Pick the period").refine((s) => /-(04|10)-01$/.test(s), "A period starts on 1 April or 1 October"),
  covered: z.boolean(),
  periodStartWages: opt(z.string().trim().regex(/^\d{1,8}(\.\d{1,2})?$/, "Enter gross monthly wages in rupees")),
  reason: opt(text(200)),
});
export type EsiDecisionInput = z.input<typeof esiDecisionSchema>;
