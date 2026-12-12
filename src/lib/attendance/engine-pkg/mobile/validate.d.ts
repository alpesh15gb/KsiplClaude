/* eslint-disable */
import type { IngestInput, IntakeFlag } from "../types.js";
import type { MobilePunchDetailRow } from "../intake/ports.js";
import { type FenceResult, type GeofenceRow } from "./geofence.js";
import type { MobileApprovalRule } from "./approval.js";
export type FlagOrBlock = "BLOCK" | "FLAG";
/**
 * Policy in force on the punch date (employee setting overrides branch; the loader resolves that, using
 * resolveMobilePunchAccess for mobilePunchEnabled).
 */
export interface MobilePunchSettings {
    mobilePunchEnabled: boolean;
    selfieRequired: boolean;
    /**
     * Outside the assigned fence. Default FLAG (client decision Dec 2026: store and send to manager + HR);
     * BLOCK = refuse with 422 (spec 5.4's original default, still available per branch/employee).
     */
    geofenceOutside?: FlagOrBlock;
    approvalRule?: MobileApprovalRule;
    mockLocation?: FlagOrBlock;
    lowAccuracy?: FlagOrBlock;
    maxAccuracyM?: number;
    gpsForgivenessM?: number;
    maxOutboxAgeDays?: number;
    clockSkewToleranceSec?: number;
    timezone?: string;
}
export declare const MOBILE_DEFAULTS: {
    geofenceOutside: FlagOrBlock;
    approvalRule: MobileApprovalRule;
    mockLocation: FlagOrBlock;
    lowAccuracy: FlagOrBlock;
    maxAccuracyM: number;
    gpsForgivenessM: number;
    maxOutboxAgeDays: number;
    clockSkewToleranceSec: number;
    clientAfterSentToleranceMs: number;
    timezone: string;
};
/** The request body (strict: no other field; employeeId always comes from the session). */
export interface MobilePunchBody {
    clientMutationId: string;
    direction: "IN" | "OUT";
    clientAt: string;
    sentAt: string;
    lat: number;
    lng: number;
    accuracyM: number;
    selfieDocumentId?: string;
    isMockLocation?: boolean;
    deviceRegistrationId?: string;
}
/** The selfie Document as the loader found it (null = not found in the tenant). */
export interface SelfieDocument {
    id: string;
    tenantId: string;
    employeeId: string | null;
}
export interface ValidateContext {
    tenantId: string;
    employeeId: string;
    serverNow: Date;
    fences: GeofenceRow[];
    selfieDocument: SelfieDocument | null;
}
export type RejectCode = "BAD_BODY" | "DISABLED" | "BAD_TIME" | "SELFIE_REQUIRED" | "SELFIE_NOT_FOUND" | "MOCK_LOCATION" | "LOW_ACCURACY" | "OUTSIDE_GEOFENCE";
export interface Rejection {
    ok: false;
    status: 400 | 403 | 422;
    code: RejectCode;
    message: string;
}
export interface Acceptance {
    ok: true;
    body: MobilePunchBody;
    punchLocal: string;
    ingestInput: IngestInput;
    detail: Omit<MobilePunchDetailRow, "dedupeKey">;
    flags: IntakeFlag[];
    fence: FenceResult;
    needsApproval: boolean;
    clockSkewSeconds: number;
}
export declare const MESSAGES: {
    readonly badBody: "Punch data is incomplete. Update the app and try again.";
    readonly disabled: "Phone punch is not switched on for you. Ask HR to turn it on, or use the biometric device.";
    readonly badTime: "Punch time is not valid. Raise a regularisation instead.";
    readonly selfieRequired: "Take a selfie to punch.";
    readonly selfieNotFound: "Selfie upload not found. Retake the selfie and punch again.";
    readonly mockLocation: "Your phone is using a fake location. Turn off any location-changing app and try again.";
    readonly lowAccuracy: (m: number) => string;
    readonly notRecorded: "Punch not recorded.";
};
/** Inputs for the per-employee HR switch (EmployeeSetting overrides the branch default; spec 5.4). */
export interface MobilePunchAccessInput {
    branchDefault?: boolean | null;
    employeeOverride?: boolean | null;
    enabledBy?: string | null;
    enabledAt?: Date | string | null;
}
export type MobilePunchAccessReason = "HR_ENABLED_FOR_EMPLOYEE" | "HR_DISABLED_FOR_EMPLOYEE" | "BRANCH_DEFAULT_ON" | "BRANCH_DEFAULT_OFF";
export interface MobilePunchAccess {
    enabled: boolean;
    reason: MobilePunchAccessReason;
    source: "EMPLOYEE" | "BRANCH";
    enabledBy: string | null;
    enabledAt: Date | string | null;
}
/** Employee override wins over the branch default; with neither, phone punch is off. */
export declare function resolveMobilePunchAccess(inp: MobilePunchAccessInput): MobilePunchAccess;
/** ISO 8601 date-time with seconds and an explicit zone (Z or +hh:mm), calendar-checked. Returns ms or null. */
export declare function parseIsoInstant(s: unknown): number | null;
/** Strict schema check (sketch 2h `Body ... .strict()`). Unknown fields such as employeeId are a 400. */
export declare function parseMobilePunchBody(input: unknown): {
    ok: true;
    body: MobilePunchBody;
} | Rejection;
/** punchLocal of a valid body: wall clock of clientAt in the policy zone (IST by default). */
export declare function punchLocalOf(body: Pick<MobilePunchBody, "clientAt">, tz?: string): string;
/**
 * Validate one punch against the policy on its date (1.6, sketch 2h). Order: schema 400, mobile off 403,
 * time 422, selfie 422, mock location, accuracy, geofence (BLOCK 422 / FLAG, the default, accepted with a flag).
 * needsApproval = OUTSIDE_GEOFENCE or MOCK_LOCATION (see approval.ts); otherwise the punch is auto-approved.
 */
export declare function validateMobilePunch(input: unknown, settings: MobilePunchSettings, ctx: ValidateContext): Rejection | Acceptance;
