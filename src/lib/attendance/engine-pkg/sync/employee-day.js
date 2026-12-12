/* eslint-disable */
import { cloudCallsDirect } from "./ports.js";
// "Refresh from device" for one employee and date (attendance-integration.md Part B 2f, source API_EMPLOYEE_DAY).
// Calls GetEmployeePunchLogs on each active integration and ingests the exact punches. The result grammar is
// UNKNOWN (Part A 2.4 #15): punches without seconds are returned for display only and never ingested,
// because a guessed ":00" would hash differently from the webhook record and create a second row.
import { employeePunchesToIngest } from "../ebioserver/logs.js";
import { addDays } from "../time.js";
import { ingestContext, nowOf } from "./ports.js";
/** Part B 2f: once per employee/date per 2 minutes. */
export const REFRESH_MIN_INTERVAL_MS = 2 * 60000;
/** In-memory limiter; a multi-instance app swaps in a shared one (same interface). */
export class RefreshLimiter {
    constructor(intervalMs = REFRESH_MIN_INTERVAL_MS) {
        this.intervalMs = intervalMs;
        this.last = new Map();
    }
    /** True (and records the attempt) when the key may run now. */
    tryAcquire(key, now) {
        const prev = this.last.get(key);
        if (prev !== undefined && now.getTime() - prev < this.intervalMs)
            return false;
        this.last.set(key, now.getTime());
        return true;
    }
}
export async function refreshEmployeeDay(deps, input, limiter) {
    const now = nowOf(deps);
    let code = input.ebioCode ?? null;
    if (!code && input.employeeId) {
        const ids = await deps.store.activeEmployeeCodes(input.tenantId, input.date);
        code = ids.find((x) => x.employeeId === input.employeeId)?.ebioCode ?? null;
    }
    const out = { status: "OK", ebioCode: code, perIntegration: [], inserted: 0 };
    if (!code)
        return { ...out, status: "NO_IDENTITY" };
    if (limiter && !limiter.tryAcquire(`${input.tenantId}|${code}|${input.date}`, now))
        return { ...out, status: "RATE_LIMITED" };
    const dates = input.includeNextDay ? [input.date, addDays(input.date, 1)] : [input.date];
    const integs = (await deps.store.listIntegrations(input.tenantId)).filter((i) => i.isActive && i.tenantId === input.tenantId && cloudCallsDirect(i));
    for (const integ of integs)
        for (const date of dates)
            out.perIntegration.push(await refreshOne(deps, integ, code, date, now, out));
    if (out.perIntegration.some((p) => p.error))
        out.status = "PARTIAL";
    return out;
}
async function refreshOne(deps, integ, code, date, now, acc) {
    const row = { integrationId: integ.id, date, punches: [], displayOnly: [], firstIn: null,
        lastOut: null, inserted: 0, duplicates: 0 };
    try {
        const client = await deps.client(integ);
        const r = await client.getEmployeePunchLogs(code, date);
        if (!r.ok)
            return { ...row, error: `${r.kind}: ${r.message}` };
        Object.assign(row, { punches: r.value.punches, displayOnly: r.value.displayOnly, firstIn: r.value.firstIn, lastOut: r.value.lastOut });
        const recs = employeePunchesToIngest(code, r.value, date);
        if (recs.length) {
            const s = await deps.ingest(deps.intakeStore, ingestContext(deps, integ, "API_EMPLOYEE_DAY", now), recs);
            row.inserted = s.inserted;
            row.duplicates = s.duplicates;
            acc.inserted += s.inserted;
        }
    }
    catch (e) {
        row.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    }
    return row;
}
