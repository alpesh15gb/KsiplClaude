/* eslint-disable */
import { type SyncDeps } from "./ports.js";
/** Part B 2f: once per employee/date per 2 minutes. */
export declare const REFRESH_MIN_INTERVAL_MS: number;
/** In-memory limiter; a multi-instance app swaps in a shared one (same interface). */
export declare class RefreshLimiter {
    private readonly intervalMs;
    private readonly last;
    constructor(intervalMs?: number);
    /** True (and records the attempt) when the key may run now. */
    tryAcquire(key: string, now: Date): boolean;
}
export interface RefreshEmployeeDayInput {
    tenantId: string;
    date: string;
    /** Either the code valid on that date, or the employee (resolved through SyncStore.activeEmployeeCodes). */
    ebioCode?: string;
    employeeId?: string;
    /** Night shifts: also pull the next date (Part B 2f). */
    includeNextDay?: boolean;
}
export interface RefreshEmployeeDayResult {
    status: "OK" | "PARTIAL" | "RATE_LIMITED" | "NO_IDENTITY";
    ebioCode: string | null;
    perIntegration: Array<{
        integrationId: string;
        date: string;
        punches: string[];
        displayOnly: string[];
        firstIn: string | null;
        lastOut: string | null;
        inserted: number;
        duplicates: number;
        error?: string;
    }>;
    inserted: number;
}
export declare function refreshEmployeeDay(deps: SyncDeps, input: RefreshEmployeeDayInput, limiter?: RefreshLimiter): Promise<RefreshEmployeeDayResult>;
