// HRMS API v1 contract: Assets (spec §10). zod only, shared with the mobile app.
// Timestamps are ISO 8601 UTC; calendar dates are "YYYY-MM-DD". Money is integer
// paise (₹1 = 100) and is sent only to people who may see the register.
import { z } from "zod";

// ─── Enums ─────────────────────────────────────────────────────────────────

export const ASSET_STATUSES = ["IN_STOCK", "ISSUED", "IN_REPAIR", "LOST", "RETIRED"] as const;
export type AssetStatusKey = (typeof ASSET_STATUSES)[number];

export const ASSET_CONDITIONS = ["NEW", "GOOD", "FAIR", "DAMAGED", "NOT_WORKING"] as const;
export type AssetConditionKey = (typeof ASSET_CONDITIONS)[number];

export const ASSET_REQUEST_STATUSES = ["PENDING", "APPROVED", "REJECTED", "WITHDRAWN", "FULFILLED"] as const;
export type AssetRequestStatusKey = (typeof ASSET_REQUEST_STATUSES)[number];

export const ASSET_REQUEST_REASONS = ["NEW_JOINER", "REPLACEMENT", "PROJECT_NEED", "OTHER"] as const;
export type AssetRequestReasonKey = (typeof ASSET_REQUEST_REASONS)[number];

export const ASSET_EVENT_TYPES = [
  "ADDED", "EDITED", "ISSUED", "RETURNED", "SENT_TO_REPAIR", "BACK_FROM_REPAIR", "MARKED_LOST", "FOUND", "RETIRED",
] as const;
export type AssetEventTypeKey = (typeof ASSET_EVENT_TYPES)[number];

/** Plain-English labels, the same on web and mobile. */
export const ASSET_STATUS_LABEL: Record<AssetStatusKey, string> = {
  IN_STOCK: "In stock",
  ISSUED: "Issued",
  IN_REPAIR: "In repair",
  LOST: "Lost",
  RETIRED: "Retired",
};
export const ASSET_CONDITION_LABEL: Record<AssetConditionKey, string> = {
  NEW: "New",
  GOOD: "Good",
  FAIR: "Fair",
  DAMAGED: "Damaged",
  NOT_WORKING: "Not working",
};
export const ASSET_REQUEST_STATUS_LABEL: Record<AssetRequestStatusKey, string> = {
  PENDING: "Waiting for approval",
  APPROVED: "Approved, HR will issue it",
  REJECTED: "Not approved",
  WITHDRAWN: "Withdrawn",
  FULFILLED: "Issued to you",
};
export const ASSET_REQUEST_REASON_LABEL: Record<AssetRequestReasonKey, string> = {
  NEW_JOINER: "New joiner",
  REPLACEMENT: "Replacement",
  PROJECT_NEED: "Project need",
  OTHER: "Other",
};

// ─── Building blocks ───────────────────────────────────────────────────────

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-24.");

export const AssetCategorySchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  icon: z.string(),
  description: z.string().nullable(),
  requestable: z.boolean(),
  isActive: z.boolean(),
});
export type AssetCategoryView = z.infer<typeof AssetCategorySchema>;

export const AssetPersonSchema = z.object({ id: z.string(), name: z.string(), code: z.string(), designation: z.string().nullable() });
export type AssetPerson = z.infer<typeof AssetPersonSchema>;

/** One asset in a list. purchaseCostPaise is null for people who can't see the register. */
export const AssetListItemSchema = z.object({
  id: z.string(),
  tag: z.string(),
  name: z.string(),
  category: z.object({ id: z.string(), code: z.string(), name: z.string(), icon: z.string() }),
  serialNumber: z.string().nullable(),
  make: z.string().nullable(),
  model: z.string().nullable(),
  status: z.enum(ASSET_STATUSES),
  condition: z.enum(ASSET_CONDITIONS),
  branch: z.object({ id: z.string(), name: z.string() }).nullable(),
  locationNote: z.string().nullable(),
  holder: AssetPersonSchema.nullable(),
  /** When the current holder got it. */
  issuedAt: z.string().nullable(),
  expectedReturn: dateKey.nullable(),
  purchaseDate: dateKey.nullable(),
  purchaseCostPaise: z.number().int().nullable(),
  warrantyEnd: dateKey.nullable(),
});
export type AssetListItem = z.infer<typeof AssetListItemSchema>;

/** An asset someone holds now ("My assets", team view, profile). */
export const HeldAssetSchema = z.object({
  assignmentId: z.string(),
  assetId: z.string(),
  tag: z.string(),
  name: z.string(),
  category: z.object({ id: z.string(), name: z.string(), icon: z.string() }),
  serialNumber: z.string().nullable(),
  makeModel: z.string().nullable(),
  issuedAt: z.string(),
  conditionAtIssue: z.enum(ASSET_CONDITIONS),
  expectedReturn: dateKey.nullable(),
  issueNote: z.string().nullable(),
});
export type HeldAsset = z.infer<typeof HeldAssetSchema>;

/** One stretch of time a person held an asset (per-asset and per-employee history). */
export const AssetAssignmentViewSchema = z.object({
  id: z.string(),
  asset: z.object({ id: z.string(), tag: z.string(), name: z.string(), categoryName: z.string() }),
  employee: AssetPersonSchema,
  issuedAt: z.string(),
  issuedBy: z.string().nullable(),
  conditionAtIssue: z.enum(ASSET_CONDITIONS),
  issueNote: z.string().nullable(),
  expectedReturn: dateKey.nullable(),
  returnedAt: z.string().nullable(),
  returnedBy: z.string().nullable(),
  conditionAtReturn: z.enum(ASSET_CONDITIONS).nullable(),
  returnNote: z.string().nullable(),
});
export type AssetAssignmentView = z.infer<typeof AssetAssignmentViewSchema>;

export const AssetEventViewSchema = z.object({
  id: z.string(),
  type: z.enum(ASSET_EVENT_TYPES),
  at: z.string(),
  by: z.string().nullable(),
  employee: z.object({ id: z.string(), name: z.string() }).nullable(),
  title: z.string(),
  note: z.string().nullable(),
});
export type AssetEventView = z.infer<typeof AssetEventViewSchema>;

export const AssetDetailSchema = AssetListItemSchema.extend({
  notes: z.string().nullable(),
  retiredAt: z.string().nullable(),
  retiredReason: z.string().nullable(),
  createdAt: z.string(),
  assignments: z.array(AssetAssignmentViewSchema),
  events: z.array(AssetEventViewSchema),
});
export type AssetDetail = z.infer<typeof AssetDetailSchema>;

export const AssetRequestViewSchema = z.object({
  id: z.string(),
  employee: AssetPersonSchema,
  category: z.object({ id: z.string(), name: z.string(), icon: z.string() }),
  reasonKind: z.enum(ASSET_REQUEST_REASONS),
  reason: z.string(),
  neededBy: dateKey.nullable(),
  status: z.enum(ASSET_REQUEST_STATUSES),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  decisionComment: z.string().nullable(),
  /** "Step 1 of 2: Deepa Iyer" while waiting. */
  waitingOn: z.string().nullable(),
  steps: z.array(z.object({ order: z.number().int(), name: z.string(), status: z.string(), decidedAt: z.string().nullable(), comment: z.string().nullable() })),
  fulfilledAsset: z.object({ id: z.string(), tag: z.string(), name: z.string() }).nullable(),
  fulfilledAt: z.string().nullable(),
});
export type AssetRequestView = z.infer<typeof AssetRequestViewSchema>;

// ─── Requests (bodies) ─────────────────────────────────────────────────────

/** POST /api/v1/assets/requests */
export const AssetRequestBodySchema = z.strictObject({
  categoryId: z.string({ error: "Pick what you need." }).trim().min(1, "Pick what you need.").max(40),
  reasonKind: z.enum(ASSET_REQUEST_REASONS).default("OTHER"),
  reason: z.string({ error: "Tell HR why you need it (a few words)." }).trim().min(3, "Tell HR why you need it (a few words).").max(500, "Keep the reason under 500 characters."),
  neededBy: dateKey.nullish(),
});
export type AssetRequestBody = z.input<typeof AssetRequestBodySchema>;

/** POST /api/v1/assets/{id}/issue (assets.manage) */
export const AssetIssueBodySchema = z.strictObject({
  employeeId: z.string({ error: "Pick who gets it." }).trim().min(1, "Pick who gets it.").max(40),
  condition: z.enum(ASSET_CONDITIONS).optional(),
  note: z.string().trim().max(500).nullish(),
  expectedReturn: dateKey.nullish(),
  /** Fulfils this approved request. */
  requestId: z.string().trim().max(40).nullish(),
});
export type AssetIssueBody = z.input<typeof AssetIssueBodySchema>;

/** POST /api/v1/assets/{id}/return (assets.manage) */
export const AssetReturnBodySchema = z.strictObject({
  condition: z.enum(ASSET_CONDITIONS, { error: "Pick the condition it came back in." }),
  note: z.string().trim().max(500).nullish(),
  branchId: z.string().trim().max(40).nullish(),
});
export type AssetReturnBody = z.input<typeof AssetReturnBodySchema>;

/** GET /api/v1/assets query (assets.manage / assets.view) */
export const AssetListQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  status: z.enum(ASSET_STATUSES).optional(),
  categoryId: z.string().trim().max(40).optional(),
  branchId: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
});
export type AssetListQuery = z.input<typeof AssetListQuerySchema>;

// ─── Responses ─────────────────────────────────────────────────────────────

/** GET /api/v1/assets/mine */
export const MyAssetsResponseSchema = z.object({
  assets: z.array(HeldAssetSchema),
  requests: z.array(AssetRequestViewSchema),
});
export type MyAssetsResponse = z.infer<typeof MyAssetsResponseSchema>;
