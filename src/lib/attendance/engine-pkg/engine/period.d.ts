/* eslint-disable */
import type { AttendanceDayResult } from "./compute-day.js";
/** One computed day of a period: the engine result plus its date and the fields only period passes set. */
export type PeriodDay = Pick<AttendanceDayResult, "status" | "statusCode" | "firstHalfStatus" | "secondHalfStatus" | "payableValue" | "lopValue" | "isLate" | "isEarlyOut" | "isMissedPunch" | "otMinutes" | "otKind" | "compOffDays" | "workedMinutesGross" | "workedMinutesEffective" | "remarks"> & {
    date: string;
    isSandwich?: boolean;
    weeklyOtMinutes?: number;
};
export interface LateRule {
    everyN: number;
    countEarlyWithLate: boolean;
    deductionOrder?: "LOP" | "LEAVE_THEN_LOP";
    balances?: Record<string, number>;
    leaveOrder?: string[];
}
export interface LateDeduction {
    date: string;
    days: number;
    from: string;
}
export interface LateMarkResult {
    markCount: number;
    deductDays: number;
    triggerDates: string[];
    deductions: LateDeduction[];
    leaveDays: Record<string, number>;
    lopDays: number;
    deductedFrom: "NONE" | "LOP" | "LEAVE" | "LEAVE_THEN_LOP";
}
/**
 * Period pass (payroll input; does not change AttendanceDay.status). Every Nth mark deducts half a day;
 * early goings count only if countEarlyWithLate. With LEAVE_THEN_LOP each half day comes from the first leave type
 * in leaveOrder with at least 0.5 available (balances are consumed as the pass goes), else LOP.
 */
export declare function lateMarkDeduction(days: {
    date: string;
    isLate: boolean;
    isEarlyOut: boolean;
}[], rule?: Partial<LateRule>): LateMarkResult;
export interface SandwichOptions {
    scope: "WO" | "H" | "BOTH";
    countsMp: boolean;
}
/**
 * A run of unworked offs (WO / H) whose neighbours on both sides (consecutive dates) are absent days becomes A with
 * isSandwich=true; the run is one block. Only offs in scope convert (an out-of-scope H inside a WO block stays H).
 * A block at the edge of the list has no neighbour and is left alone: pass the neighbouring days if needed.
 */
export declare function applySandwichRule<T extends PeriodDay>(days: T[], opts: SandwichOptions): T[];
export interface WeeklyOtOptions {
    otBasis?: "AFTER_SHIFT" | "DAILY_WEEKLY_HOURS";
    hoursMode?: "GROSS" | "EFFECTIVE";
    weeklyLimitMin?: number;
    otRoundingMin?: number;
    otEnabled?: boolean;
    otEligible?: boolean;
}
export interface WeekOt {
    weekStart: string;
    workedMinutes: number;
    dailyOtMinutes: number;
    weeklyOtMinutes: number;
    postedOn: string | null;
}
/** Monday of the week containing a "YYYY-MM-DD" date (Assumption in 5.1: weeks run Monday to Sunday). */
export declare const weekStartOf: (date: string) => string;
/**
 * Adds, per Monday-Sunday week, the worked minutes beyond weeklyLimitMin that daily OT has not already counted,
 * rounded down to otRoundingMin, to the last working day of that week (otKind WORKING_DAY, weeklyOtMinutes set).
 * Counts worked minutes of working days with complete punches (P, HD, OD, WFH); off-day work earns comp-off or
 * off-day OT (5.2) and is left out. Only whole weeks inside `days` are seen: pass the full weeks around a period.
 */
export declare function weeklyOtPass<T extends PeriodDay>(days: T[], opts?: WeeklyOtOptions): {
    days: T[];
    weeks: WeekOt[];
};
export interface OtCapCheck {
    status: "ok" | "warn90" | "over";
    capMinutes: number;
    usedMinutes: number;
    remainingMinutes: number;
    usedPct: number;
}
export declare function quarterlyOtCapCheck(totalMinutes: number, capHours?: number): OtCapCheck;
/**
 * "Lock and apply defaults": unresolved MP becomes A (0), HD (0.5) or P (1). A whole-day MP converts to A, HD
 * (halves P, A) or P. A single MP half on a split day converts to A, or P under "P"; under "HD" it becomes A,
 * matching the payable value computeAttendanceDay previews for that half. isMissedPunch stays true for audit.
 */
export declare function lockConversion<T extends PeriodDay>(days: T[], unresolvedMpAtLock: "A" | "HD" | "P"): T[];
export interface SummariseOptions {
    late?: Partial<LateRule>;
    adjustmentDays?: number;
}
export interface PeriodSummary {
    daysInPeriod: number;
    employedDays: number;
    payableDays: number;
    lopDays: number;
    daysWorked: number;
    otWorkingDayMinutes: number;
    otOffDayMinutes: number;
    compOffCredited: number;
    countsByCode: Record<string, number>;
    openMissedPunch: number;
    sandwichDays: number;
    lateCount: number;
    earlyOutCount: number;
    lateDeductionDays: number;
    lateDeductedFrom: LateMarkResult["deductedFrom"];
    lateLeaveDays: Record<string, number>;
    adjustmentDays: number;
    netPayableDays: number;
    netLopDays: number;
}
export declare function summarisePeriod(days: PeriodDay[], opts?: SummariseOptions): PeriodSummary;
