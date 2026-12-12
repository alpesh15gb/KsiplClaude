/* eslint-disable */
import { cloudCallsDirect } from "./ports.js";
// Cursor poller over GetDeviceLogsByLogId (attendance-integration.md Part B 2e, Part A 2.4 #14, 3).
// Safety net for lost webhooks, or the primary feed when the webhook cannot be exposed. Runs per
// integration (and per location when configured). The cursor moves only after ingest has committed.
import { EbioSoapError, CIRCUIT_FAILURES, CIRCUIT_OPEN_MS } from "../ebioserver/errors.js";
import { maxLogId } from "../ebioserver/logs.js";
import { datePart } from "../time.js";
import { ingestContext, nowOf, } from "./ports.js";
export const POLL_PAGE = 500;
export const MAX_PAGES_PER_RUN = 40; // 20k logs per run; a big backlog drains over several runs
/** Fresh cursor row for a key. */
export function emptyCursor(key) {
    return { ...key, cursorValue: null, lastRunAt: null, lastSuccessAt: null, lastError: null, consecutiveFailures: 0 };
}
/**
 * Part B 2e: skip runs until lastRunAt + min(interval * 2^failures, 60 min). Part A 3: 5 consecutive failures
 * keep the circuit open for at least 15 minutes.
 */
export function dueAfterBackoff(cur, intervalMin, now) {
    if (!cur?.lastRunAt)
        return true;
    const f = cur.consecutiveFailures;
    let waitMs = Math.min(intervalMin * 2 ** f, 60) * 60000;
    if (f >= CIRCUIT_FAILURES)
        waitMs = Math.max(waitMs, CIRCUIT_OPEN_MS);
    // A minute of slack so a tick a few seconds early still runs on schedule.
    return now.getTime() - cur.lastRunAt.getTime() >= waitMs - 30000;
}
/** Next LogId to send. Unknown/exclusive: last id seen (never last + 1 on an unknown server: it could skip a log). */
export function nextLogIdToRequest(lastSeen, mode = "unknown") {
    if (lastSeen === null)
        return 0n;
    return mode === "inclusive" ? lastSeen + 1n : lastSeen;
}
const errText = (e) => {
    const kind = e instanceof EbioSoapError ? e.kind : "ERROR";
    const msg = e instanceof Error ? e.message : String(e);
    return `${kind}: ${msg}`.slice(0, 500);
};
/**
 * Record a failed run on the cursor (Part A 3: lastError, consecutiveFailures). Alerts: AUTH immediately
 * (pause and re-enter credentials), other failures at 3 and every 36 after (Part B 2e).
 */
export async function recordFailure(deps, integ, cur, e, alertType, now) {
    const prevWasAuth = cur.lastError?.startsWith("AUTH:") ?? false;
    const n = cur.consecutiveFailures + 1;
    const next = { ...cur, lastError: errText(e), consecutiveFailures: n };
    await deps.store.saveCursor(next);
    const kind = e instanceof EbioSoapError ? e.kind : "ERROR";
    const base = { tenantId: integ.tenantId, integrationId: integ.id, at: now };
    if (kind === "AUTH" && !prevWasAuth) {
        await deps.store.raiseAlert({ ...base, type: "ebio.auth.failed", severity: "critical",
            details: { integration: integ.name, job: cur.kind, message: "eBioServer rejected the API credentials; re-enter them in Setup" } });
    }
    else if (kind !== "AUTH" && (n === 3 || (n > 3 && n % 36 === 0))) {
        await deps.store.raiseAlert({ ...base, type: alertType, severity: "warning",
            details: { integration: integ.name, job: cur.kind, location: cur.locationCode, failures: n, error: kind } });
    }
    return next;
}
/** Clear the failure streak after a successful run. */
export async function recordSuccess(deps, cur, now, cursorValue) {
    const next = { ...cur, lastSuccessAt: now, lastError: null, consecutiveFailures: 0,
        ...(cursorValue !== undefined ? { cursorValue } : {}) };
    await deps.store.saveCursor(next);
    return next;
}
/** Load or create the cursor, mark lastRunAt. Returns null when backoff says not yet. */
export async function startRun(deps, key, intervalMin, now, force) {
    const cur = (await deps.store.getCursor(key)) ?? emptyCursor(key);
    if (!force && !dueAfterBackoff(cur, intervalMin, now))
        return null;
    const started = { ...cur, lastRunAt: now };
    await deps.store.saveCursor(started);
    return started;
}
const KIND = "device_logs_by_id";
/** Part B 2e: one run of the backstop poller for one integration. */
export async function pollDeviceLogs(deps, integ, opts = {}) {
    if (!integ.isActive)
        return { integrationId: integ.id, skipped: "inactive", locations: [] };
    if (!integ.pollEnabled)
        return { integrationId: integ.id, skipped: "poll_disabled", locations: [] };
    const locations = integ.pollPerLocation
        ? (await deps.store.listLocations(integ.tenantId, integ.id)).map((l) => l.code)
        : [null];
    const out = { integrationId: integ.id, locations: [] };
    const client = await deps.client(integ);
    for (const loc of locations.length ? locations : [null])
        out.locations.push(await pollOne(deps, integ, client, loc, opts));
    return out;
}
async function pollOne(deps, integ, client, locationCode, opts) {
    const now = nowOf(deps);
    const key = { tenantId: integ.tenantId, integrationId: integ.id, locationCode, kind: KIND };
    const res = { locationCode, outcome: "OK", pages: 0, pulled: 0, inserted: 0, duplicates: 0,
        unparseable: 0, skippedBeforeBackfill: 0, cursorFrom: null, cursorTo: null };
    let cur = await startRun(deps, key, integ.pollIntervalMin, now, opts.force ?? false);
    if (!cur)
        return { ...res, outcome: "SKIPPED" };
    res.cursorFrom = res.cursorTo = cur.cursorValue;
    const pageSize = integ.logPageSize ?? POLL_PAGE;
    const tolerance = (integ.logIdMode ?? "unknown") === "unknown" ? 1 : 0; // an inclusive server repeats the cursor row
    let last = cur.cursorValue ? BigInt(cur.cursorValue) : null;
    const badSamples = [];
    try {
        for (let page = 0; page < (opts.maxPages ?? MAX_PAGES_PER_RUN); page++) {
            const reqId = nextLogIdToRequest(last, integ.logIdMode);
            const r = await client.getDeviceLogsByLogId(reqId, pageSize, locationCode ?? "");
            if (!r.ok)
                throw new EbioSoapError(r.message, r.method, r.kind, r.retryable, r.status);
            res.pages++;
            const total = r.value.rows.length + r.value.bad.length;
            if (!total)
                break; // empty page: caught up
            res.pulled += r.value.rows.length;
            res.unparseable += r.value.bad.length;
            for (const b of r.value.bad)
                if (badSamples.length < 5)
                    badSamples.push(b.reason);
            const maxId = maxLogId(r.value);
            const keep = integ.backfillFrom
                ? r.value.rows.filter((x) => datePart(x.logDate) >= integ.backfillFrom)
                : r.value.rows;
            res.skippedBeforeBackfill += r.value.rows.length - keep.length;
            if (keep.length) {
                const s = await deps.ingest(deps.intakeStore, ingestContext(deps, integ, "API_CURSOR", now), keep);
                res.inserted += s.inserted;
                res.duplicates += s.duplicates;
            }
            // Ingest committed: only now may the cursor move (a crash before this line re-pulls; dedupe absorbs it).
            if (maxId === null || (last !== null && maxId <= last))
                break; // no progress (inclusive server echoing the cursor row)
            last = maxId;
            cur = { ...cur, cursorValue: last.toString() };
            await deps.store.saveCursor(cur);
            res.cursorTo = cur.cursorValue;
            if (total < pageSize - tolerance)
                break; // short page
        }
        if (res.unparseable) {
            res.outcome = "PARTIAL";
            await deps.store.raiseAlert({ tenantId: integ.tenantId, integrationId: integ.id, at: now, type: "ebio.unparseable",
                severity: "warning", details: { method: "GetDeviceLogsByLogId", count: res.unparseable, reasons: badSamples,
                    dedupeKey: `unparseable:GetDeviceLogsByLogId:${integ.id}:${now.toISOString().slice(0, 10)}` } });
        }
        await recordSuccess(deps, cur, now);
    }
    catch (e) {
        res.outcome = "FAILED";
        res.error = errText(e);
        await recordFailure(deps, integ, cur, e, "ebio.poll.failing", now);
        deps.log?.("ebio.poll.failed", { tenantId: integ.tenantId, integrationId: integ.id, location: locationCode, error: res.error });
    }
    await deps.store.appendRunLog({
        tenantId: integ.tenantId, integrationId: integ.id, kind: KIND, params: { location: locationCode, force: !!opts.force },
        startedAt: now, finishedAt: nowOf(deps), outcome: res.outcome,
        stats: { pages: res.pages, pulled: res.pulled, inserted: res.inserted, duplicates: res.duplicates, unparseable: res.unparseable,
            skippedBeforeBackfill: res.skippedBeforeBackfill, cursorFrom: res.cursorFrom, cursorTo: res.cursorTo },
        error: res.error ?? null,
    });
    return res;
}
/** Poll every active integration of a tenant (or all tenants); one integration's failure never stops another. */
export async function pollAllIntegrations(deps, tenantId, opts = {}) {
    const out = [];
    for (const integ of (await deps.store.listIntegrations(tenantId)).filter(cloudCallsDirect)) {
        try {
            out.push(await pollDeviceLogs(deps, integ, opts));
        }
        catch (e) {
            deps.log?.("ebio.poll.crashed", { tenantId: integ.tenantId, integrationId: integ.id, error: errText(e) });
            out.push({ integrationId: integ.id, locations: [{ locationCode: null, outcome: "FAILED", pages: 0, pulled: 0, inserted: 0,
                        duplicates: 0, unparseable: 0, skippedBeforeBackfill: 0, cursorFrom: null, cursorTo: null, error: errText(e) }] });
        }
    }
    return out;
}
