/* eslint-disable */
import { toEngineLocal } from "./shifts.js";
/** Stable punch id: RawPunch.id, else its dedupeKey (rows produced by the package before insert). */
export const rawPunchId = (r) => r.id ?? r.dedupeKey;
/** Owner of a biometric code on a date (Part C 9.1: code reused after a resignation). */
export function identityOwner(identities, ebioCode, date) {
    for (const i of identities)
        if (i.ebioCode === ebioCode && i.validFrom <= date && (i.validTo == null || date <= i.validTo))
            return i.employeeId;
    return null;
}
/**
 * Build the employee's punch list for computeAttendanceDay, sorted by time. Illegal rows are dropped; ignored,
 * access-control and awaiting-approval punches stay in the list with their flag (shown greyed, never counted).
 */
export function assemblePunches(inp) {
    const E = inp.employeeId;
    const ids = inp.identities.filter(i => i.employeeId === E);
    const codes = new Set(ids.map(i => i.ebioCode));
    const devById = new Map(), devBySerial = new Map();
    for (const d of inp.devices ?? []) {
        if (d.id)
            devById.set(d.id, d.isAttendanceDevice);
        if (d.serialNumber)
            devBySerial.set(d.serialNumber.toUpperCase(), d.isAttendanceDevice);
    }
    const mobile = inp.mobile instanceof Map ? inp.mobile : new Map(Object.entries(inp.mobile ?? {}));
    const overrides = new Map((inp.overrides ?? []).map(o => [o.rawPunchId, o]));
    const out = [];
    for (const r of inp.rawPunches) {
        if (r.isIllegal)
            continue; // Part C 3.1: never passed to the engine
        const id = rawPunchId(r);
        const date = r.punchLocal.slice(0, 10);
        let awaitingApproval = false, ignored = false;
        if (r.source === "MOBILE") {
            if (r.employeeId !== E)
                continue;
            const st = mobile.get(id);
            const outside = st ? !st.insideGeofence : r.flags.includes("OUTSIDE_GEOFENCE");
            if (outside || r.flags.includes("MOCK_LOCATION") || st?.approvalStatus != null) {
                const a = st?.approvalStatus ?? null;
                if (a === "REJECTED" || a === "WITHDRAWN" || a === "CANCELLED")
                    ignored = true;
                else if (a !== "APPROVED" && a !== "AUTO_APPROVED")
                    awaitingApproval = true;
            }
        }
        else {
            if (!r.ebioCode || !codes.has(r.ebioCode) || identityOwner(ids, r.ebioCode, date) !== E)
                continue;
        }
        let isAttendanceDevice = true;
        if (r.source !== "MOBILE") {
            const byDev = (r.deviceId ? devById.get(r.deviceId) : undefined)
                ?? (r.deviceSerial ? devBySerial.get(r.deviceSerial.toUpperCase()) : undefined);
            isAttendanceDevice = byDev ?? !r.flags.includes("NON_ATTENDANCE_DEVICE");
        }
        const ov = overrides.get(id);
        const p = {
            id, local: toEngineLocal(r.punchLocal), source: r.source === "MOBILE" ? "MOBILE" : "DEVICE",
            direction: ov?.directionOverride ?? r.direction, origin: r.source, flags: r.flags,
        };
        if (ov && (ov.ignore || ov.directionOverride)) {
            p.overridden = true;
            p.regularisationRequestId = ov.regularisationRequestId;
        }
        if (ignored || ov?.ignore)
            p.ignored = true;
        if (!isAttendanceDevice)
            p.isAttendanceDevice = false;
        if (awaitingApproval)
            p.awaitingApproval = true;
        out.push(p);
    }
    for (const m of inp.manualPunches ?? []) {
        if (m.employeeId !== E)
            continue;
        out.push({
            id: m.id ?? `manual:${m.regularisationRequestId}:${m.direction}:${m.punchLocal}`,
            local: toEngineLocal(m.punchLocal), source: "MANUAL", direction: m.direction, origin: "MANUAL",
            regularisationRequestId: m.regularisationRequestId,
        });
    }
    return out.sort((a, b) => (a.local < b.local ? -1 : a.local > b.local ? 1 : a.source === "MANUAL" ? -1 : b.source === "MANUAL" ? 1 : 0));
}
/** Punches that would count (what the day engine keeps before windowing and duplicate collapse). */
export const isCountable = (p) => !p.ignored && p.isAttendanceDevice !== false && !p.awaitingApproval;
