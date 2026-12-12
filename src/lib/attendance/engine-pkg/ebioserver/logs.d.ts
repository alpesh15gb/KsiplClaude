/* eslint-disable */
import type { IngestInput } from "../types.js";
export interface BadRecord {
    record: string;
    reason: string;
    /** Leading numeric DeviceLogId when one could be read, so the cursor can move past a bad record. */
    logId?: bigint;
}
export interface ParsedLogs {
    rows: IngestInput[];
    bad: BadRecord[];
}
/** Split a result into trimmed non-empty records (`;`, tolerating line breaks and `;;`). */
export declare function splitRecords(result: string): string[];
/** GetDeviceLogs (one date, one location or all). */
export declare const parseDeviceLogs: (result: string) => ParsedLogs;
/** GetDeviceLogsByLogId (log id first). */
export declare const parseDeviceLogsByLogId: (result: string) => ParsedLogs;
/** GetDeviceIllegalLogs: report only; rows carry raw.illegal = true and must be stored with isIllegal, never counted. */
export declare const parseDeviceIllegalLogs: (result: string) => ParsedLogs;
/** Highest DeviceLogId among parsed rows and bad records that still had a numeric id. */
export declare function maxLogId(p: ParsedLogs): bigint | null;
export interface EmployeePunchLogs {
    firstIn: string | null;
    lastOut: string | null;
    /** Canonical wall clocks with seconds: safe to ingest (same dedupe key as the webhook). */
    punches: string[];
    /** Items without seconds (HH:mm): display only, never ingested (a :00 guess would make a second row). */
    displayOnly: string[];
    bad: BadRecord[];
}
/**
 * ASSUMPTION (Part B 2f, verify live): `<firstIn>;<lastOut>;<p1>,<p2>,...`, items being times or datetimes.
 * `attendanceDate` (yyyy-MM-dd) dates bare times. Grammar is ambiguous (Part A 2.4 #15): parse defensively.
 */
export declare function parseEmployeePunchLogs(result: string, attendanceDate: string): EmployeePunchLogs;
/** Exact punches as IngestInput for source API_EMPLOYEE_DAY (no device, no direction known). */
export declare function employeePunchesToIngest(code: string, p: EmployeePunchLogs, attendanceDate: string): IngestInput[];
export type DeviceListColumn = "serialNumber" | "deviceName" | "locationCode" | "locationName" | "direction" | "deviceType" | "timezone" | "activationCode" | "isAttendanceDevice" | "lastPing" | "ignore";
/**
 * Column order per server version (Part B 2g DEVICE_LIST_COLUMNS). ASSUMPTION until a real sample exists.
 * `deviceName` absorbs extra fields when a name contains commas.
 */
export declare const DEFAULT_DEVICE_LIST_COLUMNS: readonly DeviceListColumn[];
export interface DeviceListEntry {
    serialNumber: string;
    name: string | null;
    locationCode: string | null;
    locationName: string | null;
    direction: string | null;
    deviceType: string | null;
    timezone: string | null;
    activationCode: string | null;
    /** Parsed from true/false/1/0/yes/no; null when absent or unknown. */
    isAttendanceDevice: boolean | null;
    lastPing: string | null;
    /** Every column as read, for read-modify-write in UpdateDevice (Part A 4). */
    rawFields: Partial<Record<DeviceListColumn, string>>;
}
export declare function parseDeviceList(result: string, columns?: readonly DeviceListColumn[]): {
    devices: DeviceListEntry[];
    bad: BadRecord[];
};
/** GetDeviceLastPing: format UNKNOWN; finds the first date-time in the text. Null when none. */
export declare function parseLastPing(result: string): string | null;
/** GetEmployeeCodes: codes kept as exact strings (leading zeros matter, Part A 5.7), order kept, duplicates dropped. */
export declare function parseEmployeeCodes(result: string): string[];
export interface EmployeeDetails {
    employeeCode: string;
    name: string | null;
    cardNumber: string | null;
    locationCodes: string[];
    role: string | null;
    verificationType: string | null;
    fields: string[];
}
/**
 * GetEmployeeDetails: code, name, card number, location code, role, verification type; delimiter and order
 * not documented (Part A 2.3). ASSUMPTION: `;` between fields if present, else `,`, in that order. Locations
 * may themselves be comma-separated, so with `,` delimiting only the first location is reliable.
 */
export declare function parseEmployeeDetails(result: string): EmployeeDetails | null;
