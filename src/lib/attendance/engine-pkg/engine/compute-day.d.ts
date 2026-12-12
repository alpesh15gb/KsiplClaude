/* eslint-disable */
export type Status = "PRESENT" | "HALF_DAY" | "ABSENT" | "MISSED_PUNCH" | "WEEKLY_OFF" | "HOLIDAY" | "WEEKLY_OFF_WORKED" | "HOLIDAY_WORKED" | "ON_LEAVE" | "ON_DUTY" | "WORK_FROM_HOME" | "NOT_JOINED" | "SEPARATED";
/** Status enum -> muster code (Part C 4.3). ON_LEAVE shows the leave type code on the day itself. */
export declare const STATUS_CODE: Readonly<Record<Status, string>>;
export interface ShiftRule {
    type: "FIXED" | "FLEXIBLE";
    start: string;
    end: string;
    crossesMidnight: boolean;
    coreStart?: string;
    coreEnd?: string;
    requiredMinutes?: number;
    graceInMin: number;
    graceOutMin: number;
    fullDayMinMinutes: number;
    halfDayMinMinutes: number;
    veryLateAfterMin: number;
    otAfterMin: number;
    windowBeforeMin: number;
    windowAfterMin: number;
    breakMinutes?: number;
}
export interface PolicyRule {
    hoursMode: "GROSS" | "EFFECTIVE";
    ignoreDeviceDirection: boolean;
    duplicateGapMin: number;
    otEnabled: boolean;
    otBasis: "AFTER_SHIFT" | "DAILY_WEEKLY_HOURS";
    otRoundingMin: number;
    offDayWorkEarns: "COMP_OFF" | "OT" | "NONE";
    unresolvedMpAtLock: "A" | "HD" | "P";
    version: number;
}
export declare const DEFAULT_POLICY: PolicyRule;
export interface PunchIn {
    id: string;
    local: string;
    direction?: string | null;
    source: "DEVICE" | "MOBILE" | "MANUAL";
    ignored?: boolean;
    isAttendanceDevice?: boolean;
    awaitingApproval?: boolean;
}
export type Portion = "FULL" | "FIRST" | "SECOND";
export interface AttendanceDayInput {
    attendanceDate: string;
    shift: ShiftRule;
    dayType: "WORKING" | "WEEKLY_OFF" | "HOLIDAY";
    policy: PolicyRule;
    punches: PunchIn[];
    prevShiftEnd?: string;
    nextShiftStart?: string;
    /** Neighbours' own window sizes, when their shift differs (default: this shift's windowAfterMin / windowBeforeMin). */
    prevWindowAfterMin?: number;
    nextWindowBeforeMin?: number;
    leave?: {
        portion: Portion;
        typeCode: string;
        paid: boolean;
    };
    duty?: {
        kind: "OD" | "WFH";
        portion: Portion;
    };
    markedStatus?: "PRESENT" | "HALF_DAY" | "ABSENT" | "ON_DUTY";
    otEligible: boolean;
    dateOfJoining: string;
    lastWorkingDay?: string;
    now?: string;
}
export type PunchSourceKind = PunchIn["source"];
export interface AttendanceDayResult {
    status: Status;
    statusCode: string;
    firstHalfStatus: Status;
    secondHalfStatus: Status;
    payableValue: number;
    lopValue: number;
    firstIn: string | null;
    lastOut: string | null;
    /** Source of the punch that gave firstIn / lastOut (Part B 1.4: device wins over phone in the gap). */
    firstInSource: PunchSourceKind | null;
    lastOutSource: PunchSourceKind | null;
    punchCount: number;
    usedPunchIds: string[];
    workedMinutesGross: number;
    workedMinutesEffective: number;
    breakMinutes: number;
    lateInMinutes: number;
    earlyOutMinutes: number;
    isLate: boolean;
    isEarlyOut: boolean;
    isVeryLate: boolean;
    isMissedPunch: boolean;
    isInProgress: boolean;
    otMinutes: number;
    otKind: "WORKING_DAY" | "OFF_DAY" | null;
    compOffDays: number;
    /** Punch window actually used, [winStart, winEnd) as "YYYY-MM-DDTHH:mm:ss" (Part C 2.1). */
    windowStart: string;
    windowEnd: string;
    policyVersion: number;
    remarks: string[];
}
export declare function computeAttendanceDay(inp: AttendanceDayInput): AttendanceDayResult;
export { lateMarkDeduction } from "./period.js";
