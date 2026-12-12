/* eslint-disable */
// Job table (attendance-integration.md Part B 3) as data, plus `jobsDue(now)`. No pg-boss dependency: the
// worker's tick (every minute) calls jobsDue and sends each job with its singletonKey. Crons are evaluated on
// the Asia/Kolkata wall clock. eBioServer jobs are per BiometricIntegration (Part A 6.4); interval jobs get a
// stable per-integration minute offset (the tick's jitter) so 10 installs do not all fire on minute 0.
import { createHash } from "node:crypto";
import { wallClockIn } from "../time.js";
export const TIMEZONE = "Asia/Kolkata";
/** Part B 3 job table. */
export const JOBS = [
    { name: "ebio.tick", cron: "* * * * *", scope: "global", singletonKey: "tick", retry: null, concurrency: 1,
        note: "fans out due per-integration jobs" },
    { name: "ebio.poll", cron: null, intervalFrom: "pollIntervalMin", scope: "integration", singletonKey: "poll:<integrationId>",
        retry: null, concurrency: 1, soapInFlight: 2, note: "GetDeviceLogsByLogId cursor poller; own backoff in SyncCursor (2e)" },
    { name: "attendance.nightly", cron: "0 2 * * *", scope: "tenant", singletonKey: "nightly:<tenantId>",
        retry: { limit: 2, delaySec: 900 }, concurrency: 1, soapInFlight: 2,
        note: "reconcile D-1..D-7 per integration and location, then recomputeRange batches (2f)" },
    { name: "attendance.recomputeRange", cron: null, scope: "tenant", singletonKey: "range:<tenantId>:<date>:<offset>",
        retry: { limit: 2, delaySec: 60 }, concurrency: 10, note: "from nightly: 100 employees x 7 dates per job" },
    { name: "ebio.reconcile", cron: null, scope: "integration", singletonKey: "recon:<integrationId>:<date>",
        retry: { limit: 3, delaySec: 600 }, concurrency: 1, soapInFlight: 2, note: "retry of a failed nightly date; on demand per date" },
    { name: "ebio.deviceHealth", cron: null, everyMin: 5, scope: "integration", singletonKey: "health:<integrationId>",
        retry: null, concurrency: 1, soapInFlight: 2, note: "GetDeviceList + GetDeviceLastPing, 30-min offline rule (2g)" },
    { name: "ebio.identityChanged", cron: null, scope: "tenant", singletonKey: "ident:<identityId>",
        retry: { limit: 3, delaySec: 60 }, concurrency: 5, note: "identity edited on a profile" },
    { name: "attendance.recompute", cron: null, scope: "global", singletonKey: "", retry: null, concurrency: 10,
        note: "worker loop every 15 s, claims rows with notBefore <= now()" },
    { name: "ebio.purgeDeliveries", cron: "30 3 * * *", scope: "global", singletonKey: "purgeDeliveries", retry: null, concurrency: 1,
        note: "rawBody older than 30 days" },
    { name: "attendance.purgeSelfies", cron: "45 3 * * *", scope: "global", singletonKey: "purgeSelfies", retry: null, concurrency: 1,
        note: "selfie files past selfieRetentionDays" },
    // Part A 5.8 drift report (SyncCursor kind employee_codes), per integration; listed here so the tick fans it out.
    { name: "ebio.driftReport", cron: "0 2 * * *", scope: "integration", singletonKey: "drift:<integrationId>:<date>",
        retry: { limit: 2, delaySec: 900 }, concurrency: 1, soapInFlight: 2, note: "GetEmployeeCodes vs active identities (Part A 5.8)" },
];
// ---------- minimal cron ----------
function fieldMatches(expr, value, min, max) {
    return expr.split(",").some((part) => {
        const [rangePart, stepPart] = part.split("/");
        const step = stepPart ? Number(stepPart) : 1;
        if (!(step >= 1))
            throw new Error(`bad cron step ${part}`);
        let lo, hi;
        if (rangePart === "*") {
            lo = min;
            hi = max;
        }
        else if (rangePart.includes("-")) {
            [lo, hi] = rangePart.split("-").map(Number);
        }
        else {
            lo = Number(rangePart);
            hi = stepPart ? max : lo;
        }
        if (![lo, hi].every((n) => Number.isInteger(n) && n >= min && n <= max))
            throw new Error(`bad cron field ${part}`);
        return value >= lo && value <= hi && (value - lo) % step === 0;
    });
}
/** True when the 5-field cron matches the minute of `now` on the given zone's wall clock. Sunday = 0 or 7. */
export function cronMatches(cron, now, tz = TIMEZONE) {
    const f = cron.trim().split(/\s+/);
    if (f.length !== 5)
        throw new Error(`cron needs 5 fields: ${cron}`);
    const w = wallClockIn(now, tz); // yyyy-MM-dd HH:mm:ss
    const [y, mo, d, h, mi] = [w.slice(0, 4), w.slice(5, 7), w.slice(8, 10), w.slice(11, 13), w.slice(14, 16)].map(Number);
    const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
    const dowOk = fieldMatches(f[4].replace(/\b7\b/g, "0"), dow, 0, 6);
    const domOk = fieldMatches(f[2], d, 1, 31);
    // Standard cron: when both day fields are restricted, either may match.
    const dayOk = f[2] !== "*" && f[4] !== "*" ? domOk || dowOk : domOk && dowOk;
    return fieldMatches(f[0], mi, 0, 59) && fieldMatches(f[1], h, 0, 23) && fieldMatches(f[3], mo, 1, 12) && dayOk;
}
/** Stable minute offset in [0, interval) per integration (the tick's jitter). */
export function stableOffset(id, intervalMin) {
    return createHash("sha256").update(id).digest().readUInt32BE(0) % Math.max(1, intervalMin);
}
/** Interval due check on whole minutes since the epoch (zone-independent for divisors of 60). */
export function intervalDue(now, intervalMin, offset) {
    const minute = Math.floor(now.getTime() / 60000);
    return intervalMin >= 1 && (minute - offset) % intervalMin === 0;
}
const fill = (tpl, v) => tpl.replace(/<(\w+)>/g, (m, k) => v[k] ?? m);
/**
 * Jobs due at this minute (excluding `ebio.tick` itself and triggered-only jobs). Per-integration jobs are
 * expanded for every active integration; tenant jobs for every tenant with one.
 */
export function jobsDue(now, ctx, jobs = JOBS) {
    const active = ctx.integrations.filter((i) => i.isActive);
    const tenants = [...new Set(ctx.tenantIds ?? active.map((i) => i.tenantId))].sort();
    const date = wallClockIn(now, TIMEZONE).slice(0, 10);
    const out = [];
    for (const j of jobs) {
        if (j.name === "ebio.tick")
            continue;
        if (j.scope === "integration") {
            for (const i of active) {
                let due;
                if (j.intervalFrom === "pollIntervalMin") {
                    if (i.pollEnabled === false)
                        continue;
                    const iv = i.pollIntervalMin ?? 10;
                    due = intervalDue(now, iv, stableOffset(i.id, iv));
                }
                else if (j.everyMin) {
                    due = intervalDue(now, j.everyMin, stableOffset(i.id, j.everyMin));
                }
                else if (j.cron) {
                    due = cronMatches(j.cron, now);
                }
                else
                    continue;
                if (due)
                    out.push({ name: j.name, tenantId: i.tenantId, integrationId: i.id,
                        singletonKey: fill(j.singletonKey, { tenantId: i.tenantId, integrationId: i.id, date }),
                        data: { tenantId: i.tenantId, integrationId: i.id } });
            }
        }
        else if (j.cron && cronMatches(j.cron, now)) {
            if (j.scope === "tenant") {
                for (const t of tenants)
                    out.push({ name: j.name, tenantId: t, singletonKey: fill(j.singletonKey, { tenantId: t, date }), data: { tenantId: t } });
            }
            else {
                out.push({ name: j.name, singletonKey: fill(j.singletonKey, { date }), data: {} });
            }
        }
    }
    return out;
}
