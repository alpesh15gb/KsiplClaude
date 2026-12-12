/* eslint-disable */
import type { EmployeeBiometricIdentityRow, IntakeFlag, PunchSource, RawPunchRow } from "../types.js";
import type { PunchIn } from "./compute-day.js";
/** `ManualPunch` (Part D): created by an approved regularisation. punchLocal canonical. */
export interface ManualPunchRow {
    id?: string;
    tenantId: string;
    employeeId: string;
    punchLocal: string;
    direction: "IN" | "OUT";
    regularisationRequestId: string;
}
/** `PunchOverride` (Part D): ignore or re-direct one raw punch. */
export interface PunchOverrideRow {
    id?: string;
    tenantId: string;
    rawPunchId: string;
    ignore: boolean;
    directionOverride: string | null;
    regularisationRequestId: string;
}
export type ApprovalStatus = "PENDING" | "APPROVED" | "AUTO_APPROVED" | "REJECTED" | "WITHDRAWN" | "CANCELLED";
/** MobilePunchDetail joined to its ApprovalRequest, keyed by the RawPunch id (or dedupeKey when id is absent). */
export interface MobilePunchState {
    insideGeofence: boolean;
    approvalStatus?: ApprovalStatus | null;
}
/** A PunchIn plus where it came from (for AttendanceDay.firstInSource / lastOutSource and isRegularised). */
export interface AssembledPunch extends PunchIn {
    origin: PunchSource | "MANUAL";
    overridden?: boolean;
    regularisationRequestId?: string;
    flags?: IntakeFlag[];
}
export interface AssembleInput {
    employeeId: string;
    /** Identity rows of this employee (any code). Rows of other employees are ignored. */
    identities: EmployeeBiometricIdentityRow[];
    /** Candidate RawPunch rows: biometric rows for the employee's codes and MOBILE rows of the employee. */
    rawPunches: RawPunchRow[];
    /** isAttendanceDevice by BiometricDevice.id or serial number (current device setting wins over the intake flag). */
    devices?: {
        id?: string;
        serialNumber?: string;
        isAttendanceDevice: boolean;
    }[];
    mobile?: Map<string, MobilePunchState> | Record<string, MobilePunchState>;
    overrides?: PunchOverrideRow[];
    manualPunches?: ManualPunchRow[];
}
/** Stable punch id: RawPunch.id, else its dedupeKey (rows produced by the package before insert). */
export declare const rawPunchId: (r: RawPunchRow) => string;
/** Owner of a biometric code on a date (Part C 9.1: code reused after a resignation). */
export declare function identityOwner(identities: EmployeeBiometricIdentityRow[], ebioCode: string, date: string): string | null;
/**
 * Build the employee's punch list for computeAttendanceDay, sorted by time. Illegal rows are dropped; ignored,
 * access-control and awaiting-approval punches stay in the list with their flag (shown greyed, never counted).
 */
export declare function assemblePunches(inp: AssembleInput): AssembledPunch[];
/** Punches that would count (what the day engine keeps before windowing and duplicate collapse). */
export declare const isCountable: (p: PunchIn) => boolean;
