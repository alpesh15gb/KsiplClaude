/* eslint-disable */
// Pure attendance engine for ONE employee, ONE shift instance (attendance-integration.md Part C, section 8).
// No I/O, no timezone math: every timestamp is device wall-clock "YYYY-MM-DD HH:mm:ss" (intake canonical form,
// RawPunch.punchLocal) or "YYYY-MM-DDTHH:mm:ss"; both are accepted. IST has no DST.
// Seconds are kept for the duplicate check and truncated to whole minutes for everything else (Part C conventions).
const CODE = {
    PRESENT: "P", HALF_DAY: "HD", ABSENT: "A", MISSED_PUNCH: "MP", WEEKLY_OFF: "WO", HOLIDAY: "H",
    WEEKLY_OFF_WORKED: "WOP", HOLIDAY_WORKED: "HP", ON_LEAVE: "L", ON_DUTY: "OD", WORK_FROM_HOME: "WFH",
    NOT_JOINED: "NJ", SEPARATED: "SEP",
};
/** Status enum -> muster code (Part C 4.3). ON_LEAVE shows the leave type code on the day itself. */
export const STATUS_CODE = CODE;
export const DEFAULT_POLICY = {
    hoursMode: "GROSS", ignoreDeviceDirection: false, duplicateGapMin: 2,
    otEnabled: true, otBasis: "AFTER_SHIFT", otRoundingMin: 15,
    offDayWorkEarns: "COMP_OFF", unresolvedMpAtLock: "A", version: 1,
};
// Fast wall-clock parser: "YYYY-MM-DD[T| ]HH:mm[:ss]" -> seconds since epoch (UTC components = wall clock).
// Returns NaN for anything else so a bad punch is dropped (remark BAD_TIMESTAMP), never silently mis-dated.
const WALL = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/;
const toSec = (s) => {
    const m = WALL.exec(s.trim());
    if (!m)
        return NaN;
    return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0) / 1000);
};
const toMin = (s) => Math.floor(toSec(s) / 60);
const fromMin = (m) => new Date(m * 60000).toISOString().slice(0, 19);
const at = (date, hhmm, addDays = 0) => toMin(`${date}T${hhmm}:00`) + addDays * 1440;
const floorTo = (m, block) => (block > 0 ? Math.floor(m / block) * block : m);
const overlap = (spans, a, b) => spans.reduce((t, [x, y]) => t + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
export function computeAttendanceDay(inp) {
    const s = inp.shift, pol = inp.policy, remarks = [];
    const shiftStart = at(inp.attendanceDate, s.start);
    const shiftEnd = at(inp.attendanceDate, s.end, s.crossesMidnight ? 1 : 0);
    const mid = shiftStart + Math.floor((shiftEnd - shiftStart) / 2);
    const atShift = (hhmm) => { const m = at(inp.attendanceDate, hhmm); return m < shiftStart ? m + 1440 : m; };
    // 1. Punch window (Part C 2.1): [start - 4h, end + 6h). Where it overlaps a neighbour instance's window it is
    //    split at the midpoint of the gap between the two shifts (clamped into the overlap, so the two instances
    //    always agree and no punch is lost); windows that do not overlap are left whole.
    let winStart = shiftStart - s.windowBeforeMin, winEnd = shiftEnd + s.windowAfterMin;
    if (inp.prevShiftEnd) {
        const prevEnd = toMin(inp.prevShiftEnd), prevRawEnd = prevEnd + (inp.prevWindowAfterMin ?? s.windowAfterMin);
        if (prevRawEnd > winStart)
            winStart = Math.min(Math.max(winStart, Math.floor((prevEnd + shiftStart) / 2)), prevRawEnd);
    }
    if (inp.nextShiftStart) {
        const nextStart = toMin(inp.nextShiftStart), nextRawStart = nextStart - (inp.nextWindowBeforeMin ?? s.windowBeforeMin);
        if (nextRawStart < winEnd)
            winEnd = Math.max(Math.min(winEnd, Math.floor((shiftEnd + nextStart) / 2)), nextRawStart);
    }
    const cand = [];
    for (const p of inp.punches) {
        if (p.ignored || p.isAttendanceDevice === false || p.awaitingApproval)
            continue;
        const sec = toSec(p.local);
        if (Number.isNaN(sec)) {
            remarks.push(`BAD_TIMESTAMP:${p.id}`);
            continue;
        }
        const m = Math.floor(sec / 60);
        if (m < winStart || m >= winEnd)
            continue; // half-open window (9.1)
        cand.push({ ...p, sec, m, dir: (p.direction ?? "").toUpperCase() });
    }
    cand.sort((a, b) => a.sec - b.sec || (a.source === "MANUAL" ? -1 : b.source === "MANUAL" ? 1 : 0));
    // Duplicate gap across sources (Part B 1.4, Part C 3.1): a repeat within duplicateGapMin of the previous KEPT
    // punch is dropped; within one source the first is kept, but when a device punch and a phone punch collide the
    // device punch is kept even if the phone came first.
    const eff = [];
    const gap = pol.duplicateGapMin * 60;
    for (const p of cand) {
        const last = eff[eff.length - 1];
        if (last && p.sec - last.sec <= gap) {
            if (last.source === "MOBILE" && p.source === "DEVICE") {
                eff[eff.length - 1] = p;
                remarks.push(`DUPLICATE:${last.id}`, `DUPLICATE_OF_DEVICE:${last.id}`);
            }
            else {
                remarks.push(`DUPLICATE:${p.id}`);
                if (p.source === "MOBILE" && last.source === "DEVICE")
                    remarks.push(`DUPLICATE_OF_DEVICE:${p.id}`);
            }
            continue;
        }
        eff.push(p);
    }
    // 3. Direction and pairs (Part C 3.2). Device IN/OUT is used unless ignoreDeviceDirection; unknown or ignored
    //    direction toggles, which pairs by order (1st IN, 2nd OUT, ...). Manual and mobile keep theirs.
    const pairs = [];
    let open = null;
    for (const p of eff) {
        const trusted = p.source !== "DEVICE" || !pol.ignoreDeviceDirection;
        const dir = trusted && (p.dir === "IN" || p.dir === "OUT") ? p.dir : open === null ? "IN" : "OUT";
        if (dir === "IN") {
            if (open !== null) {
                remarks.push(`CONSECUTIVE_IN:${p.id}`);
                continue;
            } // keep the first IN
            open = p.m;
        }
        else if (open === null)
            remarks.push(`ORPHAN_OUT:${p.id}`);
        else {
            pairs.push([open, p.m]);
            open = null;
        }
    }
    if (open !== null)
        remarks.push("ORPHAN_IN");
    // 4. Hours (Part C 3.3, 3.4): both figures every time; policy.hoursMode picks the one that decides status.
    const first = eff.length ? eff[0].m : null;
    const last = eff.length >= 2 ? eff[eff.length - 1].m : null;
    const gross = first !== null && last !== null ? last - first : 0;
    const effective = pairs.reduce((t, [a, b]) => t + b - a, 0);
    const missed = eff.length === 1 ||
        (eff.length > 1 && (pairs.length === 0 || (pol.hoursMode === "EFFECTIVE" && open !== null)));
    const hours = pol.hoursMode === "GROSS" ? gross : effective;
    const spans = pol.hoursMode === "GROSS" ? (last !== null ? [[first, last]] : []) : pairs;
    // Day values (Part C 4.3, 4.4): each half is worth 0.5.
    const halfPay = (st) => st === "ABSENT" || st === "NOT_JOINED" || st === "SEPARATED" ? 0
        : st === "ON_LEAVE" ? (inp.leave?.paid ? 0.5 : 0)
            : st === "MISSED_PUNCH" ? (pol.unresolvedMpAtLock === "P" ? 0.5 : 0)
                : 0.5;
    const out = (status, h1 = status, h2 = status) => {
        let pay = halfPay(h1) + halfPay(h2);
        if (h1 === "MISSED_PUNCH" && h2 === "MISSED_PUNCH" && pol.unresolvedMpAtLock === "HD")
            pay = 0.5;
        const excluded = status === "NOT_JOINED" || status === "SEPARATED";
        return {
            status, firstHalfStatus: h1, secondHalfStatus: h2,
            statusCode: h1 !== h2 ? "HD" : status === "ON_LEAVE" ? (inp.leave?.typeCode ?? "L") : CODE[status],
            payableValue: pay, lopValue: excluded ? 0 : 1 - pay,
            firstIn: first === null ? null : fromMin(first), lastOut: last === null ? null : fromMin(last),
            firstInSource: eff.length ? eff[0].source : null,
            lastOutSource: last === null ? null : eff[eff.length - 1].source,
            punchCount: eff.length, usedPunchIds: eff.map(p => p.id),
            workedMinutesGross: gross, workedMinutesEffective: effective,
            breakMinutes: pairs.length ? Math.max(0, gross - effective) : 0,
            lateInMinutes: 0, earlyOutMinutes: 0, isLate: false, isEarlyOut: false, isVeryLate: false,
            isMissedPunch: false, isInProgress: false, otMinutes: 0, otKind: null, compOffDays: 0,
            windowStart: fromMin(winStart), windowEnd: fromMin(winEnd),
            policyVersion: pol.version, remarks,
        };
    };
    // In progress (Part C 4.2): the window is still open; the provisional status is stored, flagged.
    const inProgress = inp.now !== undefined && toMin(inp.now) < winEnd;
    const finish = (r) => { r.isInProgress = inProgress; return r; };
    // Working-day OT (Part C 5.1): complete punches, eligible, enabled; rounded down to otRoundingMin blocks.
    const workingDayOt = () => {
        if (!pol.otEnabled || !inp.otEligible || missed || last === null)
            return 0;
        const raw = pol.otBasis === "DAILY_WEEKLY_HOURS" ? hours - 480 // weekly 48 h part: period.weeklyOtPass
            : s.type === "FLEXIBLE" ? hours - ((s.requiredMinutes ?? s.fullDayMinMinutes) + s.otAfterMin)
                : last - (shiftEnd + s.otAfterMin);
        return floorTo(Math.max(0, raw), pol.otRoundingMin);
    };
    // 5. Precedence (Part C 4.1), first match wins.
    if (inp.attendanceDate < inp.dateOfJoining)
        return out("NOT_JOINED");
    if (inp.lastWorkingDay && inp.attendanceDate > inp.lastWorkingDay)
        return out("SEPARATED");
    if (inp.dayType !== "WORKING") { // 2. Holiday (H / HP), 3. Weekly off (WO / WOP)
        const isH = inp.dayType === "HOLIDAY";
        if (missed || last === null || hours < s.halfDayMinMinutes) {
            if (eff.length)
                remarks.push("PUNCHES_ON_OFF_DAY");
            return finish(out(isH ? "HOLIDAY" : "WEEKLY_OFF"));
        }
        const r = out(isH ? "HOLIDAY_WORKED" : "WEEKLY_OFF_WORKED"); // Part C 5.2
        if (pol.offDayWorkEarns === "COMP_OFF")
            r.compOffDays = hours >= s.fullDayMinMinutes ? 1 : 0.5;
        if (pol.offDayWorkEarns === "OT" && pol.otEnabled && inp.otEligible) {
            r.otMinutes = floorTo(hours, pol.otRoundingMin);
            r.otKind = r.otMinutes ? "OFF_DAY" : null;
        }
        return finish(r);
    }
    if (inp.leave?.portion === "FULL") { // 4. Approved full-day leave
        if (eff.length)
            remarks.push("PUNCHED_WHILE_ON_LEAVE");
        return out("ON_LEAVE");
    }
    if (inp.duty?.portion === "FULL") { // 5. OD / WFH; punches still give hours and OT
        const r = out(inp.duty.kind === "OD" ? "ON_DUTY" : "WORK_FROM_HOME");
        r.otMinutes = workingDayOt();
        r.otKind = r.otMinutes ? "WORKING_DAY" : null;
        return finish(r);
    }
    // 6. Punch-based status (Part C 4.2).
    if (inp.markedStatus) { // approved MARK_STATUS / EXEMPT
        if (eff.length === 0 || missed) {
            remarks.push("MARKED");
            return inp.markedStatus === "HALF_DAY" ? out("HALF_DAY", "PRESENT", "ABSENT") : out(inp.markedStatus);
        }
        remarks.push("MARK_IGNORED_PUNCHES_EXIST"); // device punches are never overwritten
    }
    const cover = (h) => inp.leave?.portion === h ? "ON_LEAVE"
        : inp.duty?.portion === h ? (inp.duty.kind === "OD" ? "ON_DUTY" : "WORK_FROM_HOME") : null;
    const c1 = cover("FIRST"), c2 = cover("SECOND");
    if (c1 && c2)
        return out("HALF_DAY", c1, c2);
    const flex = s.type === "FLEXIBLE";
    let expStart = flex ? (s.coreStart ? atShift(s.coreStart) : null) : shiftStart;
    let expEnd = flex ? (s.coreEnd ? atShift(s.coreEnd) : null) : shiftEnd;
    if (c1 && expStart !== null)
        expStart = mid; // working second half only (4.4)
    if (c2 && expEnd !== null)
        expEnd = mid; // working first half only
    const punchHalf = (a, b) => eff.length === 0 ? "ABSENT" : missed ? "MISSED_PUNCH"
        : overlap(spans, a, b) >= s.halfDayMinMinutes ? "PRESENT" : "ABSENT";
    let r;
    if (c1 || c2) {
        r = c1 ? out("HALF_DAY", c1, punchHalf(mid, shiftEnd)) : out("HALF_DAY", punchHalf(shiftStart, mid), c2);
    }
    else if (eff.length === 0)
        r = out("ABSENT");
    else if (missed)
        r = out("MISSED_PUNCH");
    else {
        const veryLate = expStart !== null && first - expStart > s.veryLateAfterMin;
        if (hours >= s.fullDayMinMinutes && !veryLate)
            r = out("PRESENT");
        else if (hours >= s.halfDayMinMinutes) {
            const firstHalfMore = overlap(spans, shiftStart, mid) >= overlap(spans, mid, shiftEnd);
            r = veryLate || !firstHalfMore ? out("HALF_DAY", "ABSENT", "PRESENT") : out("HALF_DAY", "PRESENT", "ABSENT");
        }
        else
            r = out("ABSENT");
        r.isVeryLate = veryLate;
    }
    r.isMissedPunch = r.firstHalfStatus === "MISSED_PUNCH" || r.secondHalfStatus === "MISSED_PUNCH";
    const worked = r.firstHalfStatus === "PRESENT" || r.secondHalfStatus === "PRESENT";
    if (worked && !missed && last !== null) { // late / early only on days with presence (4.5)
        if (expStart !== null && first - expStart > s.graceInMin) {
            r.isLate = true;
            r.lateInMinutes = first - expStart;
        }
        if (expEnd !== null && expEnd - last > s.graceOutMin) {
            r.isEarlyOut = true;
            r.earlyOutMinutes = expEnd - last;
        }
        if (r.status === "PRESENT") {
            r.otMinutes = workingDayOt();
            r.otKind = r.otMinutes ? "WORKING_DAY" : null;
        }
    }
    return finish(r); // shows "In progress", not final, while the window is open
}
// Late-mark penalty (Part C 4.5) lives with the other period passes; re-exported here for existing importers.
export { lateMarkDeduction } from "./period.js";
