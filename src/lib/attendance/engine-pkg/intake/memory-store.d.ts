/* eslint-disable */
import type { BiometricDeviceRow, BiometricIntegrationRow, EmployeeBiometricIdentityRow, RawPunchRow, RecomputeJob, WebhookDeliveryRow } from "../types.js";
import type { IntakeStore, IntakeTx, MobilePunchDetailRow, OfflineSyncLogRow } from "./ports.js";
export interface MemoryIntakeSeed {
    integrations?: BiometricIntegrationRow[];
    devices?: BiometricDeviceRow[];
    identities?: EmployeeBiometricIdentityRow[];
    /** Locked AttendanceDay rows. */
    lockedDays?: {
        tenantId: string;
        employeeId: string;
        date: string;
    }[];
    rawPunches?: RawPunchRow[];
    offlineSyncLogs?: OfflineSyncLogRow[];
    /** Clock used for recompute debounce (notBefore). */
    now?: () => Date;
}
/** AttendanceRecomputeJob as the memory store keeps it (debounce 60 s, capped at createdAt + 5 min). */
export interface StoredRecomputeJob extends RecomputeJob {
    notBefore: Date;
    createdAt: Date;
}
type TxMethod = keyof IntakeTx;
export interface MemoryIntakeStore extends IntakeStore {
    rawPunches(): readonly RawPunchRow[];
    /** All deliveries, transactional and standalone, in insert order. */
    deliveries(): readonly WebhookDeliveryRow[];
    recomputeJobs(): StoredRecomputeJob[];
    devices(): BiometricDeviceRow[];
    mobilePunchDetails(): readonly MobilePunchDetailRow[];
    offlineSyncLogs(): readonly OfflineSyncLogRow[];
    /** Number of committed / rolled-back transactions. */
    txStats(): {
        committed: number;
        rolledBack: number;
    };
    addIntegration(row: BiometricIntegrationRow): void;
    addDevice(row: BiometricDeviceRow): void;
    addIdentity(row: EmployeeBiometricIdentityRow): void;
    lockDay(tenantId: string, employeeId: string, date: string): void;
    /** Make a tx method throw (once by default) to simulate a database failure. */
    failOn(method: TxMethod, opts?: {
        times?: number;
        error?: Error;
    }): void;
    /** Make insertWebhookDeliveryStandalone fail internally (it must still not throw upward). */
    failStandaloneAudit(on: boolean): void;
}
/** Creates an in-memory IntakeStore. Transactions are serialised (one at a time), so a rollback never clobbers another. */
export declare function createMemoryIntakeStore(seed?: MemoryIntakeSeed): MemoryIntakeStore;
export {};
