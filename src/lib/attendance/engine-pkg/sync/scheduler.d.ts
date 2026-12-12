/* eslint-disable */
export type JobScope = "global" | "tenant" | "integration";
export interface JobDef {
    name: string;
    /** 5-field cron in Asia/Kolkata (minute hour day-of-month month day-of-week); null = triggered, not scheduled. */
    cron: string | null;
    /** Interval jobs: minutes from the integration setting (overrides cron for that integration). */
    intervalFrom?: "pollIntervalMin";
    /** Fixed interval in minutes with per-integration stable offset. */
    everyMin?: number;
    scope: JobScope;
    /** Template: <tenantId>, <integrationId>, <date>, <offset>, <identityId>. */
    singletonKey: string;
    retry: {
        limit: number;
        delaySec: number;
    } | null;
    /** Worker concurrency for this queue. Per-integration jobs: one runner per integration per kind. */
    concurrency: number;
    /** SOAP calls in flight per eBioServer for this job (Part B 3: at most 2). */
    soapInFlight?: number;
    note: string;
}
export declare const TIMEZONE = "Asia/Kolkata";
/** Part B 3 job table. */
export declare const JOBS: readonly JobDef[];
/** True when the 5-field cron matches the minute of `now` on the given zone's wall clock. Sunday = 0 or 7. */
export declare function cronMatches(cron: string, now: Date, tz?: string): boolean;
/** Stable minute offset in [0, interval) per integration (the tick's jitter). */
export declare function stableOffset(id: string, intervalMin: number): number;
/** Interval due check on whole minutes since the epoch (zone-independent for divisors of 60). */
export declare function intervalDue(now: Date, intervalMin: number, offset: number): boolean;
export interface SchedulerIntegration {
    id: string;
    tenantId: string;
    isActive: boolean;
    pollEnabled?: boolean;
    pollIntervalMin?: number;
}
export interface DueJob {
    name: string;
    singletonKey: string;
    tenantId?: string;
    integrationId?: string;
    data: Record<string, unknown>;
}
/**
 * Jobs due at this minute (excluding `ebio.tick` itself and triggered-only jobs). Per-integration jobs are
 * expanded for every active integration; tenant jobs for every tenant with one.
 */
export declare function jobsDue(now: Date, ctx: {
    integrations: SchedulerIntegration[];
    tenantIds?: string[];
}, jobs?: readonly JobDef[]): DueJob[];
