/* eslint-disable */
import { addDays } from "../time.js";
import { isDateLocked } from "./calendar.js";
import { recomputeFor } from "./triggers.js";
import { validateShift, WEEKLY_OFF, } from "./shifts.js";
// ---------- types ----------
/** Fields that decide how a day is computed. A change to any of them changes past unlocked days (Part C 9.1). */
export const SHIFT_TIMING_FIELDS = [
    "type", "startTime", "endTime", "crossesMidnight", "breakMinutes", "requiredMinutes", "bandStart", "bandEnd",
    "coreStart", "coreEnd", "graceInMin", "graceOutMin", "fullDayMinMinutes", "halfDayMinMinutes", "veryLateAfterMin",
    "otAfterMin", "windowBeforeMin", "windowAfterMin",
];
// ---------- defaults and templates (Part C 1.1) ----------
/** Part C 1.1 table defaults (General 09:30-18:30). fullDay / halfDay are capped to the shift length on create. */
export const SHIFT_FIELD_DEFAULTS = {
    type: "FIXED", startTime: "09:30", endTime: "18:30", breakMinutes: 60,
    requiredMinutes: 480, bandStart: "07:00", bandEnd: "22:00",
    graceInMin: 10, graceOutMin: 10, fullDayMinMinutes: 450, halfDayMinMinutes: 240,
    veryLateAfterMin: 120, otAfterMin: 30, windowBeforeMin: 240, windowAfterMin: 360, isActive: true,
};
/** Ready-made shifts for the "New shift" form. Values follow Part C 1.1 (night: break 30, 420 / 240; 12-hour:
 *  break 60, 660 / 330). The flexible template uses 120-minute windows so that a 07:00-22:00 band does not hit the
 *  WINDOWS_OVERLAP warning (Part C 1.1: "HR can lower its windows"). */
export const SHIFT_TEMPLATES = [
    { key: "GENERAL", label: "General 09:30-18:30", input: { code: "GEN", name: "General", startTime: "09:30", endTime: "18:30", breakMinutes: 60, fullDayMinMinutes: 450, halfDayMinMinutes: 240 } },
    { key: "MORNING", label: "Morning 06:00-14:00", input: { code: "MOR", name: "Morning", startTime: "06:00", endTime: "14:00", breakMinutes: 30, fullDayMinMinutes: 420, halfDayMinMinutes: 240 } },
    { key: "EVENING", label: "Evening 14:00-22:00", input: { code: "EVE", name: "Evening", startTime: "14:00", endTime: "22:00", breakMinutes: 30, fullDayMinMinutes: 420, halfDayMinMinutes: 240 } },
    { key: "NIGHT", label: "Night 22:00-06:00", input: { code: "NGT", name: "Night", startTime: "22:00", endTime: "06:00", breakMinutes: 30, fullDayMinMinutes: 420, halfDayMinMinutes: 240 } },
    { key: "DAY_12H", label: "12h Day 08:00-20:00", input: { code: "D12", name: "12h Day", startTime: "08:00", endTime: "20:00", breakMinutes: 60, fullDayMinMinutes: 660, halfDayMinMinutes: 330 } },
    { key: "NIGHT_12H", label: "12h Night 20:00-08:00", input: { code: "N12", name: "12h Night", startTime: "20:00", endTime: "08:00", breakMinutes: 60, fullDayMinMinutes: 660, halfDayMinMinutes: 330 } },
    { key: "FLEXIBLE", label: "Flexible 07:00-22:00, 8h required", input: { code: "FLX", name: "Flexible", type: "FLEXIBLE", bandStart: "07:00", bandEnd: "22:00", requiredMinutes: 480, breakMinutes: 60, fullDayMinMinutes: 450, halfDayMinMinutes: 240, windowBeforeMin: 120, windowAfterMin: 120 } },
];
// ---------- helpers ----------
const hmMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
/** "9:30" / "09:30:00" -> "09:30"; anything else unchanged (validateShift reports it). */
export function normalizeTime(t) {
    if (t == null)
        return t;
    const m = String(t).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    return m ? `${m[1].padStart(2, "0")}:${m[2]}` : String(t).trim();
}
const isHHMM = (t) => !!t && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const sameCode = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const emptyEffects = () => ({
    changedFields: [], defaultsApplied: [], timingChanged: false, appliesFrom: null,
    recompute: [], skippedLocked: [], versionsToUpsert: [], versionsToDelete: [], blocking: [],
});
const warn = (code, message, field) => ({ code, field, message });
/** Shift length in minutes from start / end (FLEXIBLE: band), assuming crossesMidnight when end <= start. */
function lengthOf(start, end) {
    const s = hmMin(start), e = hmMin(end);
    return e > s ? e - s : e + 1440 - s;
}
/**
 * Fill defaults, align FLEXIBLE start/end with the band, derive crossesMidnight from the times and drop flexible-only
 * fields from FIXED shifts. Returns the full shift plus what was defaulted and any warnings.
 */
export function normalizeShiftInput(input, id) {
    const D = SHIFT_FIELD_DEFAULTS;
    const defaultsApplied = [], warnings = [];
    const pick = (k) => {
        const v = input[k];
        if (v === undefined || v === null || v === "") {
            defaultsApplied.push(k);
            return D[k];
        }
        return v;
    };
    const type = pick("type");
    const flex = type === "FLEXIBLE";
    let startTime = normalizeTime(input.startTime) ?? undefined, endTime = normalizeTime(input.endTime) ?? undefined;
    let bandStart = normalizeTime(input.bandStart) ?? null, bandEnd = normalizeTime(input.bandEnd) ?? null;
    let coreStart = normalizeTime(input.coreStart) ?? null, coreEnd = normalizeTime(input.coreEnd) ?? null;
    let requiredMinutes = input.requiredMinutes ?? null;
    if (flex) {
        // FLEXIBLE: startTime / endTime equal bandStart / bandEnd (Part C 1.1). The band wins when both are given.
        if ((bandStart && startTime && bandStart !== startTime) || (bandEnd && endTime && bandEnd !== endTime))
            warnings.push(warn("BAND_OVERRIDES_TIMES", "A flexible shift's start and end are its band; the band was used", "startTime"));
        if (!bandStart) {
            if (startTime)
                bandStart = startTime;
            else {
                bandStart = D.bandStart;
                defaultsApplied.push("bandStart");
            }
        }
        if (!bandEnd) {
            if (endTime)
                bandEnd = endTime;
            else {
                bandEnd = D.bandEnd;
                defaultsApplied.push("bandEnd");
            }
        }
        startTime = bandStart;
        endTime = bandEnd;
        if (requiredMinutes == null) {
            requiredMinutes = D.requiredMinutes;
            defaultsApplied.push("requiredMinutes");
        }
    }
    else {
        if (bandStart || bandEnd || coreStart || coreEnd || requiredMinutes != null)
            warnings.push(warn("FLEX_FIELDS_IGNORED", "Band, core hours and required minutes apply only to flexible shifts and were cleared", "bandStart"));
        bandStart = bandEnd = coreStart = coreEnd = null;
        requiredMinutes = null;
        if (!startTime) {
            startTime = D.startTime;
            defaultsApplied.push("startTime");
        }
        if (!endTime) {
            endTime = D.endTime;
            defaultsApplied.push("endTime");
        }
    }
    // crossesMidnight is derived from the times (Part C 1.1: true when end is earlier than start).
    let crossesMidnight = !!input.crossesMidnight;
    if (isHHMM(startTime) && isHHMM(endTime)) {
        const derived = hmMin(endTime) < hmMin(startTime);
        if (input.crossesMidnight != null && input.crossesMidnight !== derived)
            warnings.push(warn("CROSSES_MIDNIGHT_DERIVED", `crossesMidnight was ${input.crossesMidnight} but ${startTime}-${endTime} ${derived ? "ends the next day" : "ends the same day"}; set to ${derived}`, "crossesMidnight"));
        crossesMidnight = derived;
    }
    const len = isHHMM(startTime) && isHHMM(endTime) && startTime !== endTime ? lengthOf(startTime, endTime) : 0;
    // Minimums: Part C 1.1 defaults, capped so that a short shift still validates (half < full <= length).
    let fullDayMinMinutes = input.fullDayMinMinutes ?? null, halfDayMinMinutes = input.halfDayMinMinutes ?? null;
    if (fullDayMinMinutes == null) {
        fullDayMinMinutes = len > 0 ? Math.min(D.fullDayMinMinutes, flex && requiredMinutes ? Math.min(requiredMinutes, len) : len) : D.fullDayMinMinutes;
        defaultsApplied.push("fullDayMinMinutes");
    }
    if (halfDayMinMinutes == null) {
        halfDayMinMinutes = D.halfDayMinMinutes < fullDayMinMinutes ? D.halfDayMinMinutes : Math.floor(fullDayMinMinutes / 2);
        defaultsApplied.push("halfDayMinMinutes");
    }
    const shift = {
        id, code: input.code?.trim() ?? "", name: input.name?.trim() ?? "", type,
        startTime: startTime ?? "", endTime: endTime ?? "", crossesMidnight,
        breakMinutes: pick("breakMinutes"),
        requiredMinutes, bandStart, bandEnd, coreStart, coreEnd,
        graceInMin: pick("graceInMin"), graceOutMin: pick("graceOutMin"),
        fullDayMinMinutes, halfDayMinMinutes,
        veryLateAfterMin: pick("veryLateAfterMin"), otAfterMin: pick("otAfterMin"),
        windowBeforeMin: pick("windowBeforeMin"), windowAfterMin: pick("windowAfterMin"),
        isActive: pick("isActive"),
    };
    return { shift, defaultsApplied, warnings };
}
function codeErrors(code, existing, selfId) {
    if (!code.trim())
        return [];
    const clash = existing.find(s => s.id !== selfId && sameCode(s.code, code));
    return clash ? [{ code: "DUPLICATE_CODE", field: "code",
            message: `Shift code ${code.trim()} is already used by ${clash.name}${clash.isActive ? "" : " (inactive)"}` }] : [];
}
const timingOf = (s) => Object.fromEntries(SHIFT_TIMING_FIELDS.map(f => [f, s[f] ?? null]));
const eq = (a, b) => (a ?? null) === (b ?? null);
// ---------- create ----------
/**
 * Plan a new shift (Part C 1.1): defaults for omitted fields, crossesMidnight derived from the times, validateShift
 * rules, code unique per tenant ignoring case (inactive shifts included). `existing` = all of the tenant's shifts.
 * The id comes from input.id, else opts.newId(), else a placeholder the database replaces.
 */
export function createShift(input, existing, opts = {}) {
    const id = input.id ?? opts.newId?.() ?? `new:${(input.code ?? "").trim().toUpperCase()}`;
    const { shift, defaultsApplied, warnings } = normalizeShiftInput(input, id);
    const v = validateShift(shift);
    const errors = [...codeErrors(shift.code, existing), ...v.errors];
    const effects = emptyEffects();
    effects.defaultsApplied = defaultsApplied;
    effects.changedFields = Object.keys(input).filter(k => k !== "id");
    return { ok: errors.length === 0, shift, errors, warnings: [...warnings, ...v.warnings], effects };
}
/** createShift from one of SHIFT_TEMPLATES with HR's overrides (e.g. another code when GEN is taken). */
export function createShiftFromTemplate(key, overrides, existing, opts = {}) {
    const t = SHIFT_TEMPLATES.find(x => x.key === key);
    if (!t)
        return { ok: false, shift: null, errors: [{ code: "UNKNOWN_TEMPLATE", message: `No shift template ${key}` }], warnings: [], effects: emptyEffects() };
    return createShift({ ...t.input, ...overrides }, existing, opts);
}
// ---------- versions ----------
/** The version of a shift in force on `date` (latest validFrom on or before it, inside validTo); null if none.
 *  Pass only one shift's versions, or give shiftId to filter. */
export function shiftVersionOn(versions, date, shiftId) {
    let best = null;
    for (const v of versions) {
        if (shiftId && v.shiftId !== shiftId)
            continue;
        if (v.validFrom <= date && (v.validTo == null || date <= v.validTo) && (!best || v.validFrom > best.validFrom))
            best = v;
    }
    return best;
}
/** The shift as it was on `date`: the master with that date's version's timing laid over it (no version: master). */
export function shiftOn(master, versions, date) {
    const v = versions?.length ? shiftVersionOn(versions, date, master.id) : null;
    if (!v)
        return master;
    const { shiftId: _s, validFrom: _f, validTo: _t, ...timing } = v;
    return { ...master, ...timing };
}
/** Map of every shift as on `date`, for the batch engine's EngineContext.shifts when versions are in use. */
export function shiftsOn(masters, versions, date) {
    const byShift = new Map();
    for (const v of versions ?? [])
        (byShift.get(v.shiftId) ?? byShift.set(v.shiftId, []).get(v.shiftId)).push(v);
    return new Map(masters.map(m => [m.id, shiftOn(m, byShift.get(m.id), date)]));
}
/** Split the version timeline at applyFrom: close the version in force, keep later ones, insert the new timing. */
function planVersions(cur, next, applyFrom, versions, baseValidFrom) {
    const own = versions.filter(v => v.shiftId === cur.id).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
    const upsert = [], del = [], warnings = [];
    if (own.length === 0 && baseValidFrom < applyFrom)
        upsert.push({ shiftId: cur.id, validFrom: baseValidFrom, validTo: addDays(applyFrom, -1), ...timingOf(cur) });
    const later = own.find(v => v.validFrom > applyFrom);
    for (const v of own) {
        if (v.validFrom === applyFrom)
            del.push(v);
        else if (v.validFrom < applyFrom && (v.validTo == null || v.validTo >= applyFrom))
            upsert.push({ ...v, validTo: addDays(applyFrom, -1) });
    }
    if (later)
        warnings.push(warn("LATER_VERSION_KEPT", `A version from ${later.validFrom} already exists; this change applies ${applyFrom} to ${addDays(later.validFrom, -1)}`, "applyFrom"));
    upsert.push({ shiftId: cur.id, validFrom: applyFrom, validTo: later ? addDays(later.validFrom, -1) : null, ...timingOf(next) });
    return { upsert, del, warnings };
}
// ---------- update ----------
/**
 * Plan an edit of shift `id` (Part C 1.1 validation, 7.2 recompute, 9.1 shift edited).
 * - Without ctx.applyFrom a timing change rewrites the shift for every date: past unlocked days that used it change
 *   (warning PAST_DAYS_CHANGE) and are returned for recompute (D-1, D, D+1 of each use, up to today).
 * - With ctx.applyFrom a new ShiftVersion starts that day; only days from applyFrom on change. applyFrom inside a
 *   locked period is refused (a row used by a locked period is never edited). The master's timing is updated only
 *   when applyFrom <= today, so the master always carries today's timing.
 * - A patch setting isActive=false runs the deactivation checks (ctx.references).
 */
export function updateShift(id, patch, existing, ctx) {
    const effects = emptyEffects();
    const cur = existing.find(s => s.id === id);
    if (!cur)
        return { ok: false, shift: null, errors: [{ code: "NOT_FOUND", message: `No shift ${id}` }], warnings: [], effects };
    if (patch.isActive === false && cur.isActive) {
        const d = deactivateShift(id, { ...ctx, existing });
        if (!d.ok)
            return d;
    }
    // Re-run normalisation over the merged record; crossesMidnight is re-derived unless the patch sets it explicitly.
    const merged = { ...cur, ...patch, id };
    if (patch.crossesMidnight === undefined)
        delete merged.crossesMidnight;
    if (patch.type === "FIXED" && cur.type === "FLEXIBLE") {
        merged.bandStart = merged.bandEnd = merged.coreStart = merged.coreEnd = null;
        merged.requiredMinutes = null;
    }
    if ((patch.type ?? cur.type) === "FLEXIBLE") {
        // A flexible shift's start / end are its band: editing either edits both (patch.band* wins).
        merged.bandStart = patch.bandStart ?? patch.startTime ?? (cur.type === "FLEXIBLE" ? cur.bandStart : null) ?? merged.startTime;
        merged.bandEnd = patch.bandEnd ?? patch.endTime ?? (cur.type === "FLEXIBLE" ? cur.bandEnd : null) ?? merged.endTime;
        merged.startTime = merged.bandStart ?? undefined;
        merged.endTime = merged.bandEnd ?? undefined;
    }
    const { shift: next, warnings } = normalizeShiftInput(merged, id);
    const v = validateShift(next);
    const errors = [...codeErrors(next.code, existing, id), ...v.errors];
    warnings.push(...v.warnings);
    effects.changedFields = Object.keys(next).filter(k => k !== "id" && !eq(cur[k], next[k]));
    effects.timingChanged = effects.changedFields.some(f => SHIFT_TIMING_FIELDS.includes(f));
    let result = next;
    if (effects.timingChanged) {
        const applyFrom = ctx.applyFrom;
        if (applyFrom) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(applyFrom))
                errors.push({ code: "BAD_DATE", field: "applyFrom", message: "applyFrom must be yyyy-MM-dd" });
            else if (isDateLocked(applyFrom, ctx.locks))
                errors.push({ code: "APPLY_FROM_LOCKED", field: "applyFrom", message: `${applyFrom} is in a locked attendance period; pick a date after the lock` });
            else {
                const pv = planVersions(cur, next, applyFrom, ctx.versions ?? [], ctx.baseValidFrom ?? "2000-01-01");
                effects.versionsToUpsert = pv.upsert;
                effects.versionsToDelete = pv.del;
                warnings.push(...pv.warnings);
                effects.appliesFrom = applyFrom;
                if (applyFrom > ctx.today) {
                    // Master keeps today's timing; non-timing fields (code, name, isActive) still change now.
                    result = { ...next, ...timingOf(cur) };
                }
            }
        }
        // Recompute: each use's D-1, D, D+1 from appliesFrom (or every date) up to today; locked ones are skipped.
        const from = effects.appliesFrom;
        const byEmp = new Map();
        for (const u of ctx.usage ?? []) {
            if (u.date > ctx.today || (from && u.date < from))
                continue;
            (byEmp.get(u.employeeId) ?? byEmp.set(u.employeeId, []).get(u.employeeId)).push(u.date);
        }
        const events = [...byEmp].map(([employeeId, dates]) => ({ kind: "ROSTER", employeeId, dates }));
        const rc = recomputeFor(events, { tenantId: ctx.tenantId, locks: ctx.locks, lockedDays: ctx.lockedDays });
        const keep = (j) => j.attendanceDate <= ctx.today && (!from || j.attendanceDate >= addDays(from, -1));
        effects.recompute = rc.enqueue.filter(keep).map(j => ({ ...j, reason: "shift" }));
        effects.skippedLocked = rc.skippedLocked.filter(keep).map(j => ({ ...j, reason: "shift" }));
        if (!from) {
            const pastDays = effects.recompute.length;
            warnings.push(warn("PAST_DAYS_CHANGE", ctx.usage
                ? `This changes ${pastDays} past unlocked day(s) that used ${cur.code}. To change only from a date, set "apply from" (creates a new shift version).`
                : `Past unlocked days that used ${cur.code} will change. To change only from a date, set "apply from" (creates a new shift version).`, effects.changedFields.find(f => SHIFT_TIMING_FIELDS.includes(f))));
        }
    }
    if (patch.isActive === true && !cur.isActive)
        warnings.push(warn("REACTIVATED", `${cur.code} can be assigned again`, "isActive"));
    return { ok: errors.length === 0, shift: result, errors, warnings, effects };
}
// ---------- deactivate ----------
/** Rows that use `shiftId` on or after `today` (plans still running, rotation plans whose rotation has a step for
 *  the shift, auto-detect lists, roster rows). */
export function findShiftReferences(shiftId, refs, today) {
    const out = [];
    const rotUses = new Set((refs.rotations ?? [])
        .filter(r => (Array.isArray(r.steps) ? r.steps : Object.values(r.steps)).some(s => s === shiftId && s !== WEEKLY_OFF))
        .map(r => r.id));
    for (const p of refs.plans ?? []) {
        if (p.validTo != null && p.validTo < today)
            continue;
        const base = { employeeId: p.employeeId, refId: p.id ?? null, validFrom: p.validFrom, validTo: p.validTo };
        if (p.shiftId === shiftId)
            out.push({ kind: "PLAN", ...base });
        if (p.rotationId && rotUses.has(p.rotationId))
            out.push({ kind: "ROTATION_PLAN", ...base, refId: p.rotationId });
        if (p.autoDetectShift && p.autoDetectShiftIds?.includes(shiftId))
            out.push({ kind: "AUTO_DETECT_PLAN", ...base });
    }
    for (const r of refs.roster ?? [])
        if (r.shiftId === shiftId && !r.isWeeklyOff && r.date >= today)
            out.push({ kind: "ROSTER", employeeId: r.employeeId, date: r.date });
    return out;
}
/**
 * Plan deactivation (soft delete, spec 15: hidden from pickers, still valid in history). Blocked while a plan, a
 * rotation plan, an auto-detect list or a roster row uses the shift today or later; the blocking rows are returned in
 * effects.blocking so HR can move those people first. Rotations that list the shift but are unused give a warning.
 */
export function deactivateShift(id, ctx) {
    const effects = emptyEffects();
    const cur = ctx.existing.find(s => s.id === id);
    if (!cur)
        return { ok: false, shift: null, errors: [{ code: "NOT_FOUND", message: `No shift ${id}` }], warnings: [], effects };
    const warnings = [], errors = [];
    if (!cur.isActive)
        warnings.push(warn("ALREADY_INACTIVE", `${cur.code} is already inactive`, "isActive"));
    const refs = ctx.references ?? {};
    if (!ctx.references)
        warnings.push(warn("REFERENCES_NOT_CHECKED", "Plans and roster were not supplied; future use was not checked"));
    effects.blocking = findShiftReferences(id, refs, ctx.today);
    if (effects.blocking.length) {
        const people = new Set(effects.blocking.map(b => b.employeeId)).size;
        errors.push({ code: "SHIFT_IN_USE", field: "isActive",
            message: `${cur.code} is still assigned to ${people} employee(s) from today on (${effects.blocking.length} plan or roster row(s)); reassign them first` });
    }
    const usedRot = new Set(effects.blocking.filter(b => b.kind === "ROTATION_PLAN").map(b => b.refId));
    for (const r of refs.rotations ?? [])
        if (!usedRot.has(r.id) && (Array.isArray(r.steps) ? r.steps : Object.values(r.steps)).includes(id))
            warnings.push(warn("ROTATION_LISTS_SHIFT", `Rotation ${r.name ?? r.id} still has a step for ${cur.code}; edit it before assigning that rotation`));
    effects.changedFields = cur.isActive ? ["isActive"] : [];
    return { ok: errors.length === 0, shift: { ...cur, isActive: false }, errors, warnings, effects };
}
/** True when the HH:mm wall-clock pair is a valid shift time (helper for forms). */
export const isShiftTime = (t) => isHHMM(normalizeTime(t) ?? null);
