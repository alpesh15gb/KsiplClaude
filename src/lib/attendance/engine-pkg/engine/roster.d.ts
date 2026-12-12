/* eslint-disable */
import type { RecomputeJob } from "../types.js";
import { type HolidayEntry, type LockPeriod, type WeeklyOffPattern } from "./calendar.js";
import { type RecomputeEvent } from "./triggers.js";
import { type EmployeeShiftPlan, type ShiftAssignment, type ShiftMaster, type ShiftRotation } from "./shifts.js";
type ListOrMap<T extends {
    id: string;
}> = T[] | Map<string, T>;
/** A roster problem. Warnings never block (Part C 1.3); errors reject one edit. */
export interface RosterIssue {
    code: string;
    employeeId?: string;
    date?: string;
    /** Last date of a run (NO_WEEKLY_OFF_7_DAYS) or the next shift's date (SHORT_REST). */
    toDate?: string;
    shiftId?: string | null;
    message: string;
}
/** Person data the roster needs. teamManagerIds = managers who may edit this person's roster. */
export interface RosterPerson {
    employeeId: string;
    /** "Needs consent for night work" flag (Part C 1.3); no flag = no warning. */
    nightWorkConsentRequired?: boolean;
    stateCode?: string | null;
    dateOfJoining?: string | null;
    lastWorkingDay?: string | null;
}
export interface RosterEmployee extends RosterPerson {
    plans: EmployeeShiftPlan[];
}
export interface GenerateRosterInput {
    employees: RosterEmployee[];
    from: string;
    to: string;
    shifts: ListOrMap<ShiftMaster>;
    rotations?: ListOrMap<ShiftRotation>;
    weeklyOffPatterns?: ListOrMap<WeeklyOffPattern>;
    holidays?: HolidayEntry[];
    /** Existing rows for these employees in the range (any source). */
    existingRoster?: ShiftAssignment[];
    locks?: LockPeriod[];
    /** Rows written get this (ShiftAssignment.createdById, spec 15). */
    assignedBy?: string | null;
}
export interface GeneratedRoster {
    /** New or changed PLAN rows to upsert. */
    upserts: ShiftAssignment[];
    /** PLAN rows whose plan no longer gives a shift or off for that date: delete. */
    deletes: ShiftAssignment[];
    /** MANUAL / CSV rows left as they are (never overwritten by generation). */
    preserved: ShiftAssignment[];
    unchanged: number;
    /** Dates inside a locked period: not touched. */
    skippedLocked: number;
    /** Holidays per employee's branch state in the range, for the grid's H marks (the shift row stays: Part C 4.1). */
    holidays: {
        employeeId: string;
        date: string;
        holidayId: string;
        name: string;
    }[];
    /** NO_PLAN, UNKNOWN_SHIFT, INACTIVE_SHIFT (one per employee and code, with the first date). */
    warnings: RosterIssue[];
    /** Upserted / deleted dates per employee, for recomputeFor ROSTER events on the past unlocked ones. */
    changed: RecomputeEvent[];
}
/**
 * Build PLAN rows for every employee and date from the standing plan (fixed shift + weekly-off pattern, or rotation
 * steps). MANUAL and CSV rows are never overwritten; locked dates are not touched; dates outside employment are
 * skipped. Auto-detect plans get their plan shift (detection happens at compute time from punches).
 */
export declare function generateRoster(input: GenerateRosterInput): GeneratedRoster;
/** One grid cell change. shiftId null or isWeeklyOff = weekly off; clear = drop the manual row (back to the plan). */
export interface RosterEdit {
    employeeId: string;
    date: string;
    shiftId?: string | null;
    isWeeklyOff?: boolean;
    clear?: boolean;
}
export interface RosterActor {
    userId: string;
    role: "HR" | "MANAGER";
    /** Employees in the manager's team (direct and indirect reports, as the app defines it). */
    teamEmployeeIds?: Iterable<string>;
}
export interface RosterEditContext {
    tenantId: string;
    actor: RosterActor;
    shifts: ListOrMap<ShiftMaster>;
    locks?: LockPeriod[];
    /** Locked AttendanceDay rows as "employeeId|yyyy-MM-dd". */
    lockedDays?: Set<string>;
    /** Policy "managers can edit their team's roster" (spec 5.1, default on). */
    managerEditAllowed?: boolean;
    /** All-or-nothing: when any edit is rejected nothing is applied. Default false (apply the valid ones). */
    atomic?: boolean;
    /** For warnings on the result (night-work consent flags). */
    people?: RosterPerson[];
    warningOptions?: RosterWarningOptions;
}
export interface RosterEditResult {
    ok: boolean;
    /** MANUAL rows to upsert. */
    upserts: (ShiftAssignment & {
        assignedBy: string;
    })[];
    /** Rows to delete (clear). Regenerate the plan row for those dates afterwards. */
    deletes: ShiftAssignment[];
    rejected: {
        index: number;
        edit: RosterEdit;
        errors: RosterIssue[];
    }[];
    /** D-1, D, D+1 of every applied edit, unlocked (Part C 7.2 roster change). */
    recompute: RecomputeJob[];
    skippedLocked: RecomputeJob[];
    /** rosterWarnings over the existing roster with the edits applied, for the edited employees. */
    warnings: RosterIssue[];
}
/**
 * Apply grid edits (source MANUAL). HR may edit anyone; a manager only their team and only when the policy allows.
 * No edit goes into a locked date; inactive or unknown shifts are refused (Part C 1.1 "inactive shifts cannot be
 * assigned"). Returns the rows to write, the rejected edits with reasons, the recompute jobs and the warnings.
 */
export declare function applyRosterEdits(edits: RosterEdit[], existing: ShiftAssignment[], ctx: RosterEditContext): RosterEditResult;
/** "Copy last week" (spec 5.1): edits that repeat [sourceFrom, sourceTo] from targetFrom on, for applyRosterEdits. */
export declare function copyRosterEdits(rows: ShiftAssignment[], sourceFrom: string, sourceTo: string, targetFrom: string, employeeIds?: Iterable<string>): RosterEdit[];
export interface RosterWarningOptions {
    /** Minimum rest between two shifts, hours (spec 5.1: 11, configurable). */
    minRestHours?: number;
    /** Longest run of working days allowed before NO_WEEKLY_OFF_7_DAYS (default 6: the 7th needs an off). */
    maxConsecutiveWorkDays?: number;
    /** Night hours for the consent check, "HH:mm" (default 20:00-06:00; set per state rules). */
    nightStart?: string;
    nightEnd?: string;
}
/** True when the shift's hours on its start date overlap the night window (crossing midnight included). */
export declare function isNightShift(s: ShiftMaster, nightStart?: string, nightEnd?: string): boolean;
/**
 * Roster warnings, never blocks (Part C 1.3, spec 5.1): no weekly off in 7 days, less than minRestHours between two
 * shifts, a night shift for someone flagged as needing consent, an inactive or unknown shift assigned. A date with no
 * row breaks a working run (nothing is assigned, so nothing is worked).
 */
export declare function rosterWarnings(rows: ShiftAssignment[], shifts: ListOrMap<ShiftMaster>, people: RosterPerson[] | Map<string, RosterPerson>, opts?: RosterWarningOptions): RosterIssue[];
export interface BulkAssignInput {
    employeeIds: string[];
    from: string;
    /** Optional end; default open. */
    to?: string | null;
    shiftId?: string | null;
    rotationId?: string | null;
    /** Rotation day 0; default `from`. */
    rotationStartDate?: string | null;
    /** Default: the pattern of the plan being closed. */
    weeklyOffPatternId?: string | null;
    autoDetectShift?: boolean;
    autoDetectShiftIds?: string[];
}
export interface BulkAssignContext {
    shifts: ListOrMap<ShiftMaster>;
    rotations?: ListOrMap<ShiftRotation>;
    locks?: LockPeriod[];
}
export interface BulkAssignResult {
    ok: boolean;
    errors: RosterIssue[];
    warnings: RosterIssue[];
    /** New EmployeeShiftPlan rows (no id: the database assigns it). */
    plans: EmployeeShiftPlan[];
    /** Existing plans whose dates change: validTo moved to the day before `from`, or validFrom moved past an explicit `to`. */
    closed: EmployeeShiftPlan[];
    /** Existing plans starting inside the new plan's span that it replaces: delete. */
    superseded: EmployeeShiftPlan[];
    /** Regenerate the roster for these employees from `from` (generateRoster). */
    regenerateFrom: string;
}
/**
 * One shift or rotation to many employees from a date (spec 5.1 "Assign a shift, a rotation pattern or a weekly off
 * to selected rows"). Effective dating per spec 15: the plan in force on `from` is closed the day before; plans that
 * start inside the new span are superseded; a plan starting after an explicit `to` is kept. `from` in a locked
 * period is refused (a row used by a locked period is never edited).
 */
export declare function bulkAssignPlan(input: BulkAssignInput, existingPlans: EmployeeShiftPlan[], ctx: BulkAssignContext): BulkAssignResult;
export {};
