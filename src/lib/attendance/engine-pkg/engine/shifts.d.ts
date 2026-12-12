/* eslint-disable */
import type { ShiftRule } from "./compute-day.js";
import { type WeeklyOffPattern } from "./calendar.js";
/** "yyyy-MM-dd HH:mm[:ss]" or "...T..." or "yyyy-MM-dd" -> whole minutes since epoch (seconds truncated, Part C conventions). */
export declare function localMin(s: string): number;
/** Minutes since epoch -> engine form "yyyy-MM-ddTHH:mm:ss". */
export declare const minToEngine: (m: number) => string;
/** Minutes since epoch -> canonical "yyyy-MM-dd HH:mm:ss". */
export declare const minToCanonical: (m: number) => string;
/** Canonical (space) or engine (T) wall clock -> engine form "yyyy-MM-ddTHH:mm:ss" (seconds padded). */
export declare function toEngineLocal(s: string): string;
/** Engine (T) or canonical wall clock -> canonical "yyyy-MM-dd HH:mm:ss". */
export declare const toCanonicalLocal: (s: string) => string;
/** "HH:mm" or "HH:mm:ss" (Postgres Time) -> "HH:mm". */
export declare const hhmm: (t: string) => string;
/** `Shift` (Part C 1.1). FLEXIBLE: startTime/endTime equal bandStart/bandEnd. Times "HH:mm" (or "HH:mm:ss"). */
export interface ShiftMaster {
    id: string;
    code: string;
    name: string;
    type: "FIXED" | "FLEXIBLE";
    startTime: string;
    endTime: string;
    crossesMidnight: boolean;
    breakMinutes: number;
    requiredMinutes?: number | null;
    bandStart?: string | null;
    bandEnd?: string | null;
    coreStart?: string | null;
    coreEnd?: string | null;
    graceInMin: number;
    graceOutMin: number;
    fullDayMinMinutes: number;
    halfDayMinMinutes: number;
    veryLateAfterMin: number;
    otAfterMin: number;
    windowBeforeMin: number;
    windowAfterMin: number;
    isActive: boolean;
}
/** `ShiftAssignment` roster row (Part D). shiftId null / isWeeklyOff = weekly off. */
export interface ShiftAssignment {
    employeeId: string;
    date: string;
    shiftId: string | null;
    isWeeklyOff: boolean;
    source?: "PLAN" | "MANUAL" | "CSV";
}
export declare const WEEKLY_OFF: "WEEKLY_OFF";
/** `ShiftRotation`: steps map day index (0..cycleDays-1) to a shiftId or "WEEKLY_OFF" (array or json object). */
export interface ShiftRotation {
    id: string;
    name?: string;
    cycleDays: number;
    steps: string[] | Record<string, string>;
}
/** `EmployeeShiftPlan` (spec 14: validFrom / validTo inclusive). autoDetectShiftIds = schema addition (Part C 9). */
export interface EmployeeShiftPlan {
    id?: string;
    employeeId: string;
    validFrom: string;
    validTo: string | null;
    shiftId: string | null;
    rotationId: string | null;
    rotationStartDate: string | null;
    weeklyOffPatternId: string | null;
    autoDetectShift: boolean;
    autoDetectShiftIds?: string[];
}
/** ShiftMaster -> the engine's ShiftRule (FLEXIBLE takes the band as start / end). */
export declare function toShiftRule(m: ShiftMaster): ShiftRule;
/** General 09:30-18:30 defaults (Part C 1.1). Used for windowing only when an off day has no plan shift. */
export declare const DEFAULT_GENERAL_SHIFT: ShiftMaster;
export interface InstanceBounds {
    start: number;
    end: number;
    rawWinStart: number;
    rawWinEnd: number;
}
/** Shift instance on `date` (the date the shift starts), in minutes since epoch. Mirrors compute-day.ts. */
export declare function instanceBounds(rule: ShiftRule, date: string): InstanceBounds;
/** Window split at the midpoint of the gap to each neighbour instance (Part C 2.1 step 4); half-open [start, end).
 *  Mirrors compute-day.ts: split only where the raw windows overlap, clamped into the overlap. */
export declare function splitWindow(b: InstanceBounds, prev?: InstanceBounds | null, next?: InstanceBounds | null): {
    winStart: number;
    winEnd: number;
};
export interface ValidationIssue {
    code: string;
    field?: string;
    message: string;
}
export interface ShiftValidation {
    ok: boolean;
    errors: ValidationIssue[];
    warnings: ValidationIssue[];
}
/** Errors block the save; warnings are shown (overlapping windows of consecutive instances). */
export declare function validateShift(m: ShiftMaster): ShiftValidation;
export type ShiftSource = "ROSTER" | "PLAN" | "ROTATION" | "AUTO_DETECT" | "NONE";
export interface ResolvedShift {
    date: string;
    source: ShiftSource;
    /** The shift worked on D; null on a weekly off or when none is assigned. */
    shift: ShiftMaster | null;
    isWeeklyOff: boolean;
    /** Shift used for the punch window: `shift`, or on a weekly off the plan's shift (Part C 2.1 step 1). */
    windowShift: ShiftMaster | null;
    plan: EmployeeShiftPlan | null;
}
export interface ShiftResolutionContext {
    shifts: Map<string, ShiftMaster>;
    rotations?: Map<string, ShiftRotation>;
    patterns?: Map<string, WeeklyOffPattern>;
    /** Branch-level allowed list for auto-detect when the plan has none (schema addition). */
    allowedShiftIds?: string[];
}
export interface ResolveShiftInput {
    employeeId: string;
    date: string;
    roster?: ShiftAssignment | null;
    plans: EmployeeShiftPlan[];
    /** Candidate punches for auto-detect (engine-form or canonical local). */
    punches?: {
        id: string;
        local: string;
        direction?: string | null;
    }[];
    /** Punches used by the D-1 instance: never candidates for auto-detect. */
    consumedPunchIds?: Set<string>;
}
/** The standing plan whose validity covers `date`. */
export declare function planOn(plans: EmployeeShiftPlan[], date: string): EmployeeShiftPlan | null;
/** Shift id the plan gives for D ignoring weekly offs and auto-detect (for windowing and as auto-detect fallback). */
export declare function planShiftFor(plan: EmployeeShiftPlan | null, date: string, ctx: ShiftResolutionContext): ShiftMaster | null;
/**
 * Part C 1.2 for (E, D): roster row > standing plan (fixed shift or rotation step) > auto-detect > none.
 * Weekly off comes from the roster, the rotation step WEEKLY_OFF, or (fixed-shift plans) the plan's pattern.
 * Assumption: a rotation plan takes weekly offs only from its steps, not from the pattern.
 */
export declare function resolveShift(inp: ResolveShiftInput, ctx: ShiftResolutionContext): ResolvedShift;
/**
 * Auto-detect (Part C 1.2 step 3). The design's "first unconsumed punch inside each shift's window, nearest start
 * wins, tie to the earlier start" is applied to an arrival anchor: the earliest unconsumed punch (not an explicit
 * OUT) that is inside some allowed shift's window AND within windowBeforeMin of that shift's start. Otherwise a
 * morning worker's 14:05 out would "detect" a 14:00 evening shift, and a 05:37 arrival on D+1 would detect a night
 * shift on D. Null = no arrival found: the caller falls back to the plan's shift.
 */
export declare function autoDetectShift(date: string, allowed: ShiftMaster[], punches: {
    id: string;
    local: string;
    direction?: string | null;
}[], consumed?: Set<string>): ShiftMaster | null;
