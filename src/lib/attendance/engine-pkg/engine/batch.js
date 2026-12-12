/* eslint-disable */
// Range and batch computation for the recompute worker and the nightly re-process
// (attendance-integration.md Part C 1.2, 1.5, 2.1, 4.1, 7.1-7.4; Part B 1.7 capacity).
// Pure: every input is plain data already loaded by the caller; nothing here does I/O.
import { computeAttendanceDay, DEFAULT_POLICY, } from "./compute-day.js";
import { DEFAULT_GENERAL_SHIFT, instanceBounds, localMin, minToEngine, planOn, planShiftFor, resolveShift, splitWindow, toCanonicalLocal, toEngineLocal, toShiftRule, } from "./shifts.js";
import { buildHolidayIndex, holidayFor, isDateLocked, resolveDayType, } from "./calendar.js";
import { isCountable } from "./assemble.js";
import { addDays, dateRange } from "../time.js";
export const DEFAULT_POLICY_RECORD = { ...DEFAULT_POLICY, id: "__default__", regularisationWindowDays: 7, regularisationMonthlyLimit: 3 };
const policyIdx = new WeakMap();
function indexPolicies(assignments, policies) {
    let inner = policyIdx.get(assignments);
    const hit = inner?.get(policies);
    if (hit)
        return hit;
    const byScope = new Map(), byId = new Map();
    for (const a of assignments) {
        const k = a.scope === "COMPANY" ? "COMPANY|" : `${a.scope}|${a.scopeId ?? ""}`;
        (byScope.get(k) ?? byScope.set(k, []).get(k)).push(a);
    }
    for (const p of policies)
        (byId.get(p.id) ?? byId.set(p.id, []).get(p.id)).push(p);
    const idx = { byScope, byId };
    if (!inner)
        policyIdx.set(assignments, inner = new WeakMap());
    inner.set(policies, idx);
    return idx;
}
/** For (E, D) the most specific assignment effective on D wins: EMPLOYEE > DEPARTMENT > BRANCH > COMPANY.
 *  Same scope: the later validFrom. No assignment: DEFAULT_POLICY_RECORD. */
export function resolvePolicy(date, who, assignments, policies) {
    const idx = indexPolicies(assignments, policies);
    const keys = [["EMPLOYEE", `EMPLOYEE|${who.employeeId}`], ["DEPARTMENT", `DEPARTMENT|${who.departmentId ?? ""}`],
        ["BRANCH", `BRANCH|${who.branchId ?? ""}`], ["COMPANY", "COMPANY|"]];
    for (const [scope, k] of keys) {
        if ((scope === "DEPARTMENT" && !who.departmentId) || (scope === "BRANCH" && !who.branchId))
            continue;
        let best = null;
        for (const a of idx.byScope.get(k) ?? [])
            if (a.validFrom <= date && (a.validTo == null || date <= a.validTo) && (!best || a.validFrom > best.validFrom))
                best = a;
        if (!best)
            continue;
        let pol = null;
        for (const p of idx.byId.get(best.policyId) ?? [])
            if ((p.validFrom ?? "") <= date && (!pol || (p.validFrom ?? "") > (pol.validFrom ?? "")))
                pol = p;
        if (pol)
            return pol;
    }
    return DEFAULT_POLICY_RECORD;
}
// ---------- diff ----------
export const DIFF_FIELDS = [
    "status", "statusCode", "firstHalfStatus", "secondHalfStatus", "payableValue", "lopValue", "firstIn", "lastOut",
    "firstInSource", "lastOutSource", "punchCount", "workedMinutes", "workedMinutesGross", "workedMinutesEffective",
    "breakMinutes", "lateInMinutes", "earlyOutMinutes", "isLate", "isEarlyOut", "isMissedPunch", "isInProgress",
    "otMinutes", "otKind", "compOffDays", "shiftId", "holidayId", "leaveRequestId", "markedByUserId", "isRegularised",
    "policyVersion", "remarks",
];
const norm = (k, v) => {
    if (v === undefined || v === null)
        return null;
    if (k === "firstIn" || k === "lastOut")
        return toCanonicalLocal(String(v));
    if (k === "payableValue" || k === "lopValue" || k === "compOffDays")
        return Number(v);
    if (Array.isArray(v))
        return v.join("\u0001");
    return v;
};
/** Field names whose value differs; empty = no upsert needed (Part C 7.3). Undefined stored fields are skipped. */
export function diffDay(stored, computed) {
    if (!stored)
        return ["*"];
    const s = stored, c = computed;
    return DIFF_FIELDS.filter(k => s[k] !== undefined && norm(k, s[k]) !== norm(k, c[k]));
}
// ---------- caches ----------
const ruleCache = new WeakMap();
const ruleOf = (s) => {
    let r = ruleCache.get(s);
    if (!r)
        ruleCache.set(s, r = toShiftRule(s));
    return r;
};
const holCache = new WeakMap();
function holidayIndex(h) {
    if (!h)
        return new Map();
    if (h instanceof Map)
        return h;
    let idx = holCache.get(h);
    if (!idx)
        holCache.set(h, idx = buildHolidayIndex(h));
    return idx;
}
const EMPTY = [];
/**
 * Compute one employee for every date in [from, to] (Part C 7.1): resolves D-2..D+2 so each instance gets its
 * neighbours for the midpoint split, computes D-1..D+1 so punches outside every window can be reported, and
 * skips locked days (exception LOCKED_PERIOD_CHANGE when the result would differ from the stored locked day).
 */
export function computeEmployeeRange(input, ctx) {
    const { employeeId: E, from, to } = input;
    const lo = addDays(from, -2), hi = addDays(to, 2);
    const holidays = holidayIndex(ctx.holidays);
    const shiftCtx = { shifts: ctx.shifts, rotations: ctx.rotations, patterns: ctx.patterns, allowedShiftIds: ctx.allowedShiftIds };
    const punches = input.punches.map(p => ({ p, m: localMin(p.local) })).sort((a, b) => a.m - b.m);
    const countable = punches.filter(x => isCountable(x.p));
    const byId = new Map(punches.map(x => [x.p.id, x.p]));
    const sliceFrom = (arr, a, b) => {
        let l = 0, h = arr.length;
        while (l < h) {
            const mid = (l + h) >> 1;
            if (arr[mid].m < a)
                l = mid + 1;
            else
                h = mid;
        }
        const out = [];
        for (let i = l; i < arr.length && arr[i].m < b; i++)
            out.push(arr[i]);
        return out;
    };
    const index = (rows) => {
        const m = new Map();
        for (const r of rows ?? EMPTY)
            m.set(r.date, r);
        return m;
    };
    const roster = new Map();
    for (const r of input.roster ?? [])
        if (r.employeeId === E)
            roster.set(r.date, r);
    const leaves = index(input.leaves), duties = index(input.duties), marks = index(input.marks);
    const stored = new Map((input.stored ?? []).map(s => [s.attendanceDate, s]));
    const plans = input.plans.filter(p => p.employeeId === E);
    // 1. Resolve D-2 .. D+2 in order; auto-detect excludes punches the previous instance uses (Part C 1.2 step 3).
    const days = new Map();
    const dates = dateRange(lo, hi);
    for (const d of dates) {
        const plan = planOn(plans, d);
        let consumed;
        const prev = days.get(addDays(d, -1));
        if (plan?.autoDetectShift && prev?.bounds) {
            const prevPrev = days.get(addDays(d, -2));
            const fallback = planShiftFor(plan, d, shiftCtx);
            const w = splitWindow(prev.bounds, prevPrev?.bounds, fallback ? instanceBounds(ruleOf(fallback), d) : null);
            consumed = new Set(sliceFrom(countable, w.winStart, w.winEnd).map(x => x.p.id));
        }
        const dayStart = localMin(d);
        const cands = plan?.autoDetectShift ? sliceFrom(countable, dayStart - 1440, dayStart + 3 * 1440).map(x => x.p) : undefined;
        const res = resolveShift({ employeeId: E, date: d, roster: roster.get(d) ?? null, plans, punches: cands, consumedPunchIds: consumed }, shiftCtx);
        const hol = holidayFor(holidays, d, input.stateCode);
        const { dayType, holidayId } = resolveDayType(hol, res.isWeeklyOff);
        const windowShift = res.windowShift ?? (dayType !== "WORKING" ? DEFAULT_GENERAL_SHIFT : null);
        const noShift = dayType === "WORKING" && !res.shift;
        const rule = ruleOf(noShift ? DEFAULT_GENERAL_SHIFT : (res.shift ?? windowShift ?? DEFAULT_GENERAL_SHIFT));
        days.set(d, { date: d, res, dayType, holidayId, noShift, rule, bounds: noShift ? null : instanceBounds(rule, d) });
    }
    // 2. Compute D-1 .. D+1.
    const out = { employeeId: E, days: [], skipped: [], exceptions: [] };
    const windows = [];
    const now = ctx.now ? toEngineLocal(ctx.now) : undefined;
    for (const d of dateRange(addDays(from, -1), addDays(to, 1))) {
        const dp = days.get(d);
        const prevD = days.get(addDays(d, -1)), nextD = days.get(addDays(d, 1));
        const prevB = prevD.bounds, nextB = nextD.bounds;
        const w = splitWindow(dp.bounds ?? instanceBounds(dp.rule, d), prevB, nextB);
        windows.push({ date: d, ...w, noShift: dp.noShift });
        if (d < from || d > to)
            continue;
        const policy = resolvePolicy(d, input, ctx.policyAssignments ?? EMPTY, ctx.policies ?? EMPTY);
        const dayStart = localMin(d);
        const cand = dp.noShift ? [] : sliceFrom(punches, dayStart - 1440, dayStart + 2 * 1440 + 720).map(x => x.p);
        const leave = leaves.get(d), duty = duties.get(d), mark = marks.get(d);
        const r = computeAttendanceDay({
            attendanceDate: d, shift: dp.rule, dayType: dp.dayType, policy, punches: cand,
            prevShiftEnd: prevB ? minToEngine(prevB.end) : undefined,
            nextShiftStart: nextB ? minToEngine(nextB.start) : undefined,
            prevWindowAfterMin: prevB ? prevD.rule.windowAfterMin : undefined,
            nextWindowBeforeMin: nextB ? nextD.rule.windowBeforeMin : undefined,
            leave: leave ? { portion: leave.portion, typeCode: leave.typeCode, paid: leave.paid } : undefined,
            duty: duty ? { kind: duty.kind, portion: duty.portion } : undefined,
            markedStatus: mark?.status,
            otEligible: input.otEligible, dateOfJoining: input.dateOfJoining,
            lastWorkingDay: input.lastWorkingDay ?? undefined, now,
        });
        if (!dp.noShift && r.windowStart && r.windowEnd) // the engine's own window is the authority
            windows[windows.length - 1] = { date: d, winStart: localMin(r.windowStart), winEnd: localMin(r.windowEnd), noShift: false };
        const excluded = r.status === "NOT_JOINED" || r.status === "SEPARATED";
        if (dp.noShift && !excluded)
            r.remarks.push("NO_SHIFT");
        const used = r.usedPunchIds.map(id => byId.get(id));
        const firstP = used[0], lastP = r.lastOut !== null ? used[used.length - 1] : undefined;
        const inWindow = cand.filter(p => { const m = localMin(p.local); return m >= w.winStart && m < w.winEnd; });
        const day = {
            ...r,
            firstIn: r.firstIn === null ? null : toCanonicalLocal(r.firstIn),
            lastOut: r.lastOut === null ? null : toCanonicalLocal(r.lastOut),
            employeeId: E, attendanceDate: d,
            shiftId: dp.res.shift?.id ?? null, shiftSource: dp.res.source,
            dayType: dp.dayType, holidayId: dp.holidayId,
            leaveRequestId: leave?.leaveRequestId ?? null,
            markedByUserId: mark && r.remarks.includes("MARKED") ? mark.markedByUserId ?? null : null,
            isRegularised: !!duty || (!!mark && r.remarks.includes("MARKED")) ||
                used.some(p => p?.source === "MANUAL") || inWindow.some(p => p.overridden || p.source === "MANUAL"),
            firstInSource: firstP ? firstP.origin ?? firstP.source : r.firstInSource ?? null,
            lastOutSource: lastP ? lastP.origin ?? lastP.source : r.lastOutSource ?? null,
            workedMinutes: policy.hoursMode === "GROSS" ? r.workedMinutesGross : r.workedMinutesEffective,
            policyId: policy.id,
        };
        const st = stored.get(d);
        if (st?.isLocked || isDateLocked(d, ctx.locks)) {
            const changed = diffDay(st, day);
            out.skipped.push({ attendanceDate: d, reason: "LOCKED", changedFields: changed });
            if (changed.length)
                out.exceptions.push({ type: "LOCKED_PERIOD_CHANGE", employeeId: E, attendanceDate: d,
                    details: { changedFields: changed, computedStatus: day.status, storedStatus: st?.status ?? null } });
            continue;
        }
        out.days.push(day);
        if (day.isInProgress)
            continue; // exceptions ignore in-progress days (Part C 4.2)
        if (dp.noShift && !excluded)
            out.exceptions.push({ type: "NO_SHIFT", employeeId: E, attendanceDate: d, details: { message: "No shift assigned" } });
        if (day.isMissedPunch)
            out.exceptions.push({ type: "MISSING_PUNCH", employeeId: E, attendanceDate: d, details: { punchCount: day.punchCount } });
        if (day.remarks.includes("PUNCHED_WHILE_ON_LEAVE"))
            out.exceptions.push({ type: "PUNCHED_ON_LEAVE", employeeId: E, attendanceDate: d, details: { leaveType: day.statusCode } });
    }
    // 3. Countable punches dated inside [from, to] that fall in no instance window (Part C 2.3).
    //    A punch inside a no-shift day's default window is covered by that day's NO_SHIFT exception instead.
    const fromM = localMin(from), toM = localMin(addDays(to, 1));
    for (const { p, m } of sliceFrom(countable, fromM, toM)) {
        if (windows.some(x => m >= x.winStart && m < x.winEnd))
            continue;
        const date = toCanonicalLocal(p.local).slice(0, 10);
        if (stored.get(date)?.isLocked || isDateLocked(date, ctx.locks))
            continue;
        out.exceptions.push({ type: "OUTSIDE_SHIFT_WINDOW", employeeId: E, attendanceDate: date, rawPunchId: p.id,
            details: { punchLocal: toCanonicalLocal(p.local) } });
    }
    return out;
}
// ---------- batch (nightly 7-day re-process, Part B 1.7, Part C 7.2) ----------
/** Split into chunks (100 employees per job by default). */
export function chunk(items, size = 100) {
    const out = [];
    for (let i = 0; i < items.length; i += size)
        out.push(items.slice(i, i + size));
    return out;
}
/** The nightly window: the previous `days` dates, ending yesterday (Part C 7.2). */
export const nightlyRange = (today, days = 7) => ({ from: addDays(today, -days), to: addDays(today, -1) });
/** Compute many employees over one range, in chunks of `chunkSize`; also returns the days that need an upsert. */
export function computeBatch(employees, range, ctx, chunkSize = 100) {
    const results = [], changed = [];
    const parts = chunk(employees, chunkSize);
    for (const part of parts)
        for (const emp of part) {
            const r = computeEmployeeRange({ ...emp, ...range }, ctx);
            results.push(r);
            const stored = new Map((emp.stored ?? []).map(s => [s.attendanceDate, s]));
            for (const d of r.days)
                if (diffDay(stored.get(d.attendanceDate), d).length)
                    changed.push(d);
        }
    return { results, chunks: parts.length, changed };
}
