/* eslint-disable */
import type { BiometricIntegrationRow, IngestInput, IngestStats, IntakeFlag, PunchSource, RawPunchRow, RecomputeJob } from "../types.js";
import type { IntakeStore, IntakeTx } from "../intake/ports.js";
import type { GeofenceRow } from "./geofence.js";
import { type ApproverDirectory, type MobileApprovalMode, type MobileApprovalRule, type MobileApprovalStatus, type MobileApprover } from "./approval.js";
import { type MobilePunchSettings, type SelfieDocument } from "./validate.js";
/** Same shape as IngestContext in src/intake/ingest.ts (see ports.ts). */
export interface MobileIngestContext {
    tenantId: string;
    integration: BiometricIntegrationRow | null;
    source: PunchSource;
    deliveryId: string | null;
    now?: Date;
}
/** Signature of ingestPunches (src/intake/ingest.ts), injected so tests can pass a fake. */
export type IngestFn = (store: IntakeStore, ctx: MobileIngestContext, recs: IngestInput[], inTx?: (tx: IntakeTx, stats: IngestStats) => Promise<void>) => Promise<IngestStats & {
    insertedRows: RawPunchRow[];
    recompute: RecomputeJob[];
}>;
/**
 * What the handler asks the approvals module to record for every accepted phone punch: PENDING (outside the fence
 * or mock location) to the listed approvers, or an AUTO_APPROVED row kept for HR's audit (approval.ts).
 */
export interface MobileApprovalRequest {
    tenantId: string;
    employeeId: string;
    userId: string | null;
    dedupeKey: string;
    punchLocal: string;
    direction: "IN" | "OUT";
    flags: IntakeFlag[];
    message: string;
    mode: MobileApprovalMode;
    status: Extract<MobileApprovalStatus, "PENDING" | "AUTO_APPROVED">;
    approvers: MobileApprover[];
    rule: MobileApprovalRule;
    reasons: IntakeFlag[];
    insideGeofence: boolean;
    geofenceId: string | null;
    distanceM: number | null;
}
export interface MobilePunchSession {
    tenantId: string;
    employeeId: string | null;
    userId: string | null;
}
export interface MobilePunchDeps {
    store: IntakeStore;
    ingest: IngestFn;
    /** Policy in force on the punch date ("yyyy-MM-dd"); employee overrides branch. */
    loadSettings(tenantId: string, employeeId: string, date: string): Promise<MobilePunchSettings>;
    /** Geofence rows of the employee's branch (EmployeeJob) and projects (ProjectMember) on that date. */
    loadGeofences(tenantId: string, employeeId: string, date: string): Promise<GeofenceRow[]>;
    /** Document by id within the tenant, or null. */
    findSelfieDocument(tenantId: string, documentId: string): Promise<SelfieDocument | null>;
    /**
     * Reporting manager user and HR approvers of the employee on that date. Absent: no manager known, HR by role
     * (HR_ADMIN) decides alone.
     */
    loadApprovers?(tenantId: string, employeeId: string, date: string): Promise<ApproverDirectory>;
    now?(): Date;
    /** Records the ApprovalRequest (PENDING or AUTO_APPROVED) inside the punch transaction; returns its id. */
    openApprovalRequest?(tx: IntakeTx, req: MobileApprovalRequest): Promise<string | null | void>;
}
export declare const HANDLER_MESSAGES: {
    readonly signIn: "Sign in again to punch.";
    readonly error: "Couldn't record the punch. Try again in a minute.";
    readonly duplicate: "This punch was already recorded.";
    readonly method: "Use POST to punch.";
};
/**
 * POST /api/attendance/mobile-punch (sketch 2h). 401 no session, 400 bad body, 200 DUPLICATE for a known
 * clientMutationId, 403 phone punch not switched on by HR, 422 validation (OfflineSyncLog REJECTED_VALIDATION,
 * nothing stored), 201 APPLIED (RawPunch MOBILE + MobilePunchDetail + ApprovalRequest + OfflineSyncLog in one
 * transaction; approvalStatus AUTO_APPROVED inside the fence, PENDING to manager + HR outside).
 */
export declare function createMobilePunchHandler(deps: MobilePunchDeps): (req: Request, session: MobilePunchSession | null) => Promise<Response>;
