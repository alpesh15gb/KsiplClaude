/* eslint-disable */
/** "yyyy-MM-dd HH:mm:ss" (also 'T', no seconds, dd-MM-yyyy, dd/MM/yyyy) -> canonical, or null if not a real time. */
export declare function parseLocal(s: string): string | null;
/** Wall clock -> Date with the same UTC components (for @db.Timestamp columns). */
export declare function wallToDate(local: string): Date;
/** Date whose UTC components hold a wall clock -> canonical string. */
export declare function dateToWall(d: Date): string;
/** Wall clock in an IANA zone -> real instant (for @db.Timestamptz columns). */
export declare function localToUtc(local: string, tz?: string): Date;
/** Real instant -> canonical wall clock in an IANA zone (mobile punchLocal = IST wall clock of clientAt). */
export declare function wallClockIn(instant: Date, tz?: string): string;
/** "yyyy-MM-dd" of a canonical wall clock. */
export declare const datePart: (local: string) => string;
/** Add days to a "yyyy-MM-dd" date. */
export declare function addDays(isoDate: string, n: number): string;
/** Inclusive list of "yyyy-MM-dd" dates from..to. */
export declare function dateRange(from: string, to: string): string[];
/** 0 = Sunday .. 6 = Saturday for a "yyyy-MM-dd" date. */
export declare const weekday: (isoDate: string) => number;
