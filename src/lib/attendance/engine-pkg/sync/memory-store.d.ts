/* eslint-disable */
import type { DeviceListEntry } from "../ebioserver/logs.js";
import type { BiometricLocationRow, CursorKey, DeviceHealthUpdate, DeviceUpsertResult, SyncAlert, SyncCursorRow, SyncDeviceRow, SyncIntegration, SyncRunLogRow, SyncStore } from "./ports.js";
export declare class MemorySyncStore implements SyncStore {
    integrations: SyncIntegration[];
    cursors: Map<string, SyncCursorRow>;
    runLogs: SyncRunLogRow[];
    locations: BiometricLocationRow[];
    devices: SyncDeviceRow[];
    alerts: SyncAlert[];
    identities: Array<{
        tenantId: string;
        employeeId: string;
        ebioCode: string;
        validFrom: string;
        validTo: string | null;
        integrationId?: string;
    }>;
    private seq;
    listIntegrations(tenantId?: string): Promise<SyncIntegration[]>;
    getCursor(key: CursorKey): Promise<{
        cursorValue: string | null;
        lastRunAt: Date | null;
        lastSuccessAt: Date | null;
        lastError: string | null;
        consecutiveFailures: number;
        tenantId: string;
        integrationId: string;
        locationCode: string | null;
        kind: import("./ports.js").SyncKind;
    } | null>;
    saveCursor(row: SyncCursorRow): Promise<void>;
    cursor(key: CursorKey): SyncCursorRow | null;
    appendRunLog(row: SyncRunLogRow): Promise<void>;
    listLocations(tenantId: string, integrationId: string): Promise<BiometricLocationRow[]>;
    upsertLocations(rows: BiometricLocationRow[]): Promise<void>;
    upsertDevices(tenantId: string, integrationId: string, list: DeviceListEntry[]): Promise<DeviceUpsertResult>;
    listDevices(tenantId: string, integrationId: string): Promise<{
        id: string;
        tenantId: string;
        integrationId: string;
        serialNumber: string;
        name: string | null;
        locationId: string | null;
        locationCode?: string | null;
        branchId?: string | null;
        timezone: string | null;
        isAttendanceDevice: boolean;
        lastPingAt: Date | null;
        lastPunchAt: Date | null;
        offlineSince: Date | null;
        offlineAlertedAt: Date | null;
        status: import("./ports.js").DeviceStatus;
    }[]>;
    updateDeviceHealth(_tenantId: string, updates: DeviceHealthUpdate[]): Promise<void>;
    activeEmployeeCodes(tenantId: string, date: string, integrationId?: string): Promise<{
        employeeId: string;
        ebioCode: string;
    }[]>;
    raiseAlert(a: SyncAlert): Promise<void>;
}
