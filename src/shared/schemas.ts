// HRMS API v1 contract: request and response schemas (zod) and their types.
// Only depends on zod, so the mobile app can copy or import this folder.
// Dates are ISO strings: timestamps "2026-12-10T08:30:00.000Z", calendar
// dates "2026-12-10".
import { z } from "zod";
import {
  APP_ROLES,
  BANK_ACCOUNT_TYPES,
  BLOOD_GROUPS,
  BRANCH_TYPES,
  EMPLOYEE_STATUSES,
  FIELD_VISIBILITY,
  GENDERS,
  MARITAL_STATUSES,
  PAYMENT_MODES,
  PERMISSIONS,
  PROBATION_STATUSES,
  PROFILE_ACCESS,
  SESSION_CHANNELS,
  STATE_CODES,
  WORK_MODES,
} from "./roles";

export const API_VERSION = "1.0.0";

// ─── Envelope & errors ─────────────────────────────────────────────────────

export const API_ERROR_CODES = [
  "outside_geofence",
  "selfie_required",
  "invalid_punch_time",
  "mock_location",
  "ENGINE_NOT_CONNECTED",
  "bad_request", // malformed JSON or query
  "validation_failed", // body/query failed checks; see `fields`
  "unauthenticated", // no / expired / revoked bearer token
  "invalid_credentials", // wrong login, OTP or account state
  "account_disabled",
  "forbidden", // signed in, but the role can't do this
  "not_found",
  "conflict",
  "rate_limited", // too many attempts; see Retry-After header
  "no_employee", // the account has no employee record (e.g. external auditor)
  "not_configured", // a feature needs company setup first (e.g. SMS sign-in codes)
  "internal",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    /** Field path ("emergencyContacts.0.mobile") -> message. Only for validation errors. */
    fields: z.record(z.string(), z.string()).optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const PageMetaSchema = z.object({
  nextCursor: z.string().nullable(),
  limit: z.number().int(),
  total: z.number().int(),
});
export type PageMeta = z.infer<typeof PageMetaSchema>;

/** Every success body is `{ data, meta? }`. */
export function envelope<T extends z.ZodTypeAny, M extends z.ZodTypeAny = z.ZodUndefined>(data: T, meta?: M) {
  return z.object({ data, meta: (meta ?? z.undefined()).optional() });
}

// ─── Building blocks ───────────────────────────────────────────────────────

const isoDateTime = z.string();
const isoDate = z.string(); // YYYY-MM-DD

export const RefSchema = z.object({ id: z.string(), name: z.string() });
export type Ref = z.infer<typeof RefSchema>;

export const CodedRefSchema = RefSchema.extend({ code: z.string().nullable() });
export type CodedRef = z.infer<typeof CodedRefSchema>;

export const AppRoleSchema = z.enum(APP_ROLES);
export const PermissionSchema = z.enum(PERMISSIONS);

/** Minimal person card (managers, department heads, org chart members). */
export const PersonRefSchema = z.object({
  id: z.string(),
  code: z.string(),
  fullName: z.string(),
  displayName: z.string(), // preferred name if set, else full name
  photoUrl: z.string().nullable(),
  designation: z.string().nullable(),
});
export type PersonRef = z.infer<typeof PersonRefSchema>;

/** Directory-level fields: what anyone with directory access may see. */
export const EmployeeSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  fullName: z.string(),
  preferredName: z.string().nullable(),
  displayName: z.string(),
  photoUrl: z.string().nullable(),
  designation: RefSchema.nullable(),
  department: RefSchema.nullable(),
  branch: CodedRefSchema.nullable(),
  workEmail: z.string().nullable(),
  status: z.enum(EMPLOYEE_STATUSES),
});
export type EmployeeSummary = z.infer<typeof EmployeeSummarySchema>;

/**
 * A sensitive value after the field-access rules: "full" = the real value,
 * "masked"/"last4" = e.g. "XXXXXX234E" or "XXXX XXXX 1234". When the viewer may
 * not see the field at all, the field itself is null.
 */
export const SensitiveValueSchema = z.object({
  visibility: z.enum(FIELD_VISIBILITY),
  value: z.string(),
  /** The viewer may reveal the full value (audited). Reveal endpoint: coming later. */
  canReveal: z.boolean(),
});
export type SensitiveValue = z.infer<typeof SensitiveValueSchema>;

export const AddressSchema = z.object({
  line1: z.string().trim().min(1, "Enter address line 1.").max(120),
  line2: z.string().trim().max(120).nullish(),
  city: z.string().trim().min(1, "Enter the city.").max(60),
  district: z.string().trim().max(60).nullish(),
  stateCode: z.enum(STATE_CODES, { message: "Pick a state." }),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, "PIN code must be 6 digits."),
});
export type Address = z.infer<typeof AddressSchema>;

export const EmergencyContactSchema = z.object({
  id: z.string(),
  name: z.string(),
  relationship: z.string(),
  mobile: z.string(),
});
export type EmergencyContact = z.infer<typeof EmergencyContactSchema>;

// ─── Employee detail ───────────────────────────────────────────────────────

export const EmployeeWorkSchema = z.object({
  legalEntity: RefSchema,
  grade: RefSchema.nullable(),
  employmentType: CodedRefSchema.nullable(),
  costCentre: CodedRefSchema.nullable(),
  contractorName: z.string().nullable(),
  workMode: z.enum(WORK_MODES),
  biometricCode: z.string().nullable(),
  dateOfJoining: isoDate.nullable(),
  confirmationDueDate: isoDate.nullable(),
  confirmationDate: isoDate.nullable(),
  probationStatus: z.enum(PROBATION_STATUSES),
  noticeDays: z.number().int().nullable(),
  dateOfExit: isoDate.nullable(),
});
export type EmployeeWork = z.infer<typeof EmployeeWorkSchema>;

export const EmployeePersonalContactSchema = z.object({
  mobile: z.string().nullable(),
  altMobile: z.string().nullable(),
  personalEmail: z.string().nullable(),
  whatsappOptIn: z.boolean(),
});

export const EmployeePersonalSchema = z.object({
  dateOfBirth: isoDate.nullable(),
  gender: z.enum(GENDERS).nullable(),
  maritalStatus: z.enum(MARITAL_STATUSES).nullable(),
  bloodGroup: z.string().nullable(),
  nationality: z.string(),
  fatherOrSpouseName: z.string().nullable(),
  disabilityCategory: z.string().nullable(),
  currentAddress: AddressSchema.partial().nullable(),
  permanentAddress: AddressSchema.partial().nullable(),
});

export const EmployeeStatutorySchema = z.object({
  pan: SensitiveValueSchema.nullable(),
  aadhaar: SensitiveValueSchema.nullable(),
  uan: SensitiveValueSchema.nullable(),
  prevPfMemberId: SensitiveValueSchema.nullable(),
  esicIp: SensitiveValueSchema.nullable(),
  pfApplicable: z.boolean(),
  esiApplicable: z.boolean(),
  ptApplicable: z.boolean(),
  vpfPercent: z.number().int().nullable(),
});

export const EmployeeBankSchema = z.object({
  holderName: z.string(),
  accountNumber: SensitiveValueSchema,
  ifsc: z.string(),
  bankName: z.string().nullable(),
  branchName: z.string().nullable(),
  accountType: z.enum(BANK_ACCOUNT_TYPES),
  paymentMode: z.enum(PAYMENT_MODES),
  effectiveFrom: isoDate,
});

/**
 * A profile as the viewer may see it. `access` says which groups were sent:
 * directory = summary + managers only; work = + work and (for a supervisor's
 * own team) personal contact; full = every group, sensitive fields per the
 * field-access table. Groups the viewer can't see are null.
 */
export const EmployeeDetailSchema = EmployeeSummarySchema.extend({
  access: z.enum(PROFILE_ACCESS),
  isSelf: z.boolean(),
  reportingManager: PersonRefSchema.nullable(),
  dottedLineManager: PersonRefSchema.nullable(),
  directReportsCount: z.number().int(),
  work: EmployeeWorkSchema.nullable(),
  personalContact: EmployeePersonalContactSchema.nullable(),
  personal: EmployeePersonalSchema.nullable(),
  statutory: EmployeeStatutorySchema.nullable(),
  bank: EmployeeBankSchema.nullable(),
  emergencyContacts: z.array(EmergencyContactSchema).nullable(),
});
export type EmployeeDetail = z.infer<typeof EmployeeDetailSchema>;

// ─── Auth ──────────────────────────────────────────────────────────────────

const deviceName = z.string().trim().max(100).optional();

export const LoginRequestSchema = z.object({
  identifier: z.string().trim().min(1, "Enter your email or mobile number.").max(200),
  password: z.string().min(1, "Enter your password.").max(200),
  deviceName,
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const OtpRequestSchema = z.object({
  phone: z.string().trim().min(10, "Enter a valid 10-digit mobile number.").max(20),
});
export type OtpRequest = z.infer<typeof OtpRequestSchema>;

/** POST/DELETE /api/v1/me/push-token: the Expo push token of this phone. */
export const PushTokenRequestSchema = z.object({
  token: z.string().trim().min(10).max(300),
  platform: z.enum(["ios", "android"]).optional(),
  deviceName: z.string().trim().max(100).optional(),
});
export type PushTokenRequest = z.infer<typeof PushTokenRequestSchema>;

/** POST /api/v1/contractors/day: a site supervisor's marks for one day. */
export const ContractDayMarkRequestSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  marks: z.array(z.object({ workerId: z.string().min(1), mark: z.enum(["P", "H", "A", "W", ""]) })).min(1).max(1000),
});
export type ContractDayMarkRequest = z.infer<typeof ContractDayMarkRequestSchema>;

export const OtpRequestResponseSchema = z.object({
  sent: z.literal(true),
  /** Only in development with OTP_DEV_ECHO=true. Never present in production. */
  devCode: z.string().optional(),
});
export type OtpRequestResponse = z.infer<typeof OtpRequestResponseSchema>;

export const OtpVerifySchema = z.object({
  phone: z.string().trim().min(10).max(20),
  code: z.string().trim().regex(/^[0-9]{6}$/, "Enter the 6-digit code."),
  deviceName,
});
export type OtpVerify = z.infer<typeof OtpVerifySchema>;

export const AuthUserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  mustChangePassword: z.boolean(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const LoginResponseSchema = z.object({
  token: z.string(),
  expiresAt: isoDateTime,
  user: AuthUserSchema,
  roles: z.array(AppRoleSchema),
  primaryRole: AppRoleSchema,
  permissions: z.array(PermissionSchema),
  employee: EmployeeSummarySchema.nullable(),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const SessionInfoSchema = z.object({
  id: z.string(),
  channel: z.enum(SESSION_CHANNELS),
  deviceName: z.string().nullable(),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
  createdAt: isoDateTime,
  lastSeenAt: isoDateTime,
  expiresAt: isoDateTime,
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof SessionInfoSchema>;

export const SignedOutSchema = z.object({ signedOut: z.literal(true) });
export type SignedOut = z.infer<typeof SignedOutSchema>;

// ─── Me ────────────────────────────────────────────────────────────────────

export const NavTabSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("link"),
    key: z.string(),
    label: z.string(),
    icon: z.string(), // lucide icon name
    href: z.string(), // web path, useful as a stable screen key
    comingSoon: z.boolean(),
  }),
  z.object({ kind: z.literal("plus"), key: z.literal("plus"), label: z.string(), icon: z.string() }),
]);
export type NavTab = z.infer<typeof NavTabSchema>;

export const QuickActionSchema = z.object({
  key: z.string(),
  label: z.string(),
  icon: z.string(),
  href: z.string(),
  module: z.string(),
  comingSoon: z.boolean(),
});
export type QuickAction = z.infer<typeof QuickActionSchema>;

export const BranchInfoSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(BRANCH_TYPES),
  city: z.string().nullable(),
  stateCode: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  geofenceRadiusM: z.number().int().nullable(),
});
export type BranchInfo = z.infer<typeof BranchInfoSchema>;

export const MeResponseSchema = z.object({
  user: AuthUserSchema,
  roles: z.array(AppRoleSchema),
  primaryRole: AppRoleSchema,
  permissions: z.array(PermissionSchema),
  employee: EmployeeSummarySchema.nullable(),
  manager: PersonRefSchema.nullable(),
  directReportsCount: z.number().int(),
  /** People in my team scope (direct, or all levels if the company says so). */
  teamCount: z.number().int(),
  tenant: z.object({ id: z.string(), name: z.string(), timezone: z.string(), managerScopeAllLevels: z.boolean() }),
  legalEntity: z.object({ id: z.string(), name: z.string(), tradeName: z.string().nullable(), logoUrl: z.string().nullable() }).nullable(),
  branch: BranchInfoSchema.nullable(),
  nav: z.object({ tabs: z.array(NavTabSchema), quickActions: z.array(QuickActionSchema) }),
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** PATCH /me/profile: only the fields an employee edits directly. Send just what changed. */
export const ProfilePatchSchema = z
  .strictObject({
    preferredName: z.string().trim().max(60).nullable().optional(),
    personalEmail: z.union([z.email("Enter a valid email address.").max(120), z.null()]).optional(),
    currentAddress: AddressSchema.nullable().optional(),
    bloodGroup: z.enum(BLOOD_GROUPS, { message: "Pick a blood group." }).nullable().optional(),
    /** Replaces the whole list (up to 3). */
    emergencyContacts: z
      .array(
        z.object({
          name: z.string().trim().min(1, "Enter a name.").max(80),
          relationship: z.string().trim().min(1, "Enter the relationship.").max(40),
          mobile: z.string().trim().regex(/^[6-9][0-9]{9}$/, "Mobile must be 10 digits starting 6-9."),
        }),
      )
      .max(3, "Add up to 3 emergency contacts.")
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "Send at least one field to change.",
    when: (payload) => payload.issues.length === 0, // don't pile on when keys were rejected
  });
export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;

// ─── Directory, team, org chart ────────────────────────────────────────────

export const EmployeeListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  departmentId: z.string().max(40).optional(),
  branchId: z.string().max(40).optional(),
  /** Comma-separated. Anything other than active people needs full employee access. */
  status: z.string().max(60).optional(),
  cursor: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type EmployeeListQuery = z.input<typeof EmployeeListQuerySchema>;

export const EmployeeListResponseSchema = envelope(z.array(EmployeeSummarySchema), PageMetaSchema);

export const TeamQuerySchema = z.object({
  /** direct = my direct reports (default); all = everyone below me (MD/HR: everyone in the company). */
  scope: z.enum(["direct", "all"]).default("direct"),
  /** MD/HR with scope=all: only this department. */
  departmentId: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type TeamQuery = z.input<typeof TeamQuerySchema>;

/** Today's planned shift from the roster (null when no shift plan exists). */
export const TeamShiftTodaySchema = z.object({
  name: z.string().nullable(),
  code: z.string().nullable(),
  startTime: z.string().nullable(), // "09:30" IST
  endTime: z.string().nullable(),
  weeklyOff: z.boolean(),
});
export type TeamShiftToday = z.infer<typeof TeamShiftTodaySchema>;

export const TeamMemberSchema = EmployeeSummarySchema.extend({
  reportingManagerId: z.string().nullable(),
  /** Set in the "everyone below me" view for people who report to someone else in my team. */
  reportingManagerName: z.string().nullable(),
  /** 1 = reports to me directly, 2 = reports to one of my reports, ... 0 = company view (MD/HR). */
  depth: z.number().int(),
  directReportsCount: z.number().int(),
  workMode: z.enum(WORK_MODES),
  /** Shown to supervisors for their own team (call / message). */
  mobile: z.string().nullable(),
  shiftToday: TeamShiftTodaySchema.nullable(),
  /** Today's attendance status code (P, A, MP ...) once attendance is connected; null until then. */
  attendanceToday: z.object({ code: z.string(), firstIn: isoDateTime.nullable() }).nullable(),
  /** Work allotted today. Placeholder (0/0) until the Tasks module is live. */
  work: z.object({ done: z.number().int(), pending: z.number().int() }),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;

export const TeamResponseSchema = z.object({
  /** direct = direct reports, all_levels = everyone below me, company = MD/HR company view. */
  scope: z.enum(["direct", "all_levels", "company"]),
  /** One page (50) of people, direct reports first. */
  members: z.array(TeamMemberSchema),
  /** People whose dotted-line (functional) manager is me (first page of the direct view only). */
  dottedLine: z.array(TeamMemberSchema),
  summary: z.object({ headcount: z.number().int(), onNotice: z.number().int(), probationDue: z.number().int() }),
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  hasMore: z.boolean(),
  /** The person may switch between "Direct reports" and "Everyone below me". */
  canSwitchScope: z.boolean(),
  /** MD/HR: pick a department instead of the switch. */
  companyView: z.boolean(),
  departmentId: z.string().nullable(),
  /** False until daily attendance is being calculated. */
  attendanceConnected: z.boolean(),
});
export type TeamResponse = z.infer<typeof TeamResponseSchema>;

export interface OrgNode {
  id: string;
  code: string;
  fullName: string;
  displayName: string;
  photoUrl: string | null;
  designation: Ref | null;
  department: Ref | null;
  branch: Ref | null;
  managerId: string | null;
  directReportsCount: number;
  /** Everyone below, any depth. */
  totalCount: number;
  /** May be shorter than directReportsCount when the tree was cut at `depth`: fetch with rootId. */
  children: OrgNode[];
}
export const OrgNodeSchema: z.ZodType<OrgNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    code: z.string(),
    fullName: z.string(),
    displayName: z.string(),
    photoUrl: z.string().nullable(),
    designation: RefSchema.nullable(),
    department: RefSchema.nullable(),
    branch: RefSchema.nullable(),
    managerId: z.string().nullable(),
    directReportsCount: z.number().int(),
    totalCount: z.number().int(),
    children: z.array(OrgNodeSchema),
  }),
);

export interface DepartmentNode {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  head: PersonRef | null;
  /** Active people in this department (not counting sub-departments). */
  headcount: number;
  members: PersonRef[];
  children: DepartmentNode[];
}
export const DepartmentNodeSchema: z.ZodType<DepartmentNode> = z.lazy(() =>
  z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    parentId: z.string().nullable(),
    head: PersonRefSchema.nullable(),
    headcount: z.number().int(),
    members: z.array(PersonRefSchema),
    children: z.array(DepartmentNodeSchema),
  }),
);

export const OrgChartQuerySchema = z.object({
  view: z.enum(["reporting", "department"]).default("reporting"),
  /** Reporting view: start at this person (their node and the levels below it). */
  rootId: z.string().max(40).optional(),
  /** Reporting view: levels to send (default 3 from the top, 2 under rootId), or "all". */
  depth: z.union([z.literal("all"), z.coerce.number().int().min(1).max(20)]).optional(),
});
export type OrgChartQuery = z.input<typeof OrgChartQuerySchema>;

export const OrgChartResponseSchema = z.discriminatedUnion("view", [
  z.object({
    view: z.literal("reporting"),
    total: z.number().int(),
    /** null = from the top of the organisation. */
    rootId: z.string().nullable(),
    /** Levels sent (below the person when rootId is set); null = everything. */
    depth: z.number().int().nullable(),
    roots: z.array(OrgNodeSchema),
  }),
  z.object({ view: z.literal("department"), total: z.number().int(), roots: z.array(DepartmentNodeSchema) }),
]);
export type OrgChartResponse = z.infer<typeof OrgChartResponseSchema>;

// ─── Approvals ─────────────────────────────────────────────────────────────

export const APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED", "WITHDRAWN", "CANCELLED", "AUTO_APPROVED"] as const;
export const APPROVAL_STEP_STATUSES = ["WAITING", "APPROVED", "REJECTED", "SKIPPED", "ESCALATED", "REASSIGNED"] as const;

export const ApprovalListQuerySchema = z.object({
  /** waiting = for my decision; done = decided by me; all = every open request (HR Admin / MD only). */
  tab: z.enum(["waiting", "done", "all"]).default("waiting"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
export type ApprovalListQuery = z.input<typeof ApprovalListQuerySchema>;

export const ApprovalStepSchema = z.object({
  id: z.string(),
  order: z.number().int(),
  approverId: z.string(),
  approverName: z.string(),
  status: z.enum(APPROVAL_STEP_STATUSES),
  decidedAt: isoDateTime.nullable(),
  comment: z.string().nullable(),
  actedByName: z.string().nullable(),
  isMe: z.boolean(),
});

export const ApprovalCardSchema = z.object({
  id: z.string(),
  module: z.string(), // "attendance", "leave", ...
  requestType: z.string(), // "MOBILE_PUNCH_OUTSIDE", ...
  typeLabel: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  createdAt: isoDateTime,
  decidedAt: isoDateTime.nullable(),
  requester: z
    .object({ id: z.string(), name: z.string(), code: z.string(), photoUrl: z.string().nullable(), designation: z.string().nullable(), department: z.string().nullable() })
    .nullable(),
  title: z.string(),
  when: z.string().nullable(),
  where: z.string().nullable(),
  reason: z.string().nullable(),
  /** Phone punches: where it was made and the nearest allowed location. */
  location: z
    .object({
      lat: z.number(),
      lng: z.number(),
      accuracyM: z.number().int().nullable(),
      mockLocation: z.boolean(),
      nearest: z.object({ name: z.string(), distanceM: z.number().int(), radiusM: z.number().int() }).nullable(),
    })
    .nullable(),
  currentStepOrder: z.number().int(),
  /** Parallel approvers at one step: ANY_ONE decides, or BOTH must approve. */
  mode: z.enum(["ANY_ONE", "BOTH"]),
  steps: z.array(ApprovalStepSchema),
  canDecide: z.boolean(),
  /** HR Admin / MD can step in and decide (POST /approvals/:id/step-in). */
  canStepIn: z.boolean().optional(),
  /** Can pass the waiting step to someone else (POST /approvals/:id/pass). */
  canPassOn: z.boolean().optional(),
  myDecision: z.object({ status: z.enum(APPROVAL_STEP_STATUSES), decidedAt: isoDateTime.nullable(), comment: z.string().nullable() }).nullable(),
});
export type ApprovalCard = z.infer<typeof ApprovalCardSchema>;

export const ApprovalListResponseSchema = envelope(
  z.array(ApprovalCardSchema),
  z.object({ tab: z.enum(["waiting", "done", "all"]), page: z.number().int(), pageSize: z.number().int(), total: z.number().int(), hasMore: z.boolean(), waitingCount: z.number().int() }),
);
export type ApprovalListMeta = z.infer<typeof ApprovalListResponseSchema>["meta"];

export const ApprovalDecisionRequestSchema = z
  .object({
    decision: z.enum(["approve", "reject"], { message: "Send approve or reject." }),
    comment: z.string().trim().max(500, "Keep the comment under 500 characters.").optional(),
  })
  .refine((v) => v.decision === "approve" || (v.comment?.length ?? 0) >= 3, { path: ["comment"], message: "Give a reason when rejecting." });
export type ApprovalDecisionRequest = z.infer<typeof ApprovalDecisionRequestSchema>;

export const ApprovalDecisionResponseSchema = z.object({
  id: z.string(),
  status: z.enum(APPROVAL_STATUSES),
  stepStatus: z.enum(APPROVAL_STEP_STATUSES),
  message: z.string(),
});
export type ApprovalDecisionResponse = z.infer<typeof ApprovalDecisionResponseSchema>;

// ─── Account ───────────────────────────────────────────────────────────────

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, "Enter your current password.").max(200),
  newPassword: z.string().min(8, "Use at least 8 characters.").max(200),
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const ChangePasswordResponseSchema = z.object({
  changed: z.literal(true),
  /** Every other signed-in device is signed out; this token keeps working. */
  otherSessionsSignedOut: z.number().int(),
});
export type ChangePasswordResponse = z.infer<typeof ChangePasswordResponseSchema>;

// ─── Masters & modules ─────────────────────────────────────────────────────

export const MasterItemSchema = z.object({ id: z.string(), name: z.string(), code: z.string().nullable() });
export type MasterItem = z.infer<typeof MasterItemSchema>;

export const MastersSchema = z.object({
  departments: z.array(MasterItemSchema.extend({ parentId: z.string().nullable() })),
  designations: z.array(MasterItemSchema),
  branches: z.array(MasterItemSchema),
  legalEntities: z.array(MasterItemSchema),
  employmentTypes: z.array(MasterItemSchema),
  grades: z.array(MasterItemSchema),
});
export type Masters = z.infer<typeof MastersSchema>;

export const MODULE_KEYS = [
  "people",
  "org_chart",
  "profile",
  "attendance",
  "leave",
  "timesheets",
  "tasks",
  "payroll",
  "assets",
  "reports",
] as const;
export type ModuleKey = (typeof MODULE_KEYS)[number];

export const ModuleInfoSchema = z.object({
  key: z.enum(MODULE_KEYS),
  name: z.string(),
  status: z.enum(["live", "coming_soon"]),
  description: z.string(),
  /** The signed-in person's roles give access to it (once live). */
  available: z.boolean(),
});
export type ModuleInfo = z.infer<typeof ModuleInfoSchema>;

export const ModulesResponseSchema = z.object({ modules: z.array(ModuleInfoSchema) });
export type ModulesResponse = z.infer<typeof ModulesResponseSchema>;

export const HealthSchema = z.object({ ok: z.literal(true), version: z.string(), api: z.literal("v1"), time: isoDateTime });
export type Health = z.infer<typeof HealthSchema>;
