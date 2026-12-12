/* eslint-disable */
// "Unmapped punches" and "Map to employee" as pure functions over plain rows (Part B 1.5, sketch 2b
// unmappedDates / mapToEmployee / enqueueForDates). The adapter loads rows, calls these, then writes the identity
// and the recompute jobs in one transaction. RawPunch is never touched.
import { addDays, datePart } from "../time.js";
/** True when the identity is valid on a "yyyy-MM-dd" date (validTo inclusive, null = open). */
export const identityCovers = (i, date) => i.validFrom <= date && (i.validTo === null || i.validTo >= date);
/** Sorted distinct punch dates of a code with no identity of that code valid on the date (illegal punches ignored). */
export function unmappedDates(rawPunches, identities, code) {
    const ids = identities.filter((i) => i.ebioCode === code);
    const out = new Set();
    for (const p of rawPunches) {
        if (p.ebioCode !== code || p.isIllegal)
            continue;
        const d = datePart(p.punchLocal);
        if (!ids.some((i) => identityCovers(i, d) && (!i.tenantId || !p.tenantId || i.tenantId === p.tenantId)))
            out.add(d);
    }
    return [...out].sort();
}
/** The "Unmapped punches" screen: biometric punches grouped by code (a query, not a flag; empties once mapped). */
export function unmappedByCode(rawPunches, identities) {
    const codes = [...new Set(rawPunches.flatMap((p) => (p.ebioCode && !p.isIllegal ? [p.ebioCode] : [])))].sort();
    const groups = [];
    for (const code of codes) {
        const dates = unmappedDates(rawPunches, identities, code);
        if (!dates.length)
            continue;
        const set = new Set(dates);
        const punchCount = rawPunches.filter((p) => p.ebioCode === code && !p.isIllegal && set.has(datePart(p.punchLocal))).length;
        groups.push({ ebioCode: code, dates, punchCount, firstDate: dates[0], lastDate: dates[dates.length - 1] });
    }
    return groups;
}
/**
 * Plans the EmployeeBiometricIdentity for "Map to employee": validFrom = earliest unmapped date (or an earlier
 * `startOn`, e.g. the joining date); validTo = the day before the next identity of that code or that employee, so
 * neither exclusion constraint is violated. An identity already covering validFrom (same code, or the same employee
 * with another code) blocks the mapping, as Postgres 23P01 would; the message names the blocking code.
 */
export function planIdentity(args) {
    const { ebioCode, employeeId, identities } = args;
    const dates = [...new Set(args.unmappedDates)].sort();
    if (!dates.length)
        return { ok: false, reason: "NOTHING_TO_MAP" };
    const from = args.startOn && args.startOn < dates[0] ? args.startOn : dates[0];
    const relevant = identities.filter((i) => i.ebioCode === ebioCode || i.employeeId === employeeId);
    const covering = relevant.find((i) => identityCovers(i, from));
    if (covering) {
        return covering.ebioCode === ebioCode
            ? { ok: false, reason: "CODE_TAKEN", blocking: covering,
                message: `Code ${ebioCode} is already mapped on ${from} (from ${covering.validFrom}).` }
            : { ok: false, reason: "EMPLOYEE_HAS_OTHER_CODE", blocking: covering,
                message: `This employee already uses code ${covering.ebioCode} on ${from}; end that mapping first.` };
    }
    const next = relevant.filter((i) => i.validFrom > from).sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1))[0];
    const validTo = next ? addDays(next.validFrom, -1) : null;
    const mapped = dates.filter((d) => d >= from && (validTo === null || d <= validTo));
    const leftUnmapped = dates.filter((d) => !mapped.includes(d));
    return { ok: true, identity: { ebioCode, employeeId, validFrom: from, validTo }, mapped, leftUnmapped,
        recomputeDates: recomputeDatesFor(mapped) };
}
/** Each date and the day before (a morning punch may close the previous night shift), distinct and sorted. */
export function recomputeDatesFor(dates) {
    return [...new Set(dates.flatMap((d) => [d, addDays(d, -1)]))].sort();
}
/**
 * Recompute jobs for one employee and some punch dates (plus the day before each). Locked dates are skipped and
 * returned so the caller logs them as LOCKED_PERIOD exceptions (enqueueForDates in 2b).
 */
export function planRecompute(tenantId, employeeId, dates, lockedDates, reason) {
    const locked = new Set(lockedDates);
    const all = recomputeDatesFor(dates);
    return {
        jobs: all.filter((d) => !locked.has(d)).map((attendanceDate) => ({ tenantId, employeeId, attendanceDate, reason })),
        skippedLocked: all.filter((d) => locked.has(d)),
    };
}
