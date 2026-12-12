/* eslint-disable */
import { type AttendanceDayResult, type Portion, type PolicyRule, type PunchIn } from "./compute-day.js";
import { type EmployeeShiftPlan, type ShiftAssignment, type ShiftMaster, type ShiftRotation, type ShiftSource } from "./shifts.js";
import { type DayType, type HolidayEntry, type HolidayIndex, type LockPeriod, type WeeklyOffPattern } from "./calendar.js";
import { type AssembledPunch } from "./assemble.js";
/** `AttendancePolicy` version: the engine fields plus what regularisation reads. Several rows may share an id
 *  with different validFrom (versions); the latest validFrom on or before D applies. */
export interface PolicyRecord extends PolicyRule {
    id: string;
    validFrom?: string;
    regularisationWindowDays?: number;
    regularisationMonthlyLimit?: number;
}
export type PolicyScope = "COMPANY" | "BRANCH" | "DEPARTMENT" | "EMPLOYEE";
/** `AttendancePolicyAssignment` (spec 14: validFrom / validTo inclusive). */
export interface PolicyAssignment {
    policyId: string;
    scope: PolicyScope;
    scopeId: string | null;
    validFrom: string;
    validTo: string | null;
}
export declare const DEFAULT_POLICY_RECORD: PolicyRecord;
/** For (E, D) the most specific assignment effective on D wins: EMPLOYEE > DEPARTMENT > BRANCH > COMPANY.
 *  Same scope: the later validFrom. No assignment: DEFAULT_POLICY_RECORD. */
export declare function resolvePolicy(date: string, who: {
    employeeId: string;
    branchId?: string | null;
    departmentId?: string | null;
}, assignments: PolicyAssignment[], policies: PolicyRecord[]): PolicyRecord;
export interface LeaveDay {
    date: string;
    portion: Portion;
    typeCode: string;
    paid: boolean;
    leaveRequestId?: string;
}
export interface DutyDay {
    date: string;
    kind: "OD" | "WFH";
    portion: Portion;
    regularisationRequestId?: string;
}
export interface MarkDay {
    date: string;
    status: "PRESENT" | "HALF_DAY" | "ABSENT" | "ON_DUTY";
    regularisationRequestId?: string;
    markedByUserId?: string;
}
/** Stored AttendanceDay fields used for the locked-day check and diffDay (firstIn / lastOut canonical or T form;
 *  Decimal columns may arrive as strings). Fields left undefined are not compared. */
export type StoredDay = Partial<Omit<ComputedDay, "attendanceDate" | "payableValue" | "lopValue">> & {
    attendanceDate: string;
    isLocked?: boolean;
    payableValue?: number | string;
    lopValue?: number | string;
};
/** Everything about one employee the engine needs (loaded once for the whole range plus 2 days each side). */
export interface EmployeeInput {
    employeeId: string;
    branchId?: string | null;
    departmentId?: string | null;
    stateCode?: string | null;
    dateOfJoining: string;
    lastWorkingDay?: string | null;
    otEligible: boolean;
    plans: EmployeeShiftPlan[];
    roster?: ShiftAssignment[];
    /** From assemblePunches (or plain PunchIn), covering from-3 .. to+3. */
    punches: (AssembledPunch | PunchIn)[];
    leaves?: LeaveDay[];
    duties?: DutyDay[];
    marks?: MarkDay[];
    stored?: StoredDay[];
}
export interface DateRange {
    from: string;
    to: string;
}
/** Tenant-wide data shared by every employee of a batch. */
export interface EngineContext {
    shifts: Map<string, ShiftMaster>;
    rotations?: Map<string, ShiftRotation>;
    patterns?: Map<string, WeeklyOffPattern>;
    holidays?: HolidayIndex | HolidayEntry[];
    policies?: PolicyRecord[];
    policyAssignments?: PolicyAssignment[];
    allowedShiftIds?: string[];
    locks?: LockPeriod[];
    now?: string;
}
export type ExceptionType = "OUTSIDE_SHIFT_WINDOW" | "NO_SHIFT" | "PUNCHED_ON_LEAVE" | "MISSING_PUNCH" | "LOCKED_PERIOD_CHANGE";
/** Draft `AttendanceException` row (Part C schema additions). */
export interface AttendanceExceptionDraft {
    type: ExceptionType;
    employeeId: string;
    attendanceDate: string | null;
    rawPunchId?: string;
    details: Record<string, unknown>;
}
/** One AttendanceDay as the worker upserts it: the engine result plus resolution facts. firstIn / lastOut are
 *  canonical "yyyy-MM-dd HH:mm:ss" (convert with wallToDate for @db.Timestamp). */
export interface ComputedDay extends Omit<AttendanceDayResult, "firstInSource" | "lastOutSource"> {
    employeeId: string;
    attendanceDate: string;
    shiftId: string | null;
    shiftSource: ShiftSource;
    dayType: DayType;
    holidayId: string | null;
    leaveRequestId: string | null;
    markedByUserId: string | null;
    isRegularised: boolean;
    firstInSource: string | null;
    lastOutSource: string | null;
    workedMinutes: number;
    policyId: string;
}
export interface SkippedDay {
    attendanceDate: string;
    reason: "LOCKED";
    changedFields: string[];
}
export interface EmployeeRangeResult {
    employeeId: string;
    days: ComputedDay[];
    skipped: SkippedDay[];
    exceptions: AttendanceExceptionDraft[];
}
export declare const DIFF_FIELDS: readonly ["status", "statusCode", "firstHalfStatus", "secondHalfStatus", "payableValue", "lopValue", "firstIn", "lastOut", "firstInSource", "lastOutSource", "punchCount", "workedMinutes", "workedMinutesGross", "workedMinutesEffective", "breakMinutes", "lateInMinutes", "earlyOutMinutes", "isLate", "isEarlyOut", "isMissedPunch", "isInProgress", "otMinutes", "otKind", "compOffDays", "shiftId", "holidayId", "leaveRequestId", "markedByUserId", "isRegularised", "policyVersion", "remarks"];
/** Field names whose value differs; empty = no upsert needed (Part C 7.3). Undefined stored fields are skipped. */
export declare function diffDay(stored: StoredDay | null | undefined, computed: ComputedDay): string[];
/**
 * Compute one employee for every date in [from, to] (Part C 7.1): resolves D-2..D+2 so each instance gets its
 * neighbours for the midpoint split, computes D-1..D+1 so punches outside every window can be reported, and
 * skips locked days (exception LOCKED_PERIOD_CHANGE when the result would differ from the stored locked day).
 */
export declare function computeEmployeeRange(input: EmployeeInput & DateRange, ctx: EngineContext): EmployeeRangeResult;
/** Split into chunks (100 employees per job by default). */
export declare function chunk<T>(items: T[], size?: number): T[][];
/** The nightly window: the previous `days` dates, ending yesterday (Part C 7.2). */
export declare const nightlyRange: (today: string, days?: number) => DateRange;
export interface BatchResult {
    results: EmployeeRangeResult[];
    chunks: number;
    /** Days that differ from `stored` (or have none) and so need an upsert. */
    changed: ComputedDay[];
}
/** Compute many employees over one range, in chunks of `chunkSize`; also returns the days that need an upsert. */
export declare function computeBatch(employees: EmployeeInput[], range: DateRange, ctx: EngineContext, chunkSize?: number): BatchResult;
