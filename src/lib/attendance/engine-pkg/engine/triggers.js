/* eslint-disable */
import { isDateLocked } from "./calendar.js";
import { instanceBounds, localMin } from "./shifts.js";
import { addDays, dateRange } from "../time.js";
const REASON = {
    PUNCH: "punch", MAPPING: "mapping", REGULARISATION: "regularisation", LEAVE: "leave", ROSTER: "roster",
    CALENDAR: "calendar", POLICY: "rules", EMPLOYMENT: "employment", NIGHTLY: "nightly",
};
/** Dates to recompute for one event, before the lock filter. */
export function datesForEvent(ev, ctx = {}) {
    switch (ev.kind) {
        case "PUNCH": {
            const D = ev.punchLocal.slice(0, 10), m = localMin(ev.punchLocal);
            return [addDays(D, -1), D, addDays(D, 1)].filter(d => {
                const rule = ctx.shiftFor?.(ev.employeeId, d);
                if (!rule)
                    return d !== addDays(D, 1); // no shift info: the punch's date and the day before (Part B 1.4)
                const b = instanceBounds(rule, d); // raw window: a superset of the split one, so nothing is missed
                return m >= b.rawWinStart && m < b.rawWinEnd;
            });
        }
        case "MAPPING": {
            const out = new Set();
            for (const d of ev.punchDates)
                if (d >= ev.validFrom && (ev.validTo == null || d <= ev.validTo)) {
                    out.add(addDays(d, -1));
                    out.add(d);
                }
            return [...out].sort();
        }
        case "REGULARISATION": return dateRange(addDays(ev.fromDate, -1), ev.toDate);
        case "LEAVE": return dateRange(ev.fromDate, ev.toDate);
        case "ROSTER": {
            const out = new Set();
            for (const d of ev.dates)
                for (const k of [-1, 0, 1])
                    out.add(addDays(d, k));
            return [...out].sort();
        }
        case "CALENDAR": return [...new Set(ev.dates)].sort();
        case "POLICY": return ev.effectiveFrom <= ev.through ? dateRange(ev.effectiveFrom, ev.through) : [];
        case "EMPLOYMENT": {
            const { oldDate: a, newDate: b } = ev;
            if (a && b)
                return a <= b ? dateRange(a, b) : dateRange(b, a);
            const one = a ?? b; // last working day set or cleared: that date .. through
            return one && one <= ev.through ? dateRange(one, ev.through) : [];
        }
        case "NIGHTLY": {
            const n = ev.days ?? 7;
            return n > 0 ? dateRange(addDays(ev.today, -n), addDays(ev.today, -1)) : [];
        }
    }
}
/** Recompute jobs for events, de-duplicated per (employee, date); locked dates go to skippedLocked. */
export function recomputeFor(events, ctx) {
    const res = { enqueue: [], skippedLocked: [] };
    const seen = new Set();
    for (const ev of Array.isArray(events) ? events : [events]) {
        for (const d of datesForEvent(ev, ctx)) {
            const key = `${ev.employeeId}|${d}`;
            if (seen.has(key))
                continue;
            seen.add(key);
            const job = { tenantId: ctx.tenantId, employeeId: ev.employeeId, attendanceDate: d, reason: REASON[ev.kind] };
            if (ctx.lockedDays?.has(key) || isDateLocked(d, ctx.locks))
                res.skippedLocked.push(job);
            else
                res.enqueue.push(job);
        }
    }
    return res;
}
