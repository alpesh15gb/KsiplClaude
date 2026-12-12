/* eslint-disable */
import { isWeeklyOffByPattern } from "./calendar.js";
// ---------- time helpers (minutes since epoch, no timezone math; IST has no DST) ----------
/** "yyyy-MM-dd HH:mm[:ss]" or "...T..." or "yyyy-MM-dd" -> whole minutes since epoch (seconds truncated, Part C conventions). */
export function localMin(s) {
    const y = +s.slice(0, 4), mo = +s.slice(5, 7), d = +s.slice(8, 10);
    const h = s.length > 10 ? +s.slice(11, 13) : 0, mi = s.length > 10 ? +s.slice(14, 16) : 0;
    return Math.floor(Date.UTC(y, mo - 1, d, h, mi) / 60000);
}
/** Minutes since epoch -> engine form "yyyy-MM-ddTHH:mm:ss". */
export const minToEngine = (m) => new Date(m * 60000).toISOString().slice(0, 19);
/** Minutes since epoch -> canonical "yyyy-MM-dd HH:mm:ss". */
export const minToCanonical = (m) => minToEngine(m).replace("T", " ");
/** Canonical (space) or engine (T) wall clock -> engine form "yyyy-MM-ddTHH:mm:ss" (seconds padded). */
export function toEngineLocal(s) {
    const t = s.trim().replace(" ", "T");
    return t.length === 16 ? `${t}:00` : t.slice(0, 19);
}
/** Engine (T) or canonical wall clock -> canonical "yyyy-MM-dd HH:mm:ss". */
export const toCanonicalLocal = (s) => toEngineLocal(s).replace("T", " ");
/** "HH:mm" or "HH:mm:ss" (Postgres Time) -> "HH:mm". */
export const hhmm = (t) => t.trim().slice(0, 5);
const hmMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
export const WEEKLY_OFF = "WEEKLY_OFF";
/** ShiftMaster -> the engine's ShiftRule (FLEXIBLE takes the band as start / end). */
export function toShiftRule(m) {
    const flex = m.type === "FLEXIBLE";
    const rule = {
        type: m.type,
        start: hhmm(flex ? m.bandStart ?? m.startTime : m.startTime),
        end: hhmm(flex ? m.bandEnd ?? m.endTime : m.endTime),
        crossesMidnight: m.crossesMidnight,
        graceInMin: m.graceInMin, graceOutMin: m.graceOutMin,
        fullDayMinMinutes: m.fullDayMinMinutes, halfDayMinMinutes: m.halfDayMinMinutes,
        veryLateAfterMin: m.veryLateAfterMin, otAfterMin: m.otAfterMin,
        windowBeforeMin: m.windowBeforeMin, windowAfterMin: m.windowAfterMin,
        breakMinutes: m.breakMinutes,
    };
    if (flex) {
        if (m.coreStart)
            rule.coreStart = hhmm(m.coreStart);
        if (m.coreEnd)
            rule.coreEnd = hhmm(m.coreEnd);
        if (m.requiredMinutes != null)
            rule.requiredMinutes = m.requiredMinutes;
    }
    return rule;
}
/** General 09:30-18:30 defaults (Part C 1.1). Used for windowing only when an off day has no plan shift. */
export const DEFAULT_GENERAL_SHIFT = {
    id: "__default_general__", code: "GEN", name: "General", type: "FIXED",
    startTime: "09:30", endTime: "18:30", crossesMidnight: false, breakMinutes: 60,
    graceInMin: 10, graceOutMin: 10, fullDayMinMinutes: 450, halfDayMinMinutes: 240,
    veryLateAfterMin: 120, otAfterMin: 30, windowBeforeMin: 240, windowAfterMin: 360, isActive: true,
};
/** Shift instance on `date` (the date the shift starts), in minutes since epoch. Mirrors compute-day.ts. */
export function instanceBounds(rule, date) {
    const day = localMin(date);
    const start = day + hmMin(rule.start);
    const end = day + hmMin(rule.end) + (rule.crossesMidnight ? 1440 : 0);
    return { start, end, rawWinStart: start - rule.windowBeforeMin, rawWinEnd: end + rule.windowAfterMin };
}
/** Window split at the midpoint of the gap to each neighbour instance (Part C 2.1 step 4); half-open [start, end).
 *  Mirrors compute-day.ts: split only where the raw windows overlap, clamped into the overlap. */
export function splitWindow(b, prev, next) {
    let winStart = b.rawWinStart, winEnd = b.rawWinEnd;
    if (prev && prev.rawWinEnd > winStart)
        winStart = Math.min(Math.max(winStart, Math.floor((prev.end + b.start) / 2)), prev.rawWinEnd);
    if (next && next.rawWinStart < winEnd)
        winEnd = Math.max(Math.min(winEnd, Math.floor((b.end + next.start) / 2)), next.rawWinStart);
    return { winStart, winEnd };
}
/** Errors block the save; warnings are shown (overlapping windows of consecutive instances). */
export function validateShift(m) {
    const errors = [], warnings = [];
    const err = (code, message, field) => errors.push({ code, field, message });
    if (!m.code?.trim())
        err("REQUIRED", "Shift code is required", "code");
    if (!m.name?.trim())
        err("REQUIRED", "Shift name is required", "name");
    const flex = m.type === "FLEXIBLE";
    const s = flex ? m.bandStart ?? m.startTime : m.startTime;
    const e = flex ? m.bandEnd ?? m.endTime : m.endTime;
    for (const [f, v] of [["startTime", m.startTime], ["endTime", m.endTime]])
        if (!HHMM.test(v ?? ""))
            err("BAD_TIME", `${f} must be HH:mm`, f);
    if (flex) {
        if (!m.bandStart || !m.bandEnd)
            err("FLEX_BAND_REQUIRED", "A flexible shift needs bandStart and bandEnd", "bandStart");
        else if (!HHMM.test(m.bandStart) || !HHMM.test(m.bandEnd))
            err("BAD_TIME", "Band times must be HH:mm", "bandStart");
        if (m.requiredMinutes == null || m.requiredMinutes <= 0)
            err("FLEX_REQUIRED_MINUTES", "A flexible shift needs requiredMinutes", "requiredMinutes");
    }
    const ints = ["breakMinutes", "graceInMin", "graceOutMin", "fullDayMinMinutes",
        "halfDayMinMinutes", "veryLateAfterMin", "otAfterMin", "windowBeforeMin", "windowAfterMin"];
    for (const f of ints) {
        const v = m[f];
        if (!Number.isInteger(v) || v < 0)
            err("BAD_NUMBER", `${String(f)} must be a whole number of minutes, 0 or more`, String(f));
    }
    if (errors.some(x => x.code === "BAD_TIME"))
        return { ok: false, errors, warnings };
    const sm = hmMin(hhmm(s)), em = hmMin(hhmm(e));
    if (!m.crossesMidnight && em <= sm)
        err("END_BEFORE_START", "End time must be after start time unless the shift crosses midnight", "endTime");
    if (m.crossesMidnight && em >= sm)
        err("CROSSES_MIDNIGHT_MISMATCH", "crossesMidnight is set but end time is not earlier than start time", "crossesMidnight");
    const length = m.crossesMidnight ? em + 1440 - sm : em - sm;
    if (!(m.halfDayMinMinutes < m.fullDayMinMinutes))
        err("HALF_DAY_NOT_BELOW_FULL", "Half-day minimum must be less than the full-day minimum", "halfDayMinMinutes");
    if (length > 0 && m.fullDayMinMinutes > length)
        err("FULL_DAY_OVER_LENGTH", `Full-day minimum (${m.fullDayMinMinutes}) exceeds the shift length (${length})`, "fullDayMinMinutes");
    if (flex && m.requiredMinutes != null && length > 0 && m.requiredMinutes > length)
        err("REQUIRED_OVER_BAND", "requiredMinutes exceeds the band", "requiredMinutes");
    if (flex && (m.coreStart || m.coreEnd)) {
        if (!m.coreStart || !m.coreEnd || !HHMM.test(m.coreStart) || !HHMM.test(m.coreEnd))
            err("CORE_INCOMPLETE", "Core hours need both coreStart and coreEnd as HH:mm", "coreStart");
        else {
            const rel = (t) => { const x = hmMin(hhmm(t)) - sm; return x < 0 ? x + 1440 : x; };
            if (!(rel(m.coreStart) < rel(m.coreEnd) && rel(m.coreEnd) <= length))
                err("CORE_OUTSIDE_BAND", "Core hours must lie inside the band", "coreStart");
        }
    }
    if (length > 0 && m.windowBeforeMin + m.windowAfterMin + length >= 1440)
        warnings.push({ code: "WINDOWS_OVERLAP", field: "windowBeforeMin",
            message: "Punch windows of consecutive days overlap every day and will be split at the midpoint" });
    return { ok: errors.length === 0, errors, warnings };
}
/** The standing plan whose validity covers `date`. */
export function planOn(plans, date) {
    let best = null;
    for (const p of plans)
        if (p.validFrom <= date && (p.validTo == null || date <= p.validTo) && (!best || p.validFrom > best.validFrom))
            best = p;
    return best;
}
function rotationStep(rot, start, date) {
    if (!(rot.cycleDays > 0))
        return null;
    const diff = Math.round((localMin(date) - localMin(start)) / 1440);
    const idx = ((diff % rot.cycleDays) + rot.cycleDays) % rot.cycleDays;
    const v = Array.isArray(rot.steps) ? rot.steps[idx] : rot.steps[String(idx)];
    return v ?? null;
}
/** Shift id the plan gives for D ignoring weekly offs and auto-detect (for windowing and as auto-detect fallback). */
export function planShiftFor(plan, date, ctx) {
    if (!plan)
        return null;
    if (plan.shiftId)
        return ctx.shifts.get(plan.shiftId) ?? null;
    const rot = plan.rotationId ? ctx.rotations?.get(plan.rotationId) : undefined;
    if (rot && plan.rotationStartDate) {
        // Weekly off step: nearest working step before D (then after), so off-day punches still get a window.
        for (let k = 0; k < rot.cycleDays; k++) {
            for (const sign of [-1, 1]) {
                const d = new Date((localMin(date) + sign * k * 1440) * 60000).toISOString().slice(0, 10);
                const step = rotationStep(rot, plan.rotationStartDate, d);
                if (step && step !== WEEKLY_OFF) {
                    const s = ctx.shifts.get(step);
                    if (s)
                        return s;
                }
                if (k === 0)
                    break;
            }
        }
    }
    return null;
}
/**
 * Part C 1.2 for (E, D): roster row > standing plan (fixed shift or rotation step) > auto-detect > none.
 * Weekly off comes from the roster, the rotation step WEEKLY_OFF, or (fixed-shift plans) the plan's pattern.
 * Assumption: a rotation plan takes weekly offs only from its steps, not from the pattern.
 */
export function resolveShift(inp, ctx) {
    const { date } = inp;
    const plan = planOn(inp.plans.filter(p => p.employeeId === inp.employeeId), date);
    const planShift = planShiftFor(plan, date, ctx);
    const r = inp.roster;
    if (r && r.employeeId === inp.employeeId && r.date === date) {
        const s = r.shiftId ? ctx.shifts.get(r.shiftId) ?? null : null;
        if (r.isWeeklyOff || !r.shiftId)
            return { date, source: "ROSTER", shift: null, isWeeklyOff: true, windowShift: planShift, plan };
        if (s)
            return { date, source: "ROSTER", shift: s, isWeeklyOff: false, windowShift: s, plan };
    }
    if (!plan)
        return { date, source: "NONE", shift: null, isWeeklyOff: false, windowShift: null, plan: null };
    let base = null, source = "PLAN";
    if (plan.shiftId) {
        base = ctx.shifts.get(plan.shiftId) ?? null;
        const pat = plan.weeklyOffPatternId ? ctx.patterns?.get(plan.weeklyOffPatternId) : undefined;
        if (pat && isWeeklyOffByPattern(pat, date))
            return { date, source: "PLAN", shift: null, isWeeklyOff: true, windowShift: base, plan };
    }
    else if (plan.rotationId && plan.rotationStartDate) {
        const rot = ctx.rotations?.get(plan.rotationId);
        const step = rot ? rotationStep(rot, plan.rotationStartDate, date) : null;
        source = "ROTATION";
        if (step === WEEKLY_OFF)
            return { date, source, shift: null, isWeeklyOff: true, windowShift: planShift, plan };
        base = step ? ctx.shifts.get(step) ?? null : null;
    }
    if (plan.autoDetectShift) {
        const allowed = (plan.autoDetectShiftIds ?? ctx.allowedShiftIds ?? [])
            .map(id => ctx.shifts.get(id)).filter((s) => !!s && s.isActive);
        const detected = autoDetectShift(date, allowed, inp.punches ?? [], inp.consumedPunchIds);
        if (detected)
            return { date, source: "AUTO_DETECT", shift: detected, isWeeklyOff: false, windowShift: detected, plan };
    }
    if (base)
        return { date, source, shift: base, isWeeklyOff: false, windowShift: base, plan };
    return { date, source: "NONE", shift: null, isWeeklyOff: false, windowShift: null, plan };
}
/**
 * Auto-detect (Part C 1.2 step 3). The design's "first unconsumed punch inside each shift's window, nearest start
 * wins, tie to the earlier start" is applied to an arrival anchor: the earliest unconsumed punch (not an explicit
 * OUT) that is inside some allowed shift's window AND within windowBeforeMin of that shift's start. Otherwise a
 * morning worker's 14:05 out would "detect" a 14:00 evening shift, and a 05:37 arrival on D+1 would detect a night
 * shift on D. Null = no arrival found: the caller falls back to the plan's shift.
 */
export function autoDetectShift(date, allowed, punches, consumed) {
    const ms = punches
        .filter(p => !consumed?.has(p.id) && (p.direction ?? "").toUpperCase() !== "OUT")
        .map(p => localMin(p.local)).sort((a, b) => a - b);
    const cands = allowed.map(s => { const rule = toShiftRule(s); return { s, b: instanceBounds(rule, date), band: rule.windowBeforeMin }; });
    const fits = (m, c) => m >= c.b.rawWinStart && m < c.b.rawWinEnd && Math.abs(m - c.b.start) <= c.band;
    const anchor = ms.find(m => cands.some(c => fits(m, c)));
    if (anchor === undefined)
        return null;
    let best = null;
    for (const c of cands) {
        if (!fits(anchor, c))
            continue;
        const dist = Math.abs(anchor - c.b.start);
        if (!best || dist < best.dist || (dist === best.dist && c.b.start < best.start))
            best = { s: c.s, dist, start: c.b.start };
    }
    return best?.s ?? null;
}
