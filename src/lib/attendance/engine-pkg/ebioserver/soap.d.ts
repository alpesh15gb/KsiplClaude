/* eslint-disable */
import { type EbioErrorKind, type EbioResult, type ResultPatterns } from "./errors.js";
import { type AuditEvent, type ConfirmInput } from "./safety.js";
import { type DeviceListColumn, type DeviceListEntry, type EmployeeDetails, type EmployeePunchLogs, type ParsedLogs } from "./logs.js";
/** Escape every value (`& < > " '`); employee names contain `&` and apostrophes (Part A 2.1). */
export declare function xmlEscape(s: string): string;
export declare function xmlUnescape(s: string): string;
export declare const SOAP_NS = "http://tempuri.org/";
export declare const soapAction: (method: string) => string;
/** SOAP 1.1 envelope (Part A 2.1 template), elements in the given order, values escaped. */
export declare function buildEnvelope(method: string, elements: ReadonlyArray<readonly [string, string]>): string;
/** Text of <{method}Result>, unescaped; "" for a self-closing element; null when absent. */
export declare function extractResult(xml: string, method: string): string | null;
export declare function extractFault(xml: string): {
    code: string;
    message: string;
} | null;
export type ApiDateFormat = "yyyy-MM-dd" | "dd/MM/yyyy" | "MM/dd/yyyy" | "dd-MM-yyyy" | "yyyy/MM/dd";
/** "yyyy-MM-dd" -> the integration's probed API date format (BiometricIntegration.apiDateFormat, Part A 5.10). */
export declare function formatApiDate(isoDate: string, fmt?: string): string;
/** Counting semaphore: at most `max` SOAP calls in flight per eBioServer (Part B 3: 2). */
export declare class Semaphore {
    readonly max: number;
    private active;
    private readonly waiters;
    constructor(max: number);
    get inFlight(): number;
    get waiting(): number;
    acquire(): Promise<() => void>;
    run<T>(fn: () => Promise<T>): Promise<T>;
}
/** Shared semaphore per integration, so every client of one eBioServer shares the limit in this process. */
export declare function semaphoreFor(key: string, max?: number): Semaphore;
export interface SoapLogEvent {
    integrationId: string | null;
    method: string;
    attempt: number;
    status?: number;
    ms: number;
    bytes: number;
    outcome: "OK" | EbioErrorKind;
}
export interface EbioClientConfig {
    /** Full service URL, e.g. https://bio.example.invalid/Webservice.asmx (BiometricIntegration.baseUrl). */
    baseUrl: string;
    userName: string;
    password: string;
    integrationId?: string | null;
    /** Probed date format (Part A 5.10). */
    apiDateFormat?: string;
    /** Until probed, write calls that carry dates are blocked (Part A 5.10). */
    dateFormatConfirmed?: boolean;
    /** Part B 3: at most 2 in flight per eBioServer. */
    maxInFlight?: number;
    semaphore?: Semaphore;
    /** Part A 2.1: 30 s normal, 120 s log pulls. */
    timeoutMs?: number;
    logTimeoutMs?: number;
    /** In-process retries for retryable classes only (Part A 3). attempts = total tries for TRANSPORT / 502-504. */
    retry?: {
        attempts?: number;
        baseDelayMs?: number;
        maxDelayMs?: number;
    };
    patterns?: ResultPatterns;
    /** Plain http is accepted only for loopback and private LAN hosts (connector agent) unless this is set. */
    allowInsecureHttp?: boolean;
    /** Required before any admin-only call (Part A 4): writes the audit entry. A throw in phase "requested" aborts the call. */
    onAudit?: (e: AuditEvent) => void | Promise<void>;
    onLog?: (e: SoapLogEvent) => void;
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    now?: () => Date;
}
/** Config from a BiometricIntegration row; the password is decrypted by the caller's secret store. */
export declare function ebioConfigFromIntegration(integ: {
    id: string;
    baseUrl?: string | null;
    apiUserName?: string | null;
    apiPasswordEnc?: string | null;
    apiDateFormat?: string;
}, decrypt: (enc: string) => Promise<string>, extra?: Partial<EbioClientConfig>): Promise<EbioClientConfig>;
/** Config from environment variables EBIO_BASE_URL, EBIO_API_USER, EBIO_API_PASSWORD (scripts, connector agent). */
export declare function ebioConfigFromEnv(env?: Record<string, string | undefined>, extra?: Partial<EbioClientConfig>): EbioClientConfig;
type FieldValue = string | number | bigint | null | undefined;
export type CallFields = Partial<Record<string, FieldValue>>;
export interface CallOptions {
    confirm?: ConfirmInput;
    value?: string;
}
export declare class EbioClient {
    readonly integrationId: string | null;
    private readonly cfg;
    private readonly sem;
    private readonly patterns;
    private readonly doFetch;
    private readonly sleep;
    private readonly now;
    constructor(cfg: EbioClientConfig);
    /** The semaphore this client uses (tests and the connector agent's status page). */
    get semaphore(): Semaphore;
    /**
     * Call one allowlisted method. Fields are sent in the spec's order; missing ones as empty elements
     * (Part A 2.1). Admin-only methods need `opts.confirm` and an `onAudit` sink. Never throws for expected
     * failures (returns `ok: false`); throws EbioSoapError for VALIDATION and SAFETY.
     */
    call(method: string, fields?: CallFields, opts?: CallOptions): Promise<EbioResult<string>>;
    private send;
    private once;
    private date;
    private optDate;
    private static map;
    /** GetDeviceLogs: all punches of one date for a location ("" = all). Part B 2f. */
    getDeviceLogs(isoDate: string, location?: string): Promise<EbioResult<ParsedLogs>>;
    /** GetDeviceLogsByLogId: punches from a log id, paged (Part B 2e; LogCount 500 until a limit is known). */
    getDeviceLogsByLogId(logId: bigint | number | string, logCount?: number, location?: string): Promise<EbioResult<ParsedLogs>>;
    /** GetDeviceIllegalLogs: rejected attempts, report only (raw.illegal = true). */
    getDeviceIllegalLogs(isoDate: string, location?: string): Promise<EbioResult<ParsedLogs>>;
    /** GetEmployeePunchLogs: one employee, one date (regularisation screen refresh, API_EMPLOYEE_DAY). */
    getEmployeePunchLogs(code: string, isoDate: string): Promise<EbioResult<EmployeePunchLogs>>;
    getDeviceList(location?: string, columns?: readonly DeviceListColumn[]): Promise<EbioResult<{
        devices: DeviceListEntry[];
        bad: {
            record: string;
            reason: string;
        }[];
    }>>;
    /** GetDeviceLastPing: server-local wall clock (canonical) or null when the result is empty. */
    getDeviceLastPing(serial: string): Promise<EbioResult<string | null>>;
    /** GetEmployeeDetails: NOT_FOUND is a valid answer here (drift report), returned as ok with null. */
    getEmployeeDetails(code: string): Promise<EbioResult<EmployeeDetails | null>>;
    getEmployeeCodes(): Promise<EbioResult<string[]>>;
    /** Fallback only when a server build lacks UpdateEmployeeEx (Part A 2.3 #1). */
    updateEmployee(e: EmployeeBasics): Promise<EbioResult<string>>;
    /** Full current state, never a partial payload (Part A 2.4 #19, 5.3, 5.4). */
    updateEmployeeEx(e: EmployeeFull): Promise<EbioResult<string>>;
    /** Separation and extensions: full name, location, role and verification type plus the expiry window (5.5). */
    updateEmployeeWithExpiryDates(e: EmployeeBasics & {
        expiryFrom?: string | null;
        expiryTo?: string | null;
    }): Promise<EbioResult<string>>;
    updateEmployeePhoto(code: string, photoBase64: string): Promise<EbioResult<string>>;
    /** Branch created or renamed (5.2). Separators in the branch name are replaced by spaces. */
    updateLocation(code: string, description: string): Promise<EbioResult<string>>;
    private empBase;
    /** Read-modify-write: fields not edited are sent back exactly as read from GetDeviceList (Part A 4). */
    updateDevice(current: DeviceListEntry, edits: DeviceEdits, confirm: ConfirmInput): Promise<EbioResult<string>>;
    /** Leavers use expiry dates; this is for the reviewed purge batch only (5.5). */
    deleteEmployee(code: string, confirm: ConfirmInput): Promise<EbioResult<string>>;
    deleteLocation(code: string, confirm: ConfirmInput): Promise<EbioResult<string>>;
    deleteDevice(serial: string, confirm: ConfirmInput): Promise<EbioResult<string>>;
    reboot(serial: string, confirm: ConfirmInput): Promise<EbioResult<string>>;
    resetOpStamp(serial: string, confirm: ConfirmInput): Promise<EbioResult<string>>;
    /** Only 22:00-05:00 device time, once per device per 24 h (Part A 4). */
    resetTransactionStamp(serial: string, confirm: ConfirmInput, window?: {
        timezone?: string;
        lastSentAt?: Date | null;
    }): Promise<EbioResult<string>>;
    /** Double confirmation: target typed, address typed twice, re-authenticated (Part A 4). */
    changeWebServerAddress(serial: string, address: string, confirm: ConfirmInput): Promise<EbioResult<string>>;
    /** Manual title "ChangeWebPortNumber"; SOAPAction and element are DeviceCommand_ChangeWebServerPort (2.4 #2). */
    changeWebPortNumber(serial: string, port: number | string, confirm: ConfirmInput): Promise<EbioResult<string>>;
}
export interface EmployeeBasics {
    code: string;
    name: string;
    /** One location code or several (transfer overlap). */
    locations: string | readonly string[];
    role?: string | null;
    verificationType?: number | null;
}
export interface EmployeeFull extends EmployeeBasics {
    expiryFrom?: string | null;
    expiryTo?: string | null;
    cardNumber?: string | null;
    groupId?: string | null;
    photoBase64?: string | null;
}
export interface DeviceEdits {
    name?: string;
    direction?: string;
    deviceType?: string;
    timezone?: string;
    locationCode?: string;
    isAttendanceDevice?: boolean | string;
    activationCode?: string;
}
/** Convenience: one client per integration. */
export declare const createEbioClient: (cfg: EbioClientConfig) => EbioClient;
export {};
