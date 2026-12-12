/* eslint-disable */
// Server-side geofence check for mobile punches (attendance-integration.md Part B 1.6, sketch 2h; spec 5.4).
// Pure: no I/O. The caller loads the Geofence rows of the employee's branch and projects on the punch date.
/** Default fence radius when a row has none (spec 5.4: "default 200 m"). */
export const DEFAULT_RADIUS_M = 200;
/** ASSUMPTION (1.6): up to 50 m of reported GPS error is forgiven. */
export const DEFAULT_GPS_FORGIVENESS_M = 50;
/** Mean Earth radius used by the haversine formula (sketch 2h). */
export const EARTH_RADIUS_M = 6371008.8;
export const NO_FENCE_MESSAGE = "No punch location is set up for your branch or project. Ask HR.";
/** Haversine distance in metres (sketch 2h). 0.001 deg latitude is about 111.2 m. */
export function distanceM(lat1, lng1, lat2, lng2) {
    const r = (x) => (x * Math.PI) / 180;
    const a = Math.sin(r(lat2 - lat1) / 2) ** 2
        + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}
/** Fences usable on a date: active, inside their optional validity window, with a sane centre. */
export function fencesOnDate(rows, date) {
    return rows.filter((f) => f.isActive !== false
        && (!f.validFrom || f.validFrom <= date)
        && (!f.validTo || f.validTo >= date)
        && Number.isFinite(f.lat) && Number.isFinite(f.lng));
}
const radiusOf = (f) => typeof f.radiusM === "number" && Number.isFinite(f.radiusM) && f.radiusM > 0 ? f.radiusM : DEFAULT_RADIUS_M;
/**
 * Nearest fence edge wins (sketch 2h). Inside when distance <= radius + min(accuracy, forgiveness).
 * No fence configured = outside, with a plain message asking HR to set one up.
 */
export function checkGeofence(lat, lng, accuracyM, fences, opts = {}) {
    if (!fences.length)
        return { inside: false, geofenceId: null, distanceM: null, message: NO_FENCE_MESSAGE };
    const forgive = Math.max(0, opts.gpsForgivenessM ?? DEFAULT_GPS_FORGIVENESS_M);
    const acc = typeof accuracyM === "number" && Number.isFinite(accuracyM) ? Math.max(accuracyM, 0) : 0;
    let best = null;
    for (const f of fences) {
        const d = distanceM(lat, lng, f.lat, f.lng);
        const r = radiusOf(f);
        if (!best || d - r < best.d - best.r)
            best = { f, d, r };
    }
    const { f, d, r } = best;
    const inside = d <= r + Math.min(acc, forgive);
    return {
        inside,
        geofenceId: f.id,
        distanceM: Math.round(d),
        message: inside
            ? `Inside ${f.name}`
            : `You are ${Math.max(1, Math.round(d - r))} m outside ${f.name} (allowed ${r} m).`,
    };
}
