/* eslint-disable */
import type { DeviceListEntry } from "../ebioserver/logs.js";
import { type BiometricLocationRow, type DeviceHealthUpdate, type SyncDeps, type SyncDeviceRow, type SyncIntegration } from "./ports.js";
export declare const OFFLINE_AFTER_MIN = 30;
export interface HealthEvaluation {
    update: DeviceHealthUpdate;
    transition: "went_offline" | "came_online" | null;
    /** Push to send now (at most one per outage, and back-online only after an offline push). */
    push: "offline" | "online" | null;
}
/** Pure: next health state of one device. */
export declare function evaluateDevice(d: SyncDeviceRow, lastPingAt: Date | null, now: Date, opts: {
    offlineAfterMin?: number;
    inShift: boolean;
}): HealthEvaluation;
/** IST dates an outage touches, from offlineSince to `until` inclusive (for DEVICE_OFFLINE_DAY exceptions). */
export declare function offlineDates(offlineSince: Date, until: Date, tz?: string): string[];
/** Info for the engine's DEVICE_OFFLINE_DAY exceptions (Part C schema additions): one per device per date. */
export interface DeviceOfflineDay {
    type: "DEVICE_OFFLINE_DAY";
    tenantId: string;
    integrationId: string;
    deviceId: string;
    serialNumber: string;
    locationCode: string | null;
    branchId: string | null;
    date: string;
    offlineSince: Date;
}
export declare function deviceOfflineDays(devices: SyncDeviceRow[], updates: DeviceHealthUpdate[], now: Date): DeviceOfflineDay[];
export interface DeviceHealthOptions {
    offlineAfterMin?: number;
    /**
     * Part B 2g step 3: true when now lies inside a shift rostered for the device's site. Defaults to always true
     * (push every outage) until the roster query is wired in.
     */
    withinShiftHours?: (device: SyncDeviceRow, now: Date) => boolean | Promise<boolean>;
    /** Skip GetDeviceList (when the hourly device sync runs separately). */
    skipDeviceList?: boolean;
}
export interface DeviceHealthResult {
    integrationId: string;
    deviceList: {
        ok: boolean;
        devices: number;
        unparsed: number;
        created: number;
        updated: number;
        moved: number;
        error?: string;
    };
    pinged: number;
    pingFailures: number;
    online: number;
    offline: number;
    unknown: number;
    transitions: Array<{
        serialNumber: string;
        transition: "went_offline" | "came_online";
        pushed: boolean;
    }>;
    offlineDays: DeviceOfflineDay[];
}
/** Locations carried by GetDeviceList (Part A 5.2 import), deduplicated by code. */
export declare function locationsFromDeviceList(tenantId: string, integrationId: string, devices: DeviceListEntry[]): BiometricLocationRow[];
/** Part B 2g deviceHealth(integrationId). */
export declare function deviceHealth(deps: SyncDeps, integ: SyncIntegration, opts?: DeviceHealthOptions): Promise<DeviceHealthResult>;
