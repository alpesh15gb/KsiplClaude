/* eslint-disable */
import type { IntakeStore, IntakeTx } from "../intake/ports.js";
import type { BiometricIntegrationRow, IngestInput, IngestStats, PunchSource, RawPunchRow, RecomputeJob } from "../types.js";
import type { DeviceListEntry } from "../ebioserver/logs.js";
import type { EbioClient } from "../ebioserver/soap.js";
/** BiometricIntegration columns the sync jobs read (Part D), on top of the intake row. */
export interface SyncIntegration extends BiometricIntegrationRow {
    pollEnabled: boolean;
    pollIntervalMin: number;
    backfillFrom: string | null;
    apiDateFormat: string;
    /** Poll GetDeviceLogsByLogId once per BiometricLocation (cursor per location) instead of Location = "". */
    pollPerLocation?: boolean;
    /**
     * LogId semantics (Part A 2.4 #14, UNKNOWN): "unknown" (default) and "exclusive" send the last id seen
     * (an inclusive server repeats one row, dedupe drops it); "inclusive" sends last id + 1.
     */
    logIdMode?: "unknown" | "inclusive" | "exclusive";
    logPageSize?: number;
    /** DIRECT (default): the cloud calls eBioServer. RELAY: the on-site relay runs the SOAP jobs, so cloud jobs skip it. */
    connectionMode?: "DIRECT" | "RELAY";
}
/** True when cloud-side SOAP jobs may call this integration directly. */
export declare const cloudCallsDirect: (i: {
    connectionMode?: "DIRECT" | "RELAY";
}) => boolean;
export type SyncKind = "device_logs_by_id" | "daily_reconcile" | "employee_codes" | "device_list" | "device_ping";
/** SyncCursor key: (tenant, integration, location, kind). locationCode null = whole integration. */
export interface CursorKey {
    tenantId: string;
    integrationId: string;
    locationCode: string | null;
    kind: SyncKind;
}
/** Part D SyncCursor (plus locationCode, see report: the model's unique would gain it). */
export interface SyncCursorRow extends CursorKey {
    cursorValue: string | null;
    lastRunAt: Date | null;
    lastSuccessAt: Date | null;
    lastError: string | null;
    consecutiveFailures: number;
}
export type RunOutcome = "OK" | "PARTIAL" | "FAILED" | "SKIPPED";
/** Part D SyncRunLog, written once with its final counts. */
export interface SyncRunLogRow {
    tenantId: string;
    integrationId: string | null;
    kind: SyncKind | string;
    params: Record<string, unknown>;
    startedAt: Date;
    finishedAt: Date | null;
    outcome: RunOutcome;
    stats: Record<string, unknown> | null;
    error: string | null;
}
/** Part D BiometricLocation. */
export interface BiometricLocationRow {
    id?: string;
    tenantId: string;
    integrationId: string;
    code: string;
    description: string | null;
    branchId?: string | null;
}
export type DeviceStatus = "ONLINE" | "OFFLINE" | "UNKNOWN" | "RETIRED";
/** Part D BiometricDevice columns the health job reads and writes. */
export interface SyncDeviceRow {
    id: string;
    tenantId: string;
    integrationId: string;
    serialNumber: string;
    name: string | null;
    locationId: string | null;
    locationCode?: string | null;
    branchId?: string | null;
    timezone: string | null;
    isAttendanceDevice: boolean;
    lastPingAt: Date | null;
    lastPunchAt: Date | null;
    offlineSince: Date | null;
    offlineAlertedAt: Date | null;
    status: DeviceStatus;
}
export interface DeviceHealthUpdate {
    deviceId: string;
    lastPingAt?: Date | null;
    status: DeviceStatus;
    offlineSince: Date | null;
    offlineAlertedAt: Date | null;
}
export interface DeviceUpsertResult {
    created: string[];
    updated: string[];
    /** Serials that were under another integration and now report here (Part A 5.9). */
    moved: Array<{
        serial: string;
        fromIntegrationId: string;
    }>;
}
export type SyncAlertType = "ebio.poll.failing" | "ebio.auth.failed" | "ebio.unparseable" | "ebio.webhook.low_coverage" | "ebio.device.offline" | "ebio.device.online" | "ebio.device.moved" | "ebio.reconcile.failed";
export interface SyncAlert {
    tenantId: string;
    integrationId: string;
    type: SyncAlertType;
    severity: "info" | "warning" | "critical";
    at: Date;
    details: Record<string, unknown>;
}
/** Storage port for sync bookkeeping. The app implements it with Prisma; src/sync/memory-store.ts in memory. */
export interface SyncStore {
    /** Active integrations of a tenant (all tenants when omitted). */
    listIntegrations(tenantId?: string): Promise<SyncIntegration[]>;
    getCursor(key: CursorKey): Promise<SyncCursorRow | null>;
    /** Upsert by key. */
    saveCursor(row: SyncCursorRow): Promise<void>;
    appendRunLog(row: SyncRunLogRow): Promise<void>;
    listLocations(tenantId: string, integrationId: string): Promise<BiometricLocationRow[]>;
    /** Upsert by (tenantId, integrationId, code); existing descriptions are not blanked. */
    upsertLocations(rows: BiometricLocationRow[]): Promise<void>;
    /** Upsert BiometricDevice by upper-cased serial from GetDeviceList (timezone only on create). Never deletes. */
    upsertDevices(tenantId: string, integrationId: string, devices: DeviceListEntry[]): Promise<DeviceUpsertResult>;
    /** Non-retired devices of the integration. */
    listDevices(tenantId: string, integrationId: string): Promise<SyncDeviceRow[]>;
    updateDeviceHealth(tenantId: string, updates: DeviceHealthUpdate[]): Promise<void>;
    /** Active identities on a date: (employeeId, ebioCode) of employees whose branch maps to this integration. */
    activeEmployeeCodes(tenantId: string, date: string, integrationId?: string): Promise<Array<{
        employeeId: string;
        ebioCode: string;
    }>>;
    raiseAlert(alert: SyncAlert): Promise<void>;
}
/** Same shape as IngestContext in src/intake/ingest.ts (documented in src/intake/ports.ts). */
export interface SyncIngestContext {
    tenantId: string;
    integration: BiometricIntegrationRow | null;
    source: PunchSource;
    deliveryId: string | null;
    now?: Date;
    notifyHr?: (tenantId: string, event: string, details: Record<string, unknown>) => Promise<void>;
}
/** `typeof ingestPunches`-compatible function, injected so jobs are testable without the intake module. */
export type IngestPunchesFn = (store: IntakeStore, ctx: SyncIngestContext, recs: IngestInput[], inTx?: (tx: IntakeTx, stats: IngestStats) => Promise<void>) => Promise<IngestStats & {
    insertedRows?: RawPunchRow[];
    recompute?: RecomputeJob[];
}>;
/** Everything a sync job needs. `client` builds one EbioClient per integration (credentials decrypted there). */
export interface SyncDeps {
    store: SyncStore;
    intakeStore: IntakeStore;
    ingest: IngestPunchesFn;
    client: (integ: SyncIntegration) => EbioClient | Promise<EbioClient>;
    now?: () => Date;
    log?: (event: string, fields: Record<string, unknown>) => void;
    /** Passed to ingest: told when late punches fall into a locked day. */
    notifyHr?: (tenantId: string, event: string, details: Record<string, unknown>) => Promise<void>;
}
/** Ingest context for an API source of one integration. */
export declare function ingestContext(deps: SyncDeps, integ: SyncIntegration, source: PunchSource, now: Date): SyncIngestContext;
export declare const nowOf: (deps: Pick<SyncDeps, "now">) => Date;
