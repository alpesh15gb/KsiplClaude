/* eslint-disable */
export type PunchSource = "WEBHOOK" | "API_CURSOR" | "API_DAILY" | "API_EMPLOYEE_DAY" | "MANUAL_IMPORT" | "MOBILE";
/** Intake-time facts only (RawPunch.flags). Later state is derived at compute time, never written back. */
export type IntakeFlag = "UNMAPPED_EMPLOYEE" | "UNKNOWN_DEVICE" | "CLOCK_SKEW" | "FUTURE_TIME" | "NON_ATTENDANCE_DEVICE" | "LOCKED_PERIOD" | "OUTSIDE_GEOFENCE" | "MOCK_LOCATION" | "LOW_ACCURACY";
export type DeliveryOutcome = "ACCEPTED" | "PARTIAL" | "REJECTED_AUTH" | "REJECTED_DECRYPT" | "REJECTED_PARSE" | "ERROR";
/** One webhook / API record after normalisation (codec.normalizeRecord). */
export interface EbioRecord {
    employeeCode: string;
    logDate: string;
    downloadDate?: string;
    deviceName?: string;
    serialNumber?: string;
    direction?: string;
    deviceDirection?: string;
    workCode?: string;
    verificationType?: string;
    gps?: string;
    raw: Record<string, unknown>;
}
/** What every source hands to ingestPunches. */
export type IngestInput = Omit<EbioRecord, "employeeCode"> & {
    employeeCode?: string;
    ebioLogId?: bigint | number;
    locationName?: string;
    employeeId?: string;
    clientMutationId?: string;
    extraFlags?: IntakeFlag[];
    punchUtc?: Date;
};
export interface IngestStats {
    received: number;
    inserted: number;
    duplicates: number;
    unmapped: number;
}
export interface BiometricIntegrationRow {
    id: string;
    tenantId: string;
    name: string;
    isActive: boolean;
    webhookPathToken: string;
    webhookSuccessText: string;
    webhookAesKeyEnc: string | null;
    allowedSourceIps: string[];
    deviceTimezone: string;
    baseUrl?: string | null;
    apiUserName?: string | null;
    apiPasswordEnc?: string | null;
}
export interface BiometricDeviceRow {
    id: string;
    tenantId: string;
    integrationId: string;
    serialNumber: string;
    name: string | null;
    timezone: string | null;
    isAttendanceDevice: boolean;
    lastPunchAt: Date | null;
    lastPingAt?: Date | null;
    status?: string;
}
export interface EmployeeBiometricIdentityRow {
    id?: string;
    tenantId: string;
    employeeId: string;
    ebioCode: string;
    validFrom: string;
    validTo: string | null;
}
/** A RawPunch row as the package produces it. Adapters convert punchLocal with wallToDate for @db.Timestamp. */
export interface RawPunchRow {
    id?: string;
    tenantId: string;
    dedupeKey: string;
    source: PunchSource;
    ebioCode: string | null;
    employeeId: string | null;
    deviceSerial: string | null;
    deviceId: string | null;
    deviceName: string | null;
    punchLocal: string;
    punchUtc: Date;
    downloadLocal: string | null;
    direction: string | null;
    deviceDirection: string | null;
    workCode: string | null;
    verificationType: string | null;
    gpsLat: number | null;
    gpsLng: number | null;
    ebioLogId: bigint | null;
    isIllegal: boolean;
    flags: IntakeFlag[];
    payload: Record<string, unknown>;
    deliveryId: string | null;
}
export interface WebhookDeliveryRow {
    id: string;
    tenantId: string | null;
    integrationId: string | null;
    remoteIp: string | null;
    encrypted: boolean;
    bodyBytes: number;
    rawBody: string | null;
    recordCount: number;
    insertedCount: number;
    duplicateCount: number;
    outcome: DeliveryOutcome;
    error: string | null;
}
/** Debounced recompute request (AttendanceRecomputeJob). */
export interface RecomputeJob {
    tenantId: string;
    employeeId: string;
    attendanceDate: string;
    reason: string;
}
