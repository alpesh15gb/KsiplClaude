/* eslint-disable */
import { isDateLocked } from "./calendar.js";
import { localMin, toCanonicalLocal } from "./shifts.js";
import { addDays, dateRange } from "../time.js";
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
/**
 * Part C 6.2: within the window (7 days), never into a locked period, not in the future (OD / WFH may be in
 * advance), out after in, times inside the punch window, one pending request per date and kind, monthly limit 3
 * (beyond it the request also routes to HR). Assumption: HR corrections skip the window and the monthly count.
 */
export function validateRegularisation(req, ctx) {
    const errors = [], warnings = [];
    const err = (code, message) => errors.push({ code, message });
    const windowDays = ctx.windowDays ?? 7, limit = ctx.monthlyLimit ?? 3;
    const hr = req.source === "HR_CORRECTION";
    const advanceOk = req.kind === "ON_DUTY" || req.kind === "WFH";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(req.toDate) || req.toDate < req.fromDate)
        err("BAD_RANGE", "The date range is not valid");
    const dates = errors.length ? [] : dateRange(req.fromDate, req.toDate);
    if ((req.kind === "FIX_PUNCH" || req.kind === "MARK_STATUS" || req.kind === "EXEMPT") && req.fromDate !== req.toDate)
        err("SINGLE_DAY_ONLY", "This request covers one day");
    if (!hr && dates.length && req.fromDate < addDays(ctx.today, -windowDays))
        err("OUTSIDE_WINDOW", `Requests can be raised up to ${windowDays} days after the day`);
    const lockedSet = new Set(ctx.lockedDates ?? []);
    if (dates.some(d => lockedSet.has(d) || isDateLocked(d, ctx.locks)))
        err("LOCKED_PERIOD", "The period is locked for payroll; ask HR for a prior-period adjustment");
    if (!advanceOk && dates.length && req.toDate > ctx.today)
        err("FUTURE_DATE", "This request cannot be raised for a future date");
    const tin = req.requestedIn ? toCanonicalLocal(req.requestedIn) : null;
    const tout = req.requestedOut ? toCanonicalLocal(req.requestedOut) : null;
    if (tin && tout && localMin(tout) <= localMin(tin))
        err("OUT_BEFORE_IN", "Out time must be after in time");
    if (ctx.now && !advanceOk) {
        const nowM = localMin(ctx.now);
        if ((tin && localMin(tin) > nowM) || (tout && localMin(tout) > nowM))
            err("FUTURE_TIME", "Times cannot be in the future");
    }
    const win = ctx.punchWindows?.[req.fromDate];
    if (win && (tin || tout)) {
        const a = localMin(win.winStart), b = localMin(win.winEnd);
        for (const t of [tin, tout])
            if (t && (localMin(t) < a || localMin(t) >= b))
                err("OUTSIDE_PUNCH_WINDOW", `${t.slice(11, 16)} is outside the shift's punch window`);
    }
    if (req.kind === "FIX_PUNCH" && !tin && !tout && !(req.ignoreRawPunchIds?.length))
        err("NOTHING_TO_FIX", "Give an in time, an out time, or punches to ignore");
    if (req.kind === "MARK_STATUS" && !req.requestedStatus)
        err("STATUS_REQUIRED", "Choose the status to mark");
    if (req.kind === "MARK_STATUS" && req.source === "EMPLOYEE")
        err("MARK_NOT_FOR_EMPLOYEE", "Only a manager or HR can mark a status");
    const others = (ctx.existing ?? []).filter(o => o.id !== req.id && o.employeeId === req.employeeId);
    if (others.some(o => o.status === "PENDING" && o.kind === req.kind && o.fromDate <= req.toDate && req.fromDate <= o.toDate))
        err("DUPLICATE_PENDING", "A pending request of this kind already exists for this date");
    let ordinalThisMonth = 0, routeToHr = false;
    if (!hr) {
        const month = req.fromDate.slice(0, 7);
        const count = others.filter(o => o.source === req.source && o.fromDate.slice(0, 7) === month &&
            (o.status === "PENDING" || o.status === "APPROVED")).length;
        ordinalThisMonth = count + 1;
        routeToHr = ordinalThisMonth > limit;
        if (routeToHr)
            warnings.push({ code: "MONTHLY_LIMIT", message: `${ordinal(ordinalThisMonth)} regularisation this month (limit ${limit}); also sent to HR` });
        else if (ordinalThisMonth > 1)
            warnings.push({ code: "NTH_THIS_MONTH", message: `${ordinal(ordinalThisMonth)} regularisation this month` });
    }
    return { ok: errors.length === 0, errors, warnings, routeToHr, ordinalThisMonth };
}
/**
 * Rows an APPROVED request creates (Part C 6.1). FIX_PUNCH: a ManualPunch for each requested side that the day's
 * raw punches (minus the ones this request ignores) do not already cover, and a PunchOverride per ignored id.
 * ON_DUTY / WFH with times (one day): ManualPunch rows so OT can apply. EXEMPT / MARK_STATUS: none (see coverFromApprovedRequests).
 * A raw punch covers a side by its explicit IN / OUT direction, else by which requested time it is nearer;
 * with one side requested, a direction-less punch before the in time covers IN, one after the out time covers OUT.
 */
export function applyApprovedRegularisation(req, rawPunches, opts = {}) {
    const res = { manualPunches: [], overrides: [], unknownRawPunchIds: [], coveredSides: [] };
    if (req.status !== "APPROVED")
        return res;
    const ignoreIds = new Set(req.ignoreRawPunchIds ?? []);
    const known = new Set(rawPunches.map(p => p.id));
    for (const id of ignoreIds) {
        if (!known.has(id)) {
            res.unknownRawPunchIds.push(id);
            continue;
        }
        res.overrides.push({ tenantId: req.tenantId, rawPunchId: id, ignore: true, directionOverride: null, regularisationRequestId: req.id });
    }
    const tin = req.requestedIn ? toCanonicalLocal(req.requestedIn) : null;
    const tout = req.requestedOut ? toCanonicalLocal(req.requestedOut) : null;
    const mk = (t, direction) => ({
        id: `manual:${req.id}:${direction}`, tenantId: req.tenantId, employeeId: req.employeeId, punchLocal: t, direction, regularisationRequestId: req.id,
    });
    if (req.kind === "FIX_PUNCH") {
        const trust = opts.trustDeviceDirection ?? true;
        const remaining = rawPunches.filter(p => !ignoreIds.has(p.id) && !p.ignored && p.isAttendanceDevice !== false && !p.awaitingApproval);
        const covers = (side) => remaining.some(p => {
            const dir = (p.direction ?? "").toUpperCase();
            if ((p.source !== "DEVICE" || trust) && (dir === "IN" || dir === "OUT"))
                return dir === side;
            const m = localMin(p.local);
            if (tin && tout) {
                const dIn = Math.abs(m - localMin(tin)), dOut = Math.abs(m - localMin(tout));
                return side === "IN" ? dIn <= dOut : dOut < dIn;
            }
            if (side === "IN" && tin)
                return m <= localMin(tin);
            if (side === "OUT" && tout)
                return m >= localMin(tout);
            return false;
        });
        for (const [t, side] of [[tin, "IN"], [tout, "OUT"]]) {
            if (!t)
                continue;
            if (covers(side))
                res.coveredSides.push(side);
            else
                res.manualPunches.push(mk(t, side));
        }
    }
    else if ((req.kind === "ON_DUTY" || req.kind === "WFH") && req.fromDate === req.toDate) {
        if (tin)
            res.manualPunches.push(mk(tin, "IN"));
        if (tout)
            res.manualPunches.push(mk(tout, "OUT"));
    }
    return res;
}
/** Per-date OD / WFH cover and status marks from APPROVED requests, ready for EmployeeInput (Part C 4.1-4.2).
 *  EXEMPT marks PRESENT (Assumption, Part C 4.2). */
export function coverFromApprovedRequests(requests) {
    const duties = [], marks = [];
    for (const r of requests) {
        if (r.status !== "APPROVED")
            continue;
        if (r.kind === "ON_DUTY" || r.kind === "WFH")
            for (const d of dateRange(r.fromDate, r.toDate))
                duties.push({ date: d, kind: r.kind === "ON_DUTY" ? "OD" : "WFH", portion: r.halfDay, regularisationRequestId: r.id });
        else if (r.kind === "EXEMPT" || (r.kind === "MARK_STATUS" && r.requestedStatus))
            marks.push({ date: r.fromDate, status: r.kind === "EXEMPT" ? "PRESENT" : r.requestedStatus, regularisationRequestId: r.id,
                markedByUserId: r.source !== "EMPLOYEE" ? r.raisedByUserId : undefined });
    }
    return { duties, marks };
}
