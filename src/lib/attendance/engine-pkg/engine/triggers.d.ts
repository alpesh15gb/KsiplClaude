/* eslint-disable */
import type { RecomputeJob } from "../types.js";
import type { ShiftRule } from "./compute-day.js";
import { type LockPeriod } from "./calendar.js";
export type RecomputeEvent = 
/** New punch (webhook, poller, late arrival): every date in {D-1, D, D+1} whose window contains the punch. */
{
    kind: "PUNCH";
    employeeId: string;
    punchLocal: string;
}
/** Unmapped code mapped: dates of that code's punches since validFrom (to validTo), and the day before each. */
 | {
    kind: "MAPPING";
    employeeId: string;
    validFrom: string;
    validTo?: string | null;
    punchDates: string[];
}
/** Regularisation (any kind) created / decided: D-1 and every date of the range. */
 | {
    kind: "REGULARISATION";
    employeeId: string;
    fromDate: string;
    toDate: string;
}
/** Leave approved or cancelled: every date in the range. */
 | {
    kind: "LEAVE";
    employeeId: string;
    fromDate: string;
    toDate: string;
}
/** Roster row(s) changed: D-1, D, D+1 for each. */
 | {
    kind: "ROSTER";
    employeeId: string;
    dates: string[];
}
/** Holiday list or weekly-off pattern change: the affected dates (caller lists affected employees). */
 | {
    kind: "CALENDAR";
    employeeId: string;
    dates: string[];
}
/** Policy change: from the effective date HR picked through `through` (normally today). */
 | {
    kind: "POLICY";
    employeeId: string;
    effectiveFrom: string;
    through: string;
}
/** Date of joining / last working day change: dates between old and new (null old = new .. through). */
 | {
    kind: "EMPLOYMENT";
    employeeId: string;
    oldDate: string | null;
    newDate: string | null;
    through: string;
}
/** Nightly 02:00 IST: the previous N days (7). */
 | {
    kind: "NIGHTLY";
    employeeId: string;
    today: string;
    days?: number;
};
export interface TriggerContext {
    tenantId: string;
    locks?: LockPeriod[];
    /** Locked AttendanceDay rows as "employeeId|yyyy-MM-dd". */
    lockedDays?: Set<string>;
    /** Shift used for windowing on a date (PUNCH events). Unknown / null: the date is kept when it is D or D-1. */
    shiftFor?: (employeeId: string, date: string) => ShiftRule | null | undefined;
}
export interface TriggerResult {
    enqueue: RecomputeJob[];
    skippedLocked: RecomputeJob[];
}
/** Dates to recompute for one event, before the lock filter. */
export declare function datesForEvent(ev: RecomputeEvent, ctx?: Pick<TriggerContext, "shiftFor">): string[];
/** Recompute jobs for events, de-duplicated per (employee, date); locked dates go to skippedLocked. */
export declare function recomputeFor(events: RecomputeEvent | RecomputeEvent[], ctx: TriggerContext): TriggerResult;
