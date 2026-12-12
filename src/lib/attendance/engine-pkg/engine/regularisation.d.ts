/* eslint-disable */
import type { Portion, PunchIn } from "./compute-day.js";
import type { ManualPunchRow, PunchOverrideRow } from "./assemble.js";
import { type LockPeriod } from "./calendar.js";
import type { DutyDay, MarkDay } from "./batch.js";
export type RegularisationKind = "FIX_PUNCH" | "ON_DUTY" | "WFH" | "EXEMPT" | "MARK_STATUS";
export type RegularisationStatus = "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN";
export type RegularisationSource = "EMPLOYEE" | "MANAGER_MARK" | "HR_CORRECTION";
/** `RegularisationRequest` (spec 14.2.4, Part C 6.1). requestedIn / requestedOut are canonical wall clocks. */
export interface RegularisationRequest {
    id: string;
    tenantId: string;
    employeeId: string;
    kind: RegularisationKind;
    fromDate: string;
    toDate: string;
    halfDay: Portion;
    requestedIn?: string | null;
    requestedOut?: string | null;
    requestedStatus?: "PRESENT" | "HALF_DAY" | "ABSENT" | "ON_DUTY" | null;
    ignoreRawPunchIds?: string[];
    reason?: string;
    note?: string | null;
    source: RegularisationSource;
    status: RegularisationStatus;
    raisedByUserId?: string;
}
export interface RegularisationContext {
    today: string;
    now?: string;
    windowDays?: number;
    monthlyLimit?: number;
    locks?: LockPeriod[];
    lockedDates?: Iterable<string>;
    existing?: RegularisationRequest[];
    /** Punch window of the instance per date, canonical [winStart, winEnd) (Part C 2.1). */
    punchWindows?: Record<string, {
        winStart: string;
        winEnd: string;
    }>;
}
export interface RegularisationIssue {
    code: string;
    message: string;
}
export interface RegularisationValidation {
    ok: boolean;
    errors: RegularisationIssue[];
    warnings: RegularisationIssue[];
    /** Over the monthly limit: the request also goes to HR (Part C 6.2). */
    routeToHr: boolean;
    /** "2nd regularisation this month" for the approver: this request's ordinal in its month. */
    ordinalThisMonth: number;
}
/**
 * Part C 6.2: within the window (7 days), never into a locked period, not in the future (OD / WFH may be in
 * advance), out after in, times inside the punch window, one pending request per date and kind, monthly limit 3
 * (beyond it the request also routes to HR). Assumption: HR corrections skip the window and the monthly count.
 */
export declare function validateRegularisation(req: RegularisationRequest, ctx: RegularisationContext): RegularisationValidation;
export interface AppliedRegularisation {
    manualPunches: ManualPunchRow[];
    overrides: PunchOverrideRow[];
    /** ignoreRawPunchIds entries that are not among the day's raw punches (no override written). */
    unknownRawPunchIds: string[];
    /** Sides not written because raw punches already cover them. */
    coveredSides: ("IN" | "OUT")[];
}
/**
 * Rows an APPROVED request creates (Part C 6.1). FIX_PUNCH: a ManualPunch for each requested side that the day's
 * raw punches (minus the ones this request ignores) do not already cover, and a PunchOverride per ignored id.
 * ON_DUTY / WFH with times (one day): ManualPunch rows so OT can apply. EXEMPT / MARK_STATUS: none (see coverFromApprovedRequests).
 * A raw punch covers a side by its explicit IN / OUT direction, else by which requested time it is nearer;
 * with one side requested, a direction-less punch before the in time covers IN, one after the out time covers OUT.
 */
export declare function applyApprovedRegularisation(req: RegularisationRequest, rawPunches: PunchIn[], opts?: {
    trustDeviceDirection?: boolean;
}): AppliedRegularisation;
/** Per-date OD / WFH cover and status marks from APPROVED requests, ready for EmployeeInput (Part C 4.1-4.2).
 *  EXEMPT marks PRESENT (Assumption, Part C 4.2). */
export declare function coverFromApprovedRequests(requests: RegularisationRequest[]): {
    duties: DutyDay[];
    marks: MarkDay[];
};
