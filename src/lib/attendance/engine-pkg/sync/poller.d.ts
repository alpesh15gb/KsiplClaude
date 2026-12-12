/* eslint-disable */
import { type CursorKey, type SyncAlertType, type SyncCursorRow, type SyncDeps, type SyncIntegration } from "./ports.js";
export declare const POLL_PAGE = 500;
export declare const MAX_PAGES_PER_RUN = 40;
/** Fresh cursor row for a key. */
export declare function emptyCursor(key: CursorKey): SyncCursorRow;
/**
 * Part B 2e: skip runs until lastRunAt + min(interval * 2^failures, 60 min). Part A 3: 5 consecutive failures
 * keep the circuit open for at least 15 minutes.
 */
export declare function dueAfterBackoff(cur: SyncCursorRow | null, intervalMin: number, now: Date): boolean;
/** Next LogId to send. Unknown/exclusive: last id seen (never last + 1 on an unknown server: it could skip a log). */
export declare function nextLogIdToRequest(lastSeen: bigint | null, mode?: SyncIntegration["logIdMode"]): bigint;
/**
 * Record a failed run on the cursor (Part A 3: lastError, consecutiveFailures). Alerts: AUTH immediately
 * (pause and re-enter credentials), other failures at 3 and every 36 after (Part B 2e).
 */
export declare function recordFailure(deps: SyncDeps, integ: SyncIntegration, cur: SyncCursorRow, e: unknown, alertType: SyncAlertType, now: Date): Promise<SyncCursorRow>;
/** Clear the failure streak after a successful run. */
export declare function recordSuccess(deps: SyncDeps, cur: SyncCursorRow, now: Date, cursorValue?: string | null): Promise<SyncCursorRow>;
/** Load or create the cursor, mark lastRunAt. Returns null when backoff says not yet. */
export declare function startRun(deps: SyncDeps, key: CursorKey, intervalMin: number, now: Date, force: boolean): Promise<SyncCursorRow | null>;
export interface PollLocationResult {
    locationCode: string | null;
    outcome: "OK" | "PARTIAL" | "FAILED" | "SKIPPED";
    pages: number;
    pulled: number;
    inserted: number;
    duplicates: number;
    unparseable: number;
    skippedBeforeBackfill: number;
    cursorFrom: string | null;
    cursorTo: string | null;
    error?: string;
}
export interface PollResult {
    integrationId: string;
    skipped?: "inactive" | "poll_disabled";
    locations: PollLocationResult[];
}
export interface PollOptions {
    /** Ignore backoff (manual "Pull now"). */
    force?: boolean;
    maxPages?: number;
}
/** Part B 2e: one run of the backstop poller for one integration. */
export declare function pollDeviceLogs(deps: SyncDeps, integ: SyncIntegration, opts?: PollOptions): Promise<PollResult>;
/** Poll every active integration of a tenant (or all tenants); one integration's failure never stops another. */
export declare function pollAllIntegrations(deps: SyncDeps, tenantId?: string, opts?: PollOptions): Promise<PollResult[]>;
