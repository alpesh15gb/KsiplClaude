/* eslint-disable */
import type { BiometricDeviceRow, BiometricIntegrationRow, IngestInput, IngestStats, PunchSource, RawPunchRow, RecomputeJob } from "../types.js";
import type { IntakeStore, IntakeTx } from "./ports.js";
export interface IngestContext {
    tenantId: string;
    integration: BiometricIntegrationRow | null;
    source: PunchSource;
    deliveryId: string | null;
    now?: Date;
    /** Optional (addition to the ports.ts comment): told after commit when new punches fell into a locked day. */
    notifyHr?: (tenantId: string, event: string, details: Record<string, unknown>) => Promise<void>;
}
export type IngestResult = IngestStats & {
    /** Rows offered to insertRawPunches after the existing-key check (in a concurrent race a few may have lost). */
    insertedRows: RawPunchRow[];
    recompute: RecomputeJob[];
};
/** Device lookup scoped to one integration: serial first, else a device name unique within the integration (API rows). */
export declare function deviceResolver(devices: BiometricDeviceRow[]): (serial?: string, name?: string) => BiometricDeviceRow | undefined;
/**
 * Insert-only intake (spec 14.1). An existing dedupeKey is a duplicate and nothing is written; first wins within a
 * batch. New mapped rows that are not LOCKED_PERIOD / FUTURE_TIME / CLOCK_SKEW (MOBILE CLOCK_SKEW does not exclude)
 * enqueue recompute for the punch date and the day before. inTx runs inside the same transaction (delivery audit,
 * MobilePunchDetail, OfflineSyncLog).
 */
export declare function ingestPunches(store: IntakeStore, ctx: IngestContext, recs: IngestInput[], inTx?: (tx: IntakeTx, stats: IngestStats) => Promise<void>): Promise<IngestResult>;
