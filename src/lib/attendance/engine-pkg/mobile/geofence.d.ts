/* eslint-disable */
/** Default fence radius when a row has none (spec 5.4: "default 200 m"). */
export declare const DEFAULT_RADIUS_M = 200;
/** ASSUMPTION (1.6): up to 50 m of reported GPS error is forgiven. */
export declare const DEFAULT_GPS_FORGIVENESS_M = 50;
/** Mean Earth radius used by the haversine formula (sketch 2h). */
export declare const EARTH_RADIUS_M = 6371008.8;
/** A Geofence row (Part D: branchId or projectId, name, lat/lng Decimal(9,6), radiusM Int). */
export interface GeofenceRow {
    id: string;
    name: string;
    lat: number;
    lng: number;
    radiusM?: number | null;
    branchId?: string | null;
    projectId?: string | null;
    isActive?: boolean;
    validFrom?: string | null;
    validTo?: string | null;
}
export interface FenceResult {
    inside: boolean;
    geofenceId: string | null;
    distanceM: number | null;
    message: string;
}
export interface GeofenceOptions {
    /** Reported accuracy forgiven up to this many metres (default 50). */
    gpsForgivenessM?: number;
}
export declare const NO_FENCE_MESSAGE = "No punch location is set up for your branch or project. Ask HR.";
/** Haversine distance in metres (sketch 2h). 0.001 deg latitude is about 111.2 m. */
export declare function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number;
/** Fences usable on a date: active, inside their optional validity window, with a sane centre. */
export declare function fencesOnDate(rows: GeofenceRow[], date: string): GeofenceRow[];
/**
 * Nearest fence edge wins (sketch 2h). Inside when distance <= radius + min(accuracy, forgiveness).
 * No fence configured = outside, with a plain message asking HR to set one up.
 */
export declare function checkGeofence(lat: number, lng: number, accuracyM: number | null | undefined, fences: GeofenceRow[], opts?: GeofenceOptions): FenceResult;
