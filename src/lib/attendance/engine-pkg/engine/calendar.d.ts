/* eslint-disable */
/** `WeeklyOffPattern.rule` json. weekdays: 0 = Sunday .. 6 = Saturday, every week. nthWeekdays: occurrence of a
 *  weekday within the calendar month, nth 1..5, -1 = last. An empty rule = no fixed pattern (roster / rotation only). */
export interface WeeklyOffRule {
    weekdays?: number[];
    nthWeekdays?: {
        weekday: number;
        nth: number[];
    }[];
}
/** `WeeklyOffPattern` (spec 14.2.4). halfDayOffs is not handled (Part C 1.3: roster a shorter shift). */
export interface WeeklyOffPattern {
    id: string;
    name?: string;
    rule: WeeklyOffRule;
    halfDayOffs?: unknown;
}
/** Rules from Part C 1.3. */
export declare const WEEKLY_OFF_RULES: {
    EVERY_SUNDAY: {
        weekdays: number[];
    };
    SUNDAY_2ND_4TH_SATURDAY: {
        weekdays: number[];
        nthWeekdays: {
            weekday: number;
            nth: number[];
        }[];
    };
    SUNDAY_1ST_3RD_5TH_SATURDAY: {
        weekdays: number[];
        nthWeekdays: {
            weekday: number;
            nth: number[];
        }[];
    };
    NONE: {};
};
/** Any weekday set, e.g. weekdaySet(2) = every Tuesday (a shop open on Sunday). */
export declare const weekdaySet: (...days: number[]) => WeeklyOffRule;
/** True when `date` is a weekly off under the pattern's rule (Part C 1.3). */
export declare function isWeeklyOffByPattern(p: WeeklyOffPattern | WeeklyOffRule, date: string): boolean;
/** Indian states and union territories, ISO 3166-2:IN two-letter codes (the `State.code` seed, e.g. MH). */
export declare const INDIAN_STATE_CODES: Record<string, string>;
/** Upper-cases and maps older ISO codes (CT, OR, TG, UT, DN, DD) to the current ones. */
export declare const normalizeStateCode: (code: string) => string;
/** A holiday as the engine needs it: flattened from HolidayCalendar (stateCode) + Holiday rows. */
export interface HolidayEntry {
    id: string;
    date: string;
    name: string;
    stateCodes: string[] | "ALL";
}
export type HolidayIndex = Map<string, HolidayEntry[]>;
/** Index holidays by date once per batch. */
export declare function buildHolidayIndex(holidays: HolidayEntry[]): HolidayIndex;
/** The holiday on `date` for an employee whose branch is in `stateCode`, or null. */
export declare function holidayFor(holidays: HolidayIndex | HolidayEntry[], date: string, stateCode: string | null | undefined): HolidayEntry | null;
export type DayType = "WORKING" | "WEEKLY_OFF" | "HOLIDAY";
export declare function resolveDayType(holiday: HolidayEntry | null, isWeeklyOff: boolean): {
    dayType: DayType;
    holidayId: string | null;
};
/** `AttendancePeriodLock` as far as the engine cares. REOPENED / OPEN periods do not lock. */
export interface LockPeriod {
    periodStart: string;
    periodEnd: string;
    status?: "OPEN" | "LOCKED" | "REOPENED";
}
export declare function isDateLocked(date: string, locks: LockPeriod[] | undefined): boolean;
