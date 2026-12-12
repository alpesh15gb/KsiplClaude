/* eslint-disable */
import { isUuid } from "../intake/dedupe.js";
import { wallClockIn } from "../time.js";
import { checkGeofence, fencesOnDate } from "./geofence.js";
export const MOBILE_DEFAULTS = {
    geofenceOutside: "FLAG",
    approvalRule: "ANY_ONE",
    mockLocation: "BLOCK",
    lowAccuracy: "FLAG",
    maxAccuracyM: 100,
    gpsForgivenessM: 50,
    maxOutboxAgeDays: 7,
    clockSkewToleranceSec: 300,
    clientAfterSentToleranceMs: 60000, // sketch 2h tolerates 60 s of clientAt after sentAt
    timezone: "Asia/Kolkata",
};
export const MESSAGES = {
    badBody: "Punch data is incomplete. Update the app and try again.",
    disabled: "Phone punch is not switched on for you. Ask HR to turn it on, or use the biometric device.",
    badTime: "Punch time is not valid. Raise a regularisation instead.",
    selfieRequired: "Take a selfie to punch.",
    selfieNotFound: "Selfie upload not found. Retake the selfie and punch again.",
    mockLocation: "Your phone is using a fake location. Turn off any location-changing app and try again.",
    lowAccuracy: (m) => `Your location is not accurate enough (about ${m} m). Move to an open area and try again.`,
    notRecorded: "Punch not recorded.",
};
/** Employee override wins over the branch default; with neither, phone punch is off. */
export function resolveMobilePunchAccess(inp) {
    if (typeof inp.employeeOverride === "boolean") {
        return { enabled: inp.employeeOverride, source: "EMPLOYEE",
            reason: inp.employeeOverride ? "HR_ENABLED_FOR_EMPLOYEE" : "HR_DISABLED_FOR_EMPLOYEE",
            enabledBy: inp.enabledBy ?? null, enabledAt: inp.enabledAt ?? null };
    }
    const on = inp.branchDefault === true;
    return { enabled: on, source: "BRANCH", reason: on ? "BRANCH_DEFAULT_ON" : "BRANCH_DEFAULT_OFF", enabledBy: null, enabledAt: null };
}
const ALLOWED = new Set([
    "clientMutationId", "direction", "clientAt", "sentAt", "lat", "lng", "accuracyM",
    "selfieDocumentId", "isMockLocation", "deviceRegistrationId",
]);
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:?\d{2})$/;
/** ISO 8601 date-time with seconds and an explicit zone (Z or +hh:mm), calendar-checked. Returns ms or null. */
export function parseIsoInstant(s) {
    if (typeof s !== "string")
        return null;
    const m = s.match(ISO);
    if (!m)
        return null;
    const [, y, mo, d, h, mi, se, , zone] = m;
    const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
    const back = new Date(wall);
    if (back.getUTCFullYear() !== +y || back.getUTCMonth() !== +mo - 1 || back.getUTCDate() !== +d
        || back.getUTCHours() !== +h || back.getUTCMinutes() !== +mi || back.getUTCSeconds() !== +se)
        return null;
    if (zone !== "Z") {
        const zh = +zone.slice(1, 3), zm = +zone.slice(-2);
        if (zh > 14 || zm > 59)
            return null;
    }
    const normalized = zone !== "Z" && zone.length === 5 ? s.slice(0, -5) + zone.slice(0, 3) + ":" + zone.slice(3) : s;
    const ms = Date.parse(normalized);
    return Number.isFinite(ms) ? ms : null;
}
const isNum = (v, min, max) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const isNonEmpty = (v, max = 200) => typeof v === "string" && v.length > 0 && v.length <= max;
/** Strict schema check (sketch 2h `Body ... .strict()`). Unknown fields such as employeeId are a 400. */
export function parseMobilePunchBody(input) {
    const bad = { ok: false, status: 400, code: "BAD_BODY", message: MESSAGES.badBody };
    if (!input || typeof input !== "object" || Array.isArray(input))
        return bad;
    const b = input;
    if (Object.keys(b).some((k) => !ALLOWED.has(k)))
        return bad;
    if (typeof b.clientMutationId !== "string" || !isUuid(b.clientMutationId))
        return bad;
    if (b.direction !== "IN" && b.direction !== "OUT")
        return bad;
    if (parseIsoInstant(b.clientAt) === null || parseIsoInstant(b.sentAt) === null)
        return bad;
    if (!isNum(b.lat, -90, 90) || !isNum(b.lng, -180, 180))
        return bad;
    if (!isNum(b.accuracyM, 0, 10000))
        return bad;
    if (b.selfieDocumentId !== undefined && !isNonEmpty(b.selfieDocumentId))
        return bad;
    if (b.isMockLocation !== undefined && typeof b.isMockLocation !== "boolean")
        return bad;
    if (b.deviceRegistrationId !== undefined && !isNonEmpty(b.deviceRegistrationId))
        return bad;
    return { ok: true, body: b };
}
/** punchLocal of a valid body: wall clock of clientAt in the policy zone (IST by default). */
export function punchLocalOf(body, tz = MOBILE_DEFAULTS.timezone) {
    return wallClockIn(new Date(parseIsoInstant(body.clientAt)), tz);
}
/**
 * Validate one punch against the policy on its date (1.6, sketch 2h). Order: schema 400, mobile off 403,
 * time 422, selfie 422, mock location, accuracy, geofence (BLOCK 422 / FLAG, the default, accepted with a flag).
 * needsApproval = OUTSIDE_GEOFENCE or MOCK_LOCATION (see approval.ts); otherwise the punch is auto-approved.
 */
export function validateMobilePunch(input, settings, ctx) {
    const parsed = parseMobilePunchBody(input);
    if (!parsed.ok)
        return parsed;
    const b = parsed.body;
    const reject = (status, code, message) => ({ ok: false, status, code, message });
    if (!settings.mobilePunchEnabled)
        return reject(403, "DISABLED", MESSAGES.disabled);
    // Time (1.6): clientAt after sentAt or older than the outbox expiry is rejected; skew via sentAt only flags.
    const clientMs = parseIsoInstant(b.clientAt);
    const sentMs = parseIsoInstant(b.sentAt);
    const nowMs = ctx.serverNow.getTime();
    const maxAgeMs = (settings.maxOutboxAgeDays ?? MOBILE_DEFAULTS.maxOutboxAgeDays) * 86400000;
    if (clientMs - sentMs > MOBILE_DEFAULTS.clientAfterSentToleranceMs
        || sentMs - clientMs > maxAgeMs || nowMs - clientMs > maxAgeMs)
        return reject(422, "BAD_TIME", MESSAGES.badTime);
    const clockSkewSeconds = Math.round((sentMs - nowMs) / 1000);
    const skewTol = settings.clockSkewToleranceSec ?? MOBILE_DEFAULTS.clockSkewToleranceSec;
    // Selfie: required by policy; a given id must be a Document of this employee in this tenant.
    if (settings.selfieRequired && !b.selfieDocumentId)
        return reject(422, "SELFIE_REQUIRED", MESSAGES.selfieRequired);
    if (b.selfieDocumentId) {
        const doc = ctx.selfieDocument;
        if (!doc || doc.id !== b.selfieDocumentId || doc.tenantId !== ctx.tenantId || doc.employeeId !== ctx.employeeId)
            return reject(422, "SELFIE_NOT_FOUND", MESSAGES.selfieNotFound);
    }
    const flags = [];
    let needsApproval = false;
    if (Math.abs(clockSkewSeconds) > skewTol)
        flags.push("CLOCK_SKEW"); // flag only, never excluded
    const isMock = b.isMockLocation === true;
    if (isMock) {
        if ((settings.mockLocation ?? MOBILE_DEFAULTS.mockLocation) === "BLOCK")
            return reject(422, "MOCK_LOCATION", `${MESSAGES.mockLocation} ${MESSAGES.notRecorded}`);
        flags.push("MOCK_LOCATION");
        needsApproval = true;
    }
    const maxAcc = settings.maxAccuracyM ?? MOBILE_DEFAULTS.maxAccuracyM;
    if (b.accuracyM > maxAcc) {
        if ((settings.lowAccuracy ?? MOBILE_DEFAULTS.lowAccuracy) === "BLOCK")
            return reject(422, "LOW_ACCURACY", `${MESSAGES.lowAccuracy(Math.round(b.accuracyM))} ${MESSAGES.notRecorded}`);
        flags.push("LOW_ACCURACY");
    }
    const tz = settings.timezone ?? MOBILE_DEFAULTS.timezone;
    const punchLocal = wallClockIn(new Date(clientMs), tz);
    const fence = checkGeofence(b.lat, b.lng, b.accuracyM, fencesOnDate(ctx.fences, punchLocal.slice(0, 10)), {
        gpsForgivenessM: settings.gpsForgivenessM ?? MOBILE_DEFAULTS.gpsForgivenessM,
    });
    if (!fence.inside) {
        if ((settings.geofenceOutside ?? MOBILE_DEFAULTS.geofenceOutside) === "BLOCK")
            return reject(422, "OUTSIDE_GEOFENCE", `${fence.message} ${MESSAGES.notRecorded}`);
        flags.push("OUTSIDE_GEOFENCE");
        needsApproval = true;
    }
    const { selfieDocumentId, ...payload } = b; // payload = request minus the selfie
    const clientAt = new Date(clientMs);
    const ingestInput = {
        employeeId: ctx.employeeId,
        clientMutationId: b.clientMutationId,
        direction: b.direction,
        logDate: punchLocal,
        punchUtc: clientAt,
        gps: `${b.lat},${b.lng}`,
        extraFlags: flags,
        raw: { ...payload },
    };
    const detail = {
        tenantId: ctx.tenantId,
        employeeId: ctx.employeeId,
        selfieDocumentId: selfieDocumentId ?? null,
        lat: b.lat,
        lng: b.lng,
        accuracyM: Math.round(b.accuracyM),
        insideGeofence: fence.inside,
        geofenceId: fence.geofenceId,
        distanceM: fence.distanceM,
        isMockLocation: isMock,
        clientAt,
        sentAt: new Date(sentMs),
        needsApproval,
    };
    return { ok: true, body: b, punchLocal, ingestInput, detail, flags, fence, needsApproval, clockSkewSeconds };
}
