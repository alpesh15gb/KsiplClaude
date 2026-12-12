/* eslint-disable */
import { cloudCallsDirect } from "./ports.js";
// Nightly API reconciliation (attendance-integration.md Part B 2f, Part B 3 `attendance.nightly`, `ebio.reconcile`).
// For each active integration, every date D-1..D-N, one GetDeviceLogs call per BiometricLocation, ingested as
// API_DAILY. Rows the webhook or poller already stored are duplicates (same dedupeKey); `inserted` is what they
// missed. Returns the employee-dates to recompute (ingest also enqueues them).
import { EbioSoapError } from "../ebioserver/errors.js";
import { addDays, datePart, wallClockIn } from "../time.js";
import { emptyCursor } from "./poller.js";
import { ingestContext, nowOf } from "./ports.js";
export const NIGHTLY_REPROCESS_DAYS = 7;
export const MANUAL_RECONCILE_MAX_DAYS = 31;
export const RECOMPUTE_BATCH_SIZE = 100;
/** Part B 2f: alert when the API saw at least 20 punches and the webhook/poller had under 95 % of them. */
export const LOW_COVERAGE_MIN_API = 20;
export const LOW_COVERAGE_RATIO = 0.95;
const key = (j) => `${j.employeeId}|${j.attendanceDate}`;
/** Reconcile one date for one integration (Part B 2f reconcileDate). Throws after logging when a call fails. */
export async function reconcileDate(deps, integ, date, trigger) {
    const startedAt = nowOf(deps);
    const tenantId = integ.tenantId;
    const res = { integrationId: integ.id, date, outcome: "OK", apiCount: 0, inserted: 0, duplicates: 0,
        unparseable: 0, coverage: 1, perLocation: [], recompute: new Set() };
    try {
        const client = await deps.client(integ);
        const locs = (await deps.store.listLocations(tenantId, integ.id)).map((l) => l.code);
        for (const loc of locs.length ? locs : [""]) {
            const r = await client.getDeviceLogs(date, loc);
            if (!r.ok)
                throw new EbioSoapError(r.message, r.method, r.kind, r.retryable, r.status);
            const { rows, bad } = r.value;
            const st = { locationCode: loc, apiCount: rows.length, inserted: 0, duplicates: 0, unparseable: bad.length };
            if (rows.length) {
                const s = await deps.ingest(deps.intakeStore, ingestContext(deps, integ, "API_DAILY", startedAt), rows);
                st.inserted = s.inserted;
                st.duplicates = s.duplicates;
                for (const j of s.recompute ?? [])
                    res.recompute.add(key(j));
                for (const p of s.insertedRows ?? [])
                    if (p.employeeId)
                        res.recompute.add(`${p.employeeId}|${datePart(p.punchLocal)}`);
            }
            res.perLocation.push(st);
            res.apiCount += st.apiCount;
            res.inserted += st.inserted;
            res.duplicates += st.duplicates;
            res.unparseable += st.unparseable;
        }
        res.coverage = res.apiCount ? Number((res.duplicates / res.apiCount).toFixed(3)) : 1;
        if (res.unparseable)
            res.outcome = "PARTIAL";
        const now = nowOf(deps);
        const ck = { tenantId, integrationId: integ.id, locationCode: null, kind: "daily_reconcile" };
        const cur = (await deps.store.getCursor(ck)) ?? emptyCursor(ck);
        await deps.store.saveCursor({ ...cur, cursorValue: !cur.cursorValue || date > cur.cursorValue ? date : cur.cursorValue,
            lastRunAt: now, lastSuccessAt: now, lastError: null, consecutiveFailures: 0 });
        if (res.apiCount >= LOW_COVERAGE_MIN_API && res.coverage < LOW_COVERAGE_RATIO)
            await deps.store.raiseAlert({ tenantId, integrationId: integ.id, at: now, type: "ebio.webhook.low_coverage", severity: "warning",
                details: { integration: integ.name, date, coverage: res.coverage, missing: res.inserted, apiCount: res.apiCount } });
    }
    catch (e) {
        res.outcome = "FAILED";
        res.error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    }
    await deps.store.appendRunLog({
        tenantId, integrationId: integ.id, kind: "daily_reconcile", params: { date, trigger }, startedAt, finishedAt: nowOf(deps),
        outcome: res.outcome, error: res.error ?? null,
        stats: { apiCount: res.apiCount, missingInserted: res.inserted, duplicates: res.duplicates, unparseable: res.unparseable,
            webhookCoverage: res.coverage, perLocation: Object.fromEntries(res.perLocation.map((l) => [l.locationCode || "all", l.apiCount])) },
    });
    return res;
}
/** D-1..D-N in Asia/Kolkata, newest first. */
export function reconcileDates(now, days = NIGHTLY_REPROCESS_DAYS, tz = "Asia/Kolkata") {
    const today = datePart(wallClockIn(now, tz));
    return Array.from({ length: days }, (_, i) => addDays(today, -(i + 1)));
}
/**
 * Part B 2f nightly reconcile: per active integration, per date, per location. A failing date never stops the
 * others; it is returned in `failed` for the `ebio.reconcile` retry job.
 */
export async function nightlyReconcile(deps, tenantId, opts = {}) {
    const dates = opts.dates ?? reconcileDates(nowOf(deps), opts.days ?? NIGHTLY_REPROCESS_DAYS);
    if (dates.length > MANUAL_RECONCILE_MAX_DAYS)
        throw new Error(`at most ${MANUAL_RECONCILE_MAX_DAYS} dates per reconcile`);
    const out = { tenantId, dates, results: [], failed: [], recompute: new Set() };
    for (const integ of (await deps.store.listIntegrations(tenantId)).filter((i) => i.isActive && i.tenantId === tenantId && cloudCallsDirect(i))) {
        for (const date of dates) {
            const r = await reconcileDate(deps, integ, date, opts.dates ? "manual" : "schedule");
            out.results.push(r);
            for (const k of r.recompute)
                out.recompute.add(k);
            if (r.outcome === "FAILED")
                out.failed.push({ integrationId: integ.id, date, error: r.error ?? "failed" });
        }
    }
    return out;
}
/** Inclusive manual range (HR "Reconcile from device", max 31 days). */
export function manualReconcileDates(from, to) {
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
        out.push(d);
        if (out.length > MANUAL_RECONCILE_MAX_DAYS)
            throw new Error(`at most ${MANUAL_RECONCILE_MAX_DAYS} days per reconcile`);
    }
    return out;
}
/**
 * Part B 2f / 3: re-process every active employee in batches of 100 over the window
 * (2,500 employees -> 25 jobs). `today` is the IST date the nightly runs for.
 */
export function planRecomputeBatches(tenantId, employeeIds, dates, today, size = RECOMPUTE_BATCH_SIZE) {
    const ids = [...employeeIds].sort();
    const jobs = [];
    for (let i = 0; i < ids.length; i += size)
        jobs.push({ name: "attendance.recomputeRange", singletonKey: `range:${tenantId}:${today}:${i}`,
            data: { tenantId, dates, employeeIds: ids.slice(i, i + size) } });
    return jobs;
}
/** "employeeId|date" set -> RecomputeJob rows. */
export function recomputeJobsFrom(tenantId, set, reason = "punch") {
    return [...set].map((k) => { const [employeeId, attendanceDate] = k.split("|"); return { tenantId, employeeId, attendanceDate, reason }; });
}
