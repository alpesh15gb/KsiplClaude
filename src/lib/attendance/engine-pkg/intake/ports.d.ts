/* eslint-disable */
import type { BiometricDeviceRow, BiometricIntegrationRow, EmployeeBiometricIdentityRow, RawPunchRow, RecomputeJob, WebhookDeliveryRow } from "../types.js";
/** MobilePunchDetail row (spec 14.2.4), written in the same transaction as its RawPunch. */
export interface MobilePunchDetailRow {
    tenantId: string;
    dedupeKey: string;
    employeeId: string;
    selfieDocumentId: string | null;
    lat: number;
    lng: number;
    accuracyM: number | null;
    insideGeofence: boolean;
    geofenceId: string | null;
    distanceM: number | null;
    isMockLocation: boolean;
    clientAt: Date;
    sentAt: Date;
    needsApproval: boolean;
}
/** OfflineSyncLog row keyed by (tenantId, clientMutationId). */
export interface OfflineSyncLogRow {
    tenantId: string;
    employeeId: string;
    clientMutationId: string;
    kind: "ATTENDANCE_PUNCH";
    outcome: "APPLIED" | "DUPLICATE" | "REJECTED_VALIDATION";
    message: string | null;
}
/** Operations available inside one database transaction. */
export interface IntakeTx {
    /** Which of these dedupe keys already exist for the tenant. */
    existingDedupeKeys(tenantId: string, keys: string[]): Promise<Set<string>>;
    /** Locked AttendanceDay rows among these (employeeId, date) pairs, returned as "employeeId|yyyy-MM-dd". */
    lockedDays(tenantId: string, pairs: {
        employeeId: string;
        date: string;
    }[]): Promise<Set<string>>;
    /** INSERT ... ON CONFLICT (tenantId, dedupeKey) DO NOTHING. Returns the number actually inserted. Never updates. */
    insertRawPunches(rows: RawPunchRow[]): Promise<number>;
    /** Upsert AttendanceRecomputeJob on (tenantId, employeeId, attendanceDate), notBefore = now + 60 s, capped at createdAt + 5 min. */
    enqueueRecompute(jobs: RecomputeJob[]): Promise<void>;
    /** lastPunchAt = greatest(lastPunchAt, value). */
    bumpDeviceLastPunch(updates: {
        deviceId: string;
        lastPunchAt: Date;
    }[]): Promise<void>;
    /** Append-only audit of one webhook request, written once with its final counts. */
    insertWebhookDelivery(row: WebhookDeliveryRow): Promise<void>;
    insertMobilePunchDetail(row: MobilePunchDetailRow): Promise<void>;
    insertOfflineSyncLog(row: OfflineSyncLogRow): Promise<void>;
}
export interface IntakeStore {
    findIntegrationByToken(pathToken: string): Promise<BiometricIntegrationRow | null>;
    listDevices(tenantId: string, integrationId: string): Promise<BiometricDeviceRow[]>;
    findIdentities(tenantId: string, ebioCodes: string[]): Promise<EmployeeBiometricIdentityRow[]>;
    findOfflineSyncLog(tenantId: string, clientMutationId: string): Promise<OfflineSyncLogRow | null>;
    /** Run fn in one transaction; throw to roll back. */
    transaction<T>(fn: (tx: IntakeTx) => Promise<T>): Promise<T>;
    /** Audit row written outside any transaction (rejections and rolled-back errors). Must never throw upward. */
    insertWebhookDeliveryStandalone(row: WebhookDeliveryRow): Promise<void>;
}
