/* eslint-disable */
import { type LockPeriod } from "./calendar.js";
import type { ShiftAssignment, ShiftMaster } from "./shifts.js";
export interface CsvRecord {
    line: number;
    fields: string[];
}
/** Parse CSV text into records, each with the physical line number (1-based) it starts on. Blank lines (also ",,," rows from spreadsheets) are skipped.
 *  An unterminated quote runs to the end of the text (the caller sees one long last field). */
export declare function parseCsv(text: string): CsvRecord[];
/** Quote a field when it holds a comma, quote, CR or LF, or starts / ends with a space (RFC 4180). */
export declare function csvField(v: string): string;
/** Records -> CSV text with CRLF line ends. */
export declare function toCsv(records: string[][]): string;
export declare const WEEKLY_OFF_TOKENS: readonly ["WO", "W/O", "WOFF", "WEEKLY OFF", "WEEKLY_OFF", "OFF"];
export interface RosterCsvError {
    /** Physical line in the file (1-based). */
    line: number;
    code: "EMPTY_FILE" | "MISSING_COLUMNS" | "MISSING_VALUE" | "BAD_DATE" | "UNKNOWN_EMPLOYEE" | "UNKNOWN_SHIFT" | "INACTIVE_SHIFT" | "DUPLICATE_IN_FILE" | "LOCKED_DATE" | "OUT_OF_RANGE" | "NOT_IN_TEAM" | "UNKNOWN_HEADER";
    column?: "employee" | "date" | "shift";
    value?: string;
    message: string;
}
export interface RosterCsvContext {
    /** Employees by code (EmployeeBiometricIdentity / employee code as HR knows it). Matched ignoring case. */
    employees: {
        id: string;
        code: string;
    }[];
    shifts: ShiftMaster[];
    locks?: LockPeriod[];
    lockedDays?: Set<string>;
    /** Accept only dates inside this range (the grid's 4 weeks, or a month). */
    from?: string;
    to?: string;
    /** Manager upload: only these employees. */
    allowedEmployeeIds?: Iterable<string>;
}
export interface RosterCsvResult {
    ok: boolean;
    rows: ShiftAssignment[];
    errors: RosterCsvError[];
    warnings: RosterCsvError[];
    headerDetected: boolean;
    /** Data records read (blank lines and the header excluded). */
    recordCount: number;
}
/** "yyyy-mm-dd", "dd-mm-yyyy" or "dd/mm/yyyy" (single-digit day / month allowed) -> "yyyy-MM-dd", or null. */
export declare function parseRosterDate(v: string): string | null;
/**
 * Read an HR roster CSV into ShiftAssignment rows (source CSV). The first record is a header when none of its cells is a
 * date and it names a known column (or its second cell has no digits); header names then pick the columns (any order), else columns are positional.
 * Every problem is reported with its line; rows with errors are left out, the rest are returned. ok = no errors.
 * Identical repeated rows are a warning (kept once); conflicting repeats are an error on the later line.
 */
export declare function parseRosterCsv(text: string, ctx: RosterCsvContext): RosterCsvResult;
export interface RosterCsvExportOptions {
    /** Employee id -> code; missing ids are written as the id. */
    employees?: {
        id: string;
        code: string;
    }[];
    /** Shift id -> code; missing ids are written as the id. */
    shifts?: {
        id: string;
        code: string;
    }[];
    dateFormat?: "yyyy-mm-dd" | "dd-mm-yyyy";
    header?: boolean;
}
/** Roster rows -> CSV (employee_code, date, shift_code; WO for weekly off), sorted by employee code then date.
 *  parseRosterCsv reads it back unchanged. */
export declare function rosterToCsv(rows: ShiftAssignment[], opts?: RosterCsvExportOptions): string;
