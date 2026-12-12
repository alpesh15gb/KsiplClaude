/* eslint-disable */
import { type MethodKind } from "./errors.js";
/** none = normal; confirm = admin-only with typed reason and audit; double = confirm + target and value typed twice + re-auth. */
export type ConfirmLevel = "none" | "confirm" | "double";
export interface MethodSpec {
    /** Body elements in manual/WSDL order (Part A 2.1), after UserName and Password. */
    fields: readonly string[];
    kind: MethodKind;
    confirm: ConfirmLevel;
    /** Result grammar: data methods return records, write methods "success or error". */
    result: "data" | "write";
    /** Part A 2.1: 120 s for log pulls, 30 s otherwise. */
    timeout: "normal" | "logs";
    /** Field that names the target for audit and typed confirmation. */
    targetField?: string;
}
/** Part A 2.3 table, minus the "Never" row. SOAPAction names, not the manual's titles (2.4 #2). */
export declare const METHOD_SPECS: {
    readonly GetDeviceLogs: MethodSpec;
    readonly GetDeviceLogsByLogId: MethodSpec;
    readonly GetDeviceIllegalLogs: MethodSpec;
    readonly GetEmployeePunchLogs: MethodSpec;
    readonly GetDeviceList: MethodSpec;
    readonly GetDeviceLastPing: MethodSpec;
    readonly GetEmployeeDetails: MethodSpec;
    readonly GetEmployeeCodes: MethodSpec;
    readonly UpdateEmployee: MethodSpec;
    readonly UpdateEmployeewithExpiryDates: MethodSpec;
    readonly UpdateEmployeeEx: MethodSpec;
    readonly UpdateEmployeePhoto: MethodSpec;
    readonly UpdateLocation: MethodSpec;
    readonly UpdateDevice: {
        readonly fields: readonly string[];
        readonly kind: MethodKind;
        readonly confirm: ConfirmLevel;
        readonly result: "data" | "write";
        readonly timeout: "normal" | "logs";
        readonly targetField?: string;
    };
    readonly DeleteEmployee: MethodSpec;
    readonly DeleteLocation: MethodSpec;
    readonly DeleteDevice: MethodSpec;
    readonly DeviceCommand_Reboot: MethodSpec;
    readonly DeviceCommand_ResetOPStamp: MethodSpec;
    readonly DeviceCommand_ResetTransactionStamp: MethodSpec;
    readonly DeviceCommand_ChangeWebServerAddress: MethodSpec;
    readonly DeviceCommand_ChangeWebServerPort: MethodSpec;
};
export type EbioMethod = keyof typeof METHOD_SPECS;
/** Part A 4: never in the client, never in the connector agent. Listed only so guards can name them. */
export declare const NEVER_METHODS: ReadonlySet<string>;
export declare function isAllowedMethod(m: string): m is EbioMethod;
/** Explicit confirmation for admin-only calls (Part A 4). Typed reasons are mandatory. */
export interface ConfirmInput {
    actorUserId: string;
    reason: string;
    /** The device serial / employee code / location code as typed by the admin; must equal the target when given. Required for double. */
    typedTarget?: string;
    /** Double confirmation: the new address or port typed a second time. */
    valueRepeat?: string;
    /** Double confirmation: the admin re-entered their own password in this request. */
    reauthenticated?: boolean;
    /** Second admin's approval where the tenant has two. */
    secondApproverUserId?: string;
}
/** Audit entry for admin-only calls; never contains credentials or photos. */
export interface AuditEvent {
    phase: "requested" | "completed";
    method: EbioMethod;
    integrationId: string | null;
    target: string;
    actorUserId: string;
    reason: string;
    secondApproverUserId?: string;
    at: Date;
    outcome?: "OK" | string;
    message?: string;
}
/** Throws SAFETY unless `confirm` satisfies the method's confirmation level. */
export declare function assertConfirmed(method: EbioMethod, target: string, confirm: ConfirmInput | undefined, value?: string): ConfirmInput;
/**
 * DeviceCommand_ResetTransactionStamp (Part A 4): only 22:00 to 05:00 device local time, at most once per
 * device per 24 h. Webhook health and queue depth checks are the caller's (they need the database).
 */
export declare function checkResetTransactionWindow(now: Date, deviceTimezone: string, lastSentAt: Date | null | undefined): {
    allowed: true;
} | {
    allowed: false;
    reason: string;
};
/** Employee code: exact string, letters and digits only (never converted to a number). */
export declare function validateEmployeeCode(code: string, method?: string): string;
/** Location code: 2 to 10 upper-case letters and digits, no `,` or `;` (EmployeeLocation is comma-separated). */
export declare function validateLocationCode(code: string, method?: string): string;
/** One code or several (transfer overlap "OLD,NEW", 5.4) -> the comma-separated element value. */
export declare function employeeLocationValue(codes: string | readonly string[], method?: string): string;
/** Display name -> device name: trimmed, `,` and `;` removed, whitespace collapsed, at most 24 chars (5.3). */
export declare function sanitizeEmployeeName(name: string, maxLen?: number): string;
/** Free text we push (location description, device name) must not carry the record separators. */
export declare function assertNoSeparators(value: string, field: string, method?: string): string;
export declare function validateVerificationType(v: number | null | undefined, method?: string): string;
export declare function validatePort(port: number | string, method?: string): string;
export declare function validateServerAddress(addr: string, method?: string): string;
