/* eslint-disable */
import type { RecomputeJob } from "../types.js";
import { type SyncDeps, type SyncIntegration } from "./ports.js";
export declare const NIGHTLY_REPROCESS_DAYS = 7;
export declare const MANUAL_RECONCILE_MAX_DAYS = 31;
export declare const RECOMPUTE_BATCH_SIZE = 100;
/** Part B 2f: alert when the API saw at least 20 punches and the webhook/poller had under 95 % of them. */
export declare const LOW_COVERAGE_MIN_API = 20;
export declare const LOW_COVERAGE_RATIO = 0.95;
export interface LocationDayStats {
    locationCode: string;
    apiCount: number;
    inserted: number;
    duplicates: number;
    unparseable: number;
}
export interface ReconcileDateResult {
    integrationId: string;
    date: string;
    outcome: "OK" | "PARTIAL" | "FAILED";
    apiCount: number;
    inserted: number;
    duplicates: number;
    unparseable: number;
    /** duplicates / apiCount (1 when the API had nothing). Coverage of webhook + poller, not webhook alone. */
    coverage: number;
    perLocation: LocationDayStats[];
    /** "employeeId|yyyy-MM-dd" for every inserted punch's day (and what ingest asked to recompute). */
    recompute: Set<string>;
    error?: string;
}
/** Reconcile one date for one integration (Part B 2f reconcileDate). Throws after logging when a call fails. */
export declare function reconcileDate(deps: SyncDeps, integ: SyncIntegration, date: string, trigger: "schedule" | "manual" | "retry"): Promise<ReconcileDateResult>;
export interface NightlyResult {
    tenantId: string;
    dates: string[];
    results: ReconcileDateResult[];
    /** Dates to retry as `ebio.reconcile` (singletonKey recon:<integrationId>:<date>, 3 tries 10 min apart). */
    failed: Array<{
        integrationId: string;
        date: string;
        error: string;
    }>;
    /** Union of employee-dates to recompute from late finds. */
    recompute: Set<string>;
}
/** D-1..D-N in Asia/Kolkata, newest first. */
export declare function reconcileDates(now: Date, days?: number, tz?: string): string[];
/**
 * Part B 2f nightly reconcile: per active integration, per date, per location. A failing date never stops the
 * others; it is returned in `failed` for the `ebio.reconcile` retry job.
 */
export declare function nightlyReconcile(deps: SyncDeps, tenantId: string, opts?: {
    days?: number;
    dates?: string[];
}): Promise<NightlyResult>;
/** Inclusive manual range (HR "Reconcile from device", max 31 days). */
export declare function manualReconcileDates(from: string, to: string): string[];
export interface RecomputeRangeJob {
    name: "attendance.recomputeRange";
    singletonKey: string;
    data: {
        tenantId: string;
        dates: string[];
        employeeIds: string[];
    };
}
/**
 * Part B 2f / 3: re-process every active employee in batches of 100 over the window
 * (2,500 employees -> 25 jobs). `today` is the IST date the nightly runs for.
 */
export declare function planRecomputeBatches(tenantId: string, employeeIds: string[], dates: string[], today: string, size?: number): RecomputeRangeJob[];
/** "employeeId|date" set -> RecomputeJob rows. */
export declare function recomputeJobsFrom(tenantId: string, set: Iterable<string>, reason?: string): RecomputeJob[];
