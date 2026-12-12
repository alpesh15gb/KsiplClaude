/* eslint-disable */
import type { EmployeeBiometricIdentityRow, RawPunchRow, RecomputeJob } from "../types.js";
type PunchLike = Pick<RawPunchRow, "ebioCode" | "punchLocal"> & Partial<Pick<RawPunchRow, "tenantId" | "isIllegal">>;
type IdentityLike = Pick<EmployeeBiometricIdentityRow, "ebioCode" | "employeeId" | "validFrom" | "validTo"> & Partial<Pick<EmployeeBiometricIdentityRow, "tenantId" | "id">>;
/** True when the identity is valid on a "yyyy-MM-dd" date (validTo inclusive, null = open). */
export declare const identityCovers: (i: IdentityLike, date: string) => boolean;
/** Sorted distinct punch dates of a code with no identity of that code valid on the date (illegal punches ignored). */
export declare function unmappedDates(rawPunches: PunchLike[], identities: IdentityLike[], code: string): string[];
export interface UnmappedGroup {
    ebioCode: string;
    dates: string[];
    punchCount: number;
    firstDate: string;
    lastDate: string;
}
/** The "Unmapped punches" screen: biometric punches grouped by code (a query, not a flag; empties once mapped). */
export declare function unmappedByCode(rawPunches: PunchLike[], identities: IdentityLike[]): UnmappedGroup[];
export type IdentityPlan = {
    ok: true;
    identity: {
        ebioCode: string;
        employeeId: string;
        validFrom: string;
        validTo: string | null;
    };
    mapped: string[];
    leftUnmapped: string[];
    recomputeDates: string[];
} | {
    ok: false;
    reason: "NOTHING_TO_MAP";
} | {
    ok: false;
    reason: "CODE_TAKEN" | "EMPLOYEE_HAS_OTHER_CODE";
    blocking: IdentityLike;
    message: string;
};
/**
 * Plans the EmployeeBiometricIdentity for "Map to employee": validFrom = earliest unmapped date (or an earlier
 * `startOn`, e.g. the joining date); validTo = the day before the next identity of that code or that employee, so
 * neither exclusion constraint is violated. An identity already covering validFrom (same code, or the same employee
 * with another code) blocks the mapping, as Postgres 23P01 would; the message names the blocking code.
 */
export declare function planIdentity(args: {
    ebioCode: string;
    employeeId: string;
    unmappedDates: string[];
    identities: IdentityLike[];
    startOn?: string;
}): IdentityPlan;
/** Each date and the day before (a morning punch may close the previous night shift), distinct and sorted. */
export declare function recomputeDatesFor(dates: string[]): string[];
/**
 * Recompute jobs for one employee and some punch dates (plus the day before each). Locked dates are skipped and
 * returned so the caller logs them as LOCKED_PERIOD exceptions (enqueueForDates in 2b).
 */
export declare function planRecompute(tenantId: string, employeeId: string, dates: string[], lockedDates: Iterable<string>, reason: string): {
    jobs: RecomputeJob[];
    skippedLocked: string[];
};
export {};
