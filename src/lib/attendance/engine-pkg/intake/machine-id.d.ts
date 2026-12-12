/* eslint-disable */
import type { EmployeeBiometricIdentityRow, RawPunchRow } from "../types.js";
export interface MachineIdHistoryEntry {
    machineId: string;
    validFrom: string;
    validTo: string | null;
}
export interface EmployeeMachineIdInput {
    employeeId: string;
    employeeCode: string;
    machineId?: string | null;
    machineIdHistory?: MachineIdHistoryEntry[];
    dateOfJoining: string;
}
export interface MachineIdOptions {
    tenantId: string;
    /** When machineId is empty, use employeeCode (spec 4.x says the biometric code defaults to it). Default off. */
    machineIdDefaultsToEmployeeCode?: boolean;
}
export type MachineIdIssue = {
    kind: "NO_MACHINE_ID";
    employeeId: string;
    employeeCode: string;
} | {
    kind: "BAD_HISTORY";
    employeeId: string;
    message: string;
} | {
    kind: "OVERLAP";
    machineId: string;
    employeeIds: [string, string];
    from: string;
    to: string | null;
};
/** Device codes are compared exactly; only surrounding whitespace is dropped (codec trims EmployeeCode too). */
export declare const normalizeMachineId: (s: string | null | undefined) => string;
type Span = Pick<EmployeeBiometricIdentityRow, "employeeId" | "ebioCode" | "validFrom" | "validTo">;
/** Rows of one machine ID held by two employees on overlapping dates (the Postgres exclusion constraint). */
export declare function findMachineIdOverlaps(identities: Span[]): Extract<MachineIdIssue, {
    kind: "OVERLAP";
}>[];
/**
 * EmployeeBiometricIdentity rows from employee master data. History rows are taken as given; a current machineId
 * not already open in the history gets an open row from the day after the history ends (or the joining date).
 * Employees without a machine ID are listed (or use employeeCode when machineIdDefaultsToEmployeeCode is on).
 */
export declare function identitiesFromEmployees(employees: EmployeeMachineIdInput[], opts: MachineIdOptions): {
    identities: EmployeeBiometricIdentityRow[];
    issues: MachineIdIssue[];
};
export type MachineIdChangePlan = {
    ok: true;
    close: (EmployeeBiometricIdentityRow & {
        newValidTo: string;
    }) | null;
    open: EmployeeBiometricIdentityRow;
    recomputeFrom: string;
} | {
    ok: false;
    reason: "EMPTY_MACHINE_ID" | "SAME_AS_CURRENT" | "NOT_AFTER_CURRENT_START" | "EMPLOYEE_HAS_LATER_MAPPING" | "MACHINE_ID_TAKEN";
    message: string;
    blocking?: EmployeeBiometricIdentityRow;
};
/**
 * Plan "Change machine ID from <date>": the employee's row covering validFrom is closed the day before, a new open
 * row starts on validFrom. Refused when another employee holds the code on any date from validFrom on.
 */
export declare function validateMachineIdChange(args: {
    tenantId: string;
    employeeId: string;
    newMachineId: string;
    validFrom: string;
    identities: EmployeeBiometricIdentityRow[];
}): MachineIdChangePlan;
export interface EmployeeLite {
    employeeId: string;
    employeeCode: string;
    name?: string;
}
export interface MachineIdSuggestion {
    employeeId: string;
    employeeCode: string;
    name?: string;
    match: "EXACT_EMPLOYEE_CODE" | "SAME_NUMBER_IGNORING_LEADING_ZEROS";
    label: string;
    currentMachineId: string | null;
}
export interface UnmappedQueueItem {
    machineId: string;
    firstSeen: string;
    lastSeen: string;
    count: number;
    dates: string[];
    deviceNames: string[];
    suggestions: MachineIdSuggestion[];
}
type QueuePunch = Pick<RawPunchRow, "ebioCode" | "punchLocal"> & Partial<Pick<RawPunchRow, "source" | "isIllegal" | "deviceName" | "deviceSerial">>;
/**
 * HR's unmapped-punch queue: biometric punches whose machine ID has no identity on the punch date, grouped by
 * machine ID, newest first. Suggestions (exact employeeCode, or the same number ignoring leading zeros) are hints
 * only and never map anything.
 */
export declare function unmappedPunchQueue(rawPunches: QueuePunch[], identities: Span[], employees?: EmployeeLite[]): UnmappedQueueItem[];
export {};
