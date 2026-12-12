/* eslint-disable */
import { addDays, dateRange } from "../time.js";
import { buildHolidayIndex, holidayFor, isDateLocked, } from "./calendar.js";
import { recomputeFor } from "./triggers.js";
import { instanceBounds, planOn, resolveShift, toShiftRule, WEEKLY_OFF, } from "./shifts.js";
const toMap = (x) => x instanceof Map ? x : new Map((x ?? []).map(v => [v.id, v]));
const key = (employeeId, date) => `${employeeId}|${date}`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (d) => ISO.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
/** Roster rows a plan gives for an employee on each date of [from, to], without touching anything. */
function planRow(emp, date, ctx) {
    const r = resolveShift({ employeeId: emp.employeeId, date, plans: emp.plans }, ctx);
    if (r.isWeeklyOff)
        return { row: { employeeId: emp.employeeId, date, shiftId: null, isWeeklyOff: true, source: "PLAN" } };
    if (r.shift)
        return { row: { employeeId: emp.employeeId, date, shiftId: r.shift.id, isWeeklyOff: false, source: "PLAN" }, shiftId: r.shift.id };
    if (!r.plan)
        return { row: null, issue: "NO_PLAN" };
    return { row: null, issue: "UNKNOWN_SHIFT", shiftId: r.plan.shiftId ?? r.plan.rotationId ?? undefined };
}
/**
 * Build PLAN rows for every employee and date from the standing plan (fixed shift + weekly-off pattern, or rotation
 * steps). MANUAL and CSV rows are never overwritten; locked dates are not touched; dates outside employment are
 * skipped. Auto-detect plans get their plan shift (detection happens at compute time from punches).
 */
export function generateRoster(input) {
    const shifts = toMap(input.shifts);
    const ctx = { shifts, rotations: toMap(input.rotations), patterns: toMap(input.weeklyOffPatterns) };
    const existing = new Map();
    for (const r of input.existingRoster ?? [])
        existing.set(key(r.employeeId, r.date), r);
    const hIdx = input.holidays?.length ? buildHolidayIndex(input.holidays) : null;
    const out = { upserts: [], deletes: [], preserved: [], unchanged: 0, skippedLocked: 0, holidays: [], warnings: [], changed: [] };
    const dates = dateRange(input.from, input.to);
    const lockedDates = new Set(dates.filter(d => isDateLocked(d, input.locks)));
    for (const emp of input.employees) {
        const seen = new Set();
        const changedDates = [];
        const note = (code, date, shiftId, message) => {
            const k = `${code}|${shiftId ?? ""}`;
            if (seen.has(k))
                return;
            seen.add(k);
            out.warnings.push({ code, employeeId: emp.employeeId, date, shiftId: shiftId ?? null, message });
        };
        for (const date of dates) {
            if ((emp.dateOfJoining && date < emp.dateOfJoining) || (emp.lastWorkingDay && date > emp.lastWorkingDay))
                continue;
            if (hIdx) {
                const h = holidayFor(hIdx, date, emp.stateCode);
                if (h)
                    out.holidays.push({ employeeId: emp.employeeId, date, holidayId: h.id, name: h.name });
            }
            const cur = existing.get(key(emp.employeeId, date));
            if (lockedDates.has(date)) {
                out.skippedLocked++;
                continue;
            }
            if (cur && cur.source && cur.source !== "PLAN") {
                out.preserved.push(cur);
                continue;
            }
            const { row, issue, shiftId } = planRow(emp, date, ctx);
            if (issue === "NO_PLAN")
                note("NO_PLAN", date, null, `No shift plan from ${date}: the day is computed against no shift until one is assigned`);
            else if (issue === "UNKNOWN_SHIFT")
                note("UNKNOWN_SHIFT", date, shiftId, `The plan's shift or rotation ${shiftId ?? ""} was not found`);
            if (row?.shiftId && shifts.get(row.shiftId)?.isActive === false)
                note("INACTIVE_SHIFT", date, row.shiftId, `The plan assigns inactive shift ${shifts.get(row.shiftId).code}`);
            if (!row) {
                if (cur) {
                    out.deletes.push(cur);
                    changedDates.push(date);
                }
                continue;
            }
            if (input.assignedBy !== undefined)
                row.assignedBy = input.assignedBy;
            if (cur && cur.shiftId === row.shiftId && cur.isWeeklyOff === row.isWeeklyOff) {
                out.unchanged++;
                continue;
            }
            out.upserts.push(row);
            changedDates.push(date);
        }
        if (changedDates.length)
            out.changed.push({ kind: "ROSTER", employeeId: emp.employeeId, dates: changedDates });
    }
    return out;
}
/**
 * Apply grid edits (source MANUAL). HR may edit anyone; a manager only their team and only when the policy allows.
 * No edit goes into a locked date; inactive or unknown shifts are refused (Part C 1.1 "inactive shifts cannot be
 * assigned"). Returns the rows to write, the rejected edits with reasons, the recompute jobs and the warnings.
 */
export function applyRosterEdits(edits, existing, ctx) {
    const shifts = toMap(ctx.shifts);
    const team = new Set(ctx.actor.teamEmployeeIds ?? []);
    const cur = new Map(existing.map(r => [key(r.employeeId, r.date), r]));
    const res = { ok: true, upserts: [], deletes: [], rejected: [], recompute: [], skippedLocked: [], warnings: [] };
    const firstIndex = new Map();
    const applied = [];
    edits.forEach((edit, index) => {
        const errors = [];
        const e = (code, message) => errors.push({ code, employeeId: edit.employeeId, date: edit.date, shiftId: edit.shiftId ?? null, message });
        if (!isRealDate(edit.date))
            e("BAD_DATE", `${edit.date} is not a date (yyyy-MM-dd)`);
        if (ctx.actor.role === "MANAGER") {
            if (ctx.managerEditAllowed === false)
                e("MANAGER_EDIT_DISABLED", "Managers cannot edit the roster under this policy");
            else if (!team.has(edit.employeeId))
                e("NOT_IN_TEAM", "You can edit the roster of your own team only");
        }
        const k = key(edit.employeeId, edit.date);
        if (isRealDate(edit.date) && (isDateLocked(edit.date, ctx.locks) || ctx.lockedDays?.has(k)))
            e("LOCKED_DATE", `${edit.date} is in a locked attendance period`);
        const off = !edit.clear && (edit.isWeeklyOff === true || !edit.shiftId);
        if (!edit.clear && !off) {
            const s = shifts.get(edit.shiftId);
            if (!s)
                e("UNKNOWN_SHIFT", `Shift ${edit.shiftId} does not exist`);
            else if (!s.isActive)
                e("INACTIVE_SHIFT", `Shift ${s.code} is inactive and cannot be assigned`);
        }
        if (firstIndex.has(k))
            e("DUPLICATE_EDIT", `Edit ${firstIndex.get(k) + 1} already changes this cell`);
        else
            firstIndex.set(k, index);
        if (errors.length)
            res.rejected.push({ index, edit, errors });
        else
            applied.push({ index, edit });
    });
    res.ok = res.rejected.length === 0;
    if (ctx.atomic && !res.ok)
        return res;
    const byEmp = new Map();
    for (const { edit } of applied) {
        const k = key(edit.employeeId, edit.date);
        if (edit.clear) {
            const old = cur.get(k);
            if (old) {
                res.deletes.push(old);
                cur.delete(k);
            }
            else
                continue;
        }
        else {
            const off = edit.isWeeklyOff === true || !edit.shiftId;
            const row = { employeeId: edit.employeeId, date: edit.date, shiftId: off ? null : edit.shiftId, isWeeklyOff: off, source: "MANUAL", assignedBy: ctx.actor.userId };
            res.upserts.push(row);
            cur.set(k, row);
        }
        (byEmp.get(edit.employeeId) ?? byEmp.set(edit.employeeId, []).get(edit.employeeId)).push(edit.date);
    }
    const rc = recomputeFor([...byEmp].map(([employeeId, dates]) => ({ kind: "ROSTER", employeeId, dates })), { tenantId: ctx.tenantId, locks: ctx.locks, lockedDays: ctx.lockedDays });
    res.recompute = rc.enqueue;
    res.skippedLocked = rc.skippedLocked;
    const touched = new Set(byEmp.keys());
    res.warnings = rosterWarnings([...cur.values()].filter(r => touched.has(r.employeeId)), shifts, ctx.people ?? [], ctx.warningOptions);
    return res;
}
/** "Copy last week" (spec 5.1): edits that repeat [sourceFrom, sourceTo] from targetFrom on, for applyRosterEdits. */
export function copyRosterEdits(rows, sourceFrom, sourceTo, targetFrom, employeeIds) {
    const only = employeeIds ? new Set(employeeIds) : null;
    const offset = Math.round((Date.parse(`${targetFrom}T00:00:00Z`) - Date.parse(`${sourceFrom}T00:00:00Z`)) / 86400000);
    return rows
        .filter(r => r.date >= sourceFrom && r.date <= sourceTo && (!only || only.has(r.employeeId)))
        .sort((a, b) => a.employeeId.localeCompare(b.employeeId) || a.date.localeCompare(b.date))
        .map(r => ({ employeeId: r.employeeId, date: addDays(r.date, offset), shiftId: r.isWeeklyOff ? null : r.shiftId, isWeeklyOff: r.isWeeklyOff || !r.shiftId }));
}
const hm = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
/** True when the shift's hours on its start date overlap the night window (crossing midnight included). */
export function isNightShift(s, nightStart = "20:00", nightEnd = "06:00") {
    const rule = toShiftRule(s);
    const st = hm(rule.start), en = hm(rule.end) + (rule.crossesMidnight ? 1440 : 0);
    const ns = hm(nightStart), ne = hm(nightEnd);
    const windows = ns > ne
        ? [[ns - 1440, ne], [ns, ne + 1440], [ns + 1440, ne + 2880]]
        : [[ns, ne], [ns + 1440, ne + 1440]];
    return windows.some(([a, b]) => st < b && a < en);
}
/**
 * Roster warnings, never blocks (Part C 1.3, spec 5.1): no weekly off in 7 days, less than minRestHours between two
 * shifts, a night shift for someone flagged as needing consent, an inactive or unknown shift assigned. A date with no
 * row breaks a working run (nothing is assigned, so nothing is worked).
 */
export function rosterWarnings(rows, shifts, people, opts = {}) {
    const sm = toMap(shifts);
    const pm = people instanceof Map ? people : new Map(people.map(p => [p.employeeId, p]));
    const minRest = (opts.minRestHours ?? 11) * 60, maxRun = opts.maxConsecutiveWorkDays ?? 6;
    const out = [];
    const byEmp = new Map();
    for (const r of rows)
        (byEmp.get(r.employeeId) ?? byEmp.set(r.employeeId, []).get(r.employeeId)).push(r);
    for (const [employeeId, list] of byEmp) {
        list.sort((a, b) => a.date.localeCompare(b.date));
        const person = pm.get(employeeId);
        const working = (r) => !r.isWeeklyOff && !!r.shiftId;
        // Per-row checks.
        for (const r of list) {
            if (!working(r))
                continue;
            const s = sm.get(r.shiftId);
            if (!s) {
                out.push({ code: "UNKNOWN_SHIFT", employeeId, date: r.date, shiftId: r.shiftId, message: `Shift ${r.shiftId} does not exist` });
                continue;
            }
            if (!s.isActive)
                out.push({ code: "INACTIVE_SHIFT", employeeId, date: r.date, shiftId: s.id, message: `${s.code} is inactive` });
            if (person?.nightWorkConsentRequired && isNightShift(s, opts.nightStart, opts.nightEnd))
                out.push({ code: "NIGHT_WORK_CONSENT", employeeId, date: r.date, shiftId: s.id,
                    message: `${s.code} is a night shift and this employee needs consent for night work` });
        }
        // Runs of working days without a weekly off.
        let runStart = null, runEnd = null, runLen = 0;
        const flush = () => {
            if (runStart && runLen > maxRun)
                out.push({ code: "NO_WEEKLY_OFF_7_DAYS", employeeId, date: runStart, toDate: runEnd,
                    message: `${runLen} days in a row without a weekly off (${runStart} to ${runEnd})` });
            runStart = runEnd = null;
            runLen = 0;
        };
        for (const r of list) {
            if (!working(r)) {
                flush();
                continue;
            }
            if (runEnd && addDays(runEnd, 1) !== r.date)
                flush();
            if (!runStart)
                runStart = r.date;
            runEnd = r.date;
            runLen++;
        }
        flush();
        // Rest between consecutive shifts.
        for (let i = 1; i < list.length; i++) {
            const a = list[i - 1], b = list[i];
            if (!working(a) || !working(b) || addDays(a.date, 1) !== b.date)
                continue;
            const sa = sm.get(a.shiftId), sb = sm.get(b.shiftId);
            if (!sa || !sb)
                continue;
            const rest = instanceBounds(toShiftRule(sb), b.date).start - instanceBounds(toShiftRule(sa), a.date).end;
            if (rest < minRest)
                out.push({ code: "SHORT_REST", employeeId, date: a.date, toDate: b.date, shiftId: sb.id,
                    message: `Only ${Math.floor(rest / 60)}h ${String(Math.max(rest, 0) % 60).padStart(2, "0")}m between ${sa.code} on ${a.date} and ${sb.code} on ${b.date} (minimum ${minRest / 60}h)` });
        }
    }
    return out;
}
/**
 * One shift or rotation to many employees from a date (spec 5.1 "Assign a shift, a rotation pattern or a weekly off
 * to selected rows"). Effective dating per spec 15: the plan in force on `from` is closed the day before; plans that
 * start inside the new span are superseded; a plan starting after an explicit `to` is kept. `from` in a locked
 * period is refused (a row used by a locked period is never edited).
 */
export function bulkAssignPlan(input, existingPlans, ctx) {
    const shifts = toMap(ctx.shifts), rotations = toMap(ctx.rotations);
    const res = { ok: true, errors: [], warnings: [], plans: [], closed: [], superseded: [], regenerateFrom: input.from };
    const err = (code, message) => res.errors.push({ code, date: input.from, message });
    if (!isRealDate(input.from))
        err("BAD_DATE", `${input.from} is not a date (yyyy-MM-dd)`);
    if (input.to != null && (!isRealDate(input.to) || input.to < input.from))
        err("BAD_DATE", "The end date must be on or after the start date");
    if (isRealDate(input.from) && isDateLocked(input.from, ctx.locks))
        err("LOCKED_DATE", `${input.from} is in a locked attendance period`);
    if (!!input.shiftId === !!input.rotationId)
        err("SHIFT_OR_ROTATION", "Pick either one shift or one rotation");
    if (input.shiftId) {
        const s = shifts.get(input.shiftId);
        if (!s)
            err("UNKNOWN_SHIFT", `Shift ${input.shiftId} does not exist`);
        else if (!s.isActive)
            err("INACTIVE_SHIFT", `Shift ${s.code} is inactive and cannot be assigned`);
    }
    if (input.rotationId) {
        const rot = rotations.get(input.rotationId);
        if (!rot)
            err("UNKNOWN_ROTATION", `Rotation ${input.rotationId} does not exist`);
        else {
            const steps = Array.isArray(rot.steps) ? rot.steps : Object.values(rot.steps);
            for (const st of new Set(steps)) {
                if (st === WEEKLY_OFF)
                    continue;
                const s = shifts.get(st);
                if (!s)
                    err("UNKNOWN_SHIFT", `Rotation ${rot.name ?? rot.id} uses unknown shift ${st}`);
                else if (!s.isActive)
                    err("INACTIVE_SHIFT", `Rotation ${rot.name ?? rot.id} uses inactive shift ${s.code}`);
            }
            if (!steps.includes(WEEKLY_OFF))
                res.warnings.push({ code: "ROTATION_NO_WEEKLY_OFF", message: `Rotation ${rot.name ?? rot.id} has no weekly-off step` });
        }
    }
    for (const id of input.autoDetectShiftIds ?? [])
        if (!shifts.get(id)?.isActive)
            err("INACTIVE_SHIFT", `Auto-detect shift ${id} is unknown or inactive`);
    const dupes = input.employeeIds.filter((e, i, a) => a.indexOf(e) !== i);
    if (dupes.length)
        res.warnings.push({ code: "DUPLICATE_EMPLOYEE", message: `Listed more than once: ${[...new Set(dupes)].join(", ")}` });
    if (res.errors.length) {
        res.ok = false;
        return res;
    }
    const to = input.to ?? null;
    for (const employeeId of new Set(input.employeeIds)) {
        const own = existingPlans.filter(p => p.employeeId === employeeId).sort((a, b) => a.validFrom.localeCompare(b.validFrom));
        const prev = planOn(own.filter(p => p.validFrom < input.from), input.from);
        const end = to;
        for (const p of own) {
            if (p.validFrom < input.from)
                continue;
            if (to == null || p.validFrom <= to) {
                // Starts inside the new span. If it runs past an explicit end, it is trimmed to start after it instead.
                if (to != null && (p.validTo == null || p.validTo > to)) {
                    res.warnings.push({ code: "LATER_PLAN_TRIMMED", employeeId, date: p.validFrom, message: `Plan from ${p.validFrom} now starts ${addDays(to, 1)}` });
                    res.closed.push({ ...p, validFrom: addDays(to, 1) });
                }
                else
                    res.superseded.push(p);
            }
        }
        if (prev) {
            if (to != null && (prev.validTo == null || prev.validTo > to)) {
                // The new plan sits inside the current one: close it and resume it after `to`.
                res.warnings.push({ code: "PLAN_RESUMES_AFTER", employeeId, date: addDays(to, 1), message: `The current plan resumes on ${addDays(to, 1)}` });
                const { id: _id, ...rest } = prev;
                res.plans.push({ ...rest, validFrom: addDays(to, 1) });
            }
            res.closed.push({ ...prev, validTo: addDays(input.from, -1) });
        }
        res.plans.push({
            employeeId, validFrom: input.from, validTo: end,
            shiftId: input.shiftId ?? null, rotationId: input.rotationId ?? null,
            rotationStartDate: input.rotationId ? input.rotationStartDate ?? input.from : null,
            weeklyOffPatternId: input.weeklyOffPatternId !== undefined ? input.weeklyOffPatternId : prev?.weeklyOffPatternId ?? null,
            autoDetectShift: input.autoDetectShift ?? false,
            ...(input.autoDetectShiftIds ? { autoDetectShiftIds: [...input.autoDetectShiftIds] } : {}),
        });
    }
    return res;
}
