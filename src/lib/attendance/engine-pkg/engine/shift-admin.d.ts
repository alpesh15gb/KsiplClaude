/* eslint-disable */
import type { RecomputeJob } from "../types.js";
import { type LockPeriod } from "./calendar.js";
import { type EmployeeShiftPlan, type ShiftAssignment, type ShiftMaster, type ShiftRotation, type ValidationIssue } from "./shifts.js";
/** Fields that decide how a day is computed. A change to any of them changes past unlocked days (Part C 9.1). */
export declare const SHIFT_TIMING_FIELDS: readonly ["type", "startTime", "endTime", "crossesMidnight", "breakMinutes", "requiredMinutes", "bandStart", "bandEnd", "coreStart", "coreEnd", "graceInMin", "graceOutMin", "fullDayMinMinutes", "halfDayMinMinutes", "veryLateAfterMin", "otAfterMin", "windowBeforeMin", "windowAfterMin"];
export type ShiftTimingField = (typeof SHIFT_TIMING_FIELDS)[number];
export type ShiftTiming = Pick<ShiftMaster, ShiftTimingField>;
/** Effective-dated shift version (schema addition, Part C 9.1): the timing of `shiftId` from validFrom to validTo
 *  (both inclusive, null = open), following the platform's effective-dating convention (spec 15). */
export interface ShiftVersion extends ShiftTiming {
    shiftId: string;
    validFrom: string;
    validTo: string | null;
}
/** What HR types on the shift form. Everything except code and name may be omitted (Part C 1.1 defaults). */
export type ShiftInput = Partial<Omit<ShiftMaster, "code" | "name">> & {
    code: string;
    name: string;
};
export interface ShiftPlanEffects {
    /** Fields whose value differs from the stored shift (edit) or that HR left empty and got a default (create). */
    changedFields: string[];
    defaultsApplied: string[];
    timingChanged: boolean;
    /** First date the new timing applies to: applyFrom, or null when it rewrites the shift for every date. */
    appliesFrom: string | null;
    /** Unlocked (employee, date) pairs, up to today, to recompute (D-1, D, D+1 of each use; triggers.ts ROSTER). */
    recompute: RecomputeJob[];
    /** Same, inside a locked period: never recomputed; listed for the LOCKED_PERIOD exception / audit. */
    skippedLocked: RecomputeJob[];
    /** ShiftVersion rows to write when applyFrom is used: updates (closed / trimmed) and the new version. */
    versionsToUpsert: ShiftVersion[];
    /** Versions fully replaced by the new one (same validFrom): delete. */
    versionsToDelete: ShiftVersion[];
    /** Deactivation: future references that block it. */
    blocking: ShiftReference[];
}
export interface ShiftPlanResult {
    ok: boolean;
    shift: ShiftMaster | null;
    errors: ValidationIssue[];
    warnings: ValidationIssue[];
    effects: ShiftPlanEffects;
}
/** A row that still uses a shift on or after today (Part C 1.1: inactive shifts cannot be assigned). */
export interface ShiftReference {
    kind: "PLAN" | "ROTATION_PLAN" | "AUTO_DETECT_PLAN" | "ROSTER";
    employeeId: string;
    /** Plan id / rotation id where known. */
    refId?: string | null;
    date?: string;
    validFrom?: string;
    validTo?: string | null;
}
/** Rows the planners look at to find who uses a shift. Supply what is loaded; omitted lists are not checked. */
export interface ShiftReferences {
    plans?: EmployeeShiftPlan[];
    rotations?: ShiftRotation[];
    roster?: ShiftAssignment[];
}
export interface ShiftAdminContext {
    tenantId: string;
    /** Today in IST, "yyyy-MM-dd". Recompute never goes past it. */
    today: string;
    locks?: LockPeriod[];
    /** Locked AttendanceDay rows as "employeeId|yyyy-MM-dd". */
    lockedDays?: Set<string>;
    /** Every shift of the tenant (code uniqueness; the edited shift is looked up here). */
    existing: ShiftMaster[];
    /** Days that used the shift: stored AttendanceDay rows with this shiftId and roster rows, any date. */
    usage?: {
        employeeId: string;
        date: string;
    }[];
    /** Existing versions of this shift (any order). */
    versions?: ShiftVersion[];
    /** Validity start written on the first version synthesised from the master when applyFrom is first used. */
    baseValidFrom?: string;
    /** Apply the edit from this date by creating a new shift version instead of rewriting the shift (Part C 9.1). */
    applyFrom?: string;
    /** Rows checked when a patch deactivates the shift. */
    references?: ShiftReferences;
}
/** Part C 1.1 table defaults (General 09:30-18:30). fullDay / halfDay are capped to the shift length on create. */
export declare const SHIFT_FIELD_DEFAULTS: {
    type: ShiftMaster["type"];
    startTime: string;
    endTime: string;
    breakMinutes: number;
    requiredMinutes: number;
    bandStart: string;
    bandEnd: string;
    graceInMin: number;
    graceOutMin: number;
    fullDayMinMinutes: number;
    halfDayMinMinutes: number;
    veryLateAfterMin: number;
    otAfterMin: number;
    windowBeforeMin: number;
    windowAfterMin: number;
    isActive: boolean;
};
export interface ShiftTemplate {
    key: string;
    label: string;
    input: ShiftInput;
}
/** Ready-made shifts for the "New shift" form. Values follow Part C 1.1 (night: break 30, 420 / 240; 12-hour:
 *  break 60, 660 / 330). The flexible template uses 120-minute windows so that a 07:00-22:00 band does not hit the
 *  WINDOWS_OVERLAP warning (Part C 1.1: "HR can lower its windows"). */
export declare const SHIFT_TEMPLATES: readonly ShiftTemplate[];
/** "9:30" / "09:30:00" -> "09:30"; anything else unchanged (validateShift reports it). */
export declare function normalizeTime(t: string | null | undefined): string | null | undefined;
/**
 * Fill defaults, align FLEXIBLE start/end with the band, derive crossesMidnight from the times and drop flexible-only
 * fields from FIXED shifts. Returns the full shift plus what was defaulted and any warnings.
 */
export declare function normalizeShiftInput(input: ShiftInput, id: string): {
    shift: ShiftMaster;
    defaultsApplied: string[];
    warnings: ValidationIssue[];
};
/**
 * Plan a new shift (Part C 1.1): defaults for omitted fields, crossesMidnight derived from the times, validateShift
 * rules, code unique per tenant ignoring case (inactive shifts included). `existing` = all of the tenant's shifts.
 * The id comes from input.id, else opts.newId(), else a placeholder the database replaces.
 */
export declare function createShift(input: ShiftInput, existing: ShiftMaster[], opts?: {
    newId?: () => string;
}): ShiftPlanResult;
/** createShift from one of SHIFT_TEMPLATES with HR's overrides (e.g. another code when GEN is taken). */
export declare function createShiftFromTemplate(key: string, overrides: Partial<ShiftInput>, existing: ShiftMaster[], opts?: {
    newId?: () => string;
}): ShiftPlanResult;
/** The version of a shift in force on `date` (latest validFrom on or before it, inside validTo); null if none.
 *  Pass only one shift's versions, or give shiftId to filter. */
export declare function shiftVersionOn(versions: ShiftVersion[], date: string, shiftId?: string): ShiftVersion | null;
/** The shift as it was on `date`: the master with that date's version's timing laid over it (no version: master). */
export declare function shiftOn(master: ShiftMaster, versions: ShiftVersion[] | undefined, date: string): ShiftMaster;
/** Map of every shift as on `date`, for the batch engine's EngineContext.shifts when versions are in use. */
export declare function shiftsOn(masters: ShiftMaster[], versions: ShiftVersion[] | undefined, date: string): Map<string, ShiftMaster>;
/**
 * Plan an edit of shift `id` (Part C 1.1 validation, 7.2 recompute, 9.1 shift edited).
 * - Without ctx.applyFrom a timing change rewrites the shift for every date: past unlocked days that used it change
 *   (warning PAST_DAYS_CHANGE) and are returned for recompute (D-1, D, D+1 of each use, up to today).
 * - With ctx.applyFrom a new ShiftVersion starts that day; only days from applyFrom on change. applyFrom inside a
 *   locked period is refused (a row used by a locked period is never edited). The master's timing is updated only
 *   when applyFrom <= today, so the master always carries today's timing.
 * - A patch setting isActive=false runs the deactivation checks (ctx.references).
 */
export declare function updateShift(id: string, patch: Partial<ShiftInput>, existing: ShiftMaster[], ctx: Omit<ShiftAdminContext, "existing">): ShiftPlanResult;
/** Rows that use `shiftId` on or after `today` (plans still running, rotation plans whose rotation has a step for
 *  the shift, auto-detect lists, roster rows). */
export declare function findShiftReferences(shiftId: string, refs: ShiftReferences, today: string): ShiftReference[];
/**
 * Plan deactivation (soft delete, spec 15: hidden from pickers, still valid in history). Blocked while a plan, a
 * rotation plan, an auto-detect list or a roster row uses the shift today or later; the blocking rows are returned in
 * effects.blocking so HR can move those people first. Rotations that list the shift but are unused give a warning.
 */
export declare function deactivateShift(id: string, ctx: Pick<ShiftAdminContext, "existing" | "today" | "references">): ShiftPlanResult;
/** True when the HH:mm wall-clock pair is a valid shift time (helper for forms). */
export declare const isShiftTime: (t: string | null | undefined) => boolean;
