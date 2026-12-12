/* eslint-disable */
import { addDays, weekday } from "../time.js";
const CODE = {
    PRESENT: "P", HALF_DAY: "HD", ABSENT: "A", MISSED_PUNCH: "MP", WEEKLY_OFF: "WO", HOLIDAY: "H",
    WEEKLY_OFF_WORKED: "WOP", HOLIDAY_WORKED: "HP", ON_LEAVE: "L", ON_DUTY: "OD", WORK_FROM_HOME: "WFH",
    NOT_JOINED: "NJ", SEPARATED: "SEP",
};
const byDate = (days) => [...days].sort((a, b) => a.date.localeCompare(b.date));
/**
 * Period pass (payroll input; does not change AttendanceDay.status). Every Nth mark deducts half a day;
 * early goings count only if countEarlyWithLate. With LEAVE_THEN_LOP each half day comes from the first leave type
 * in leaveOrder with at least 0.5 available (balances are consumed as the pass goes), else LOP.
 */
export function lateMarkDeduction(days, rule = {}) {
    const everyN = rule.everyN ?? 3, countEarly = rule.countEarlyWithLate ?? false;
    const marks = days.filter(d => d.isLate || (countEarly && d.isEarlyOut)).map(d => d.date).sort();
    const triggerDates = everyN > 0 ? marks.filter((_, i) => (i + 1) % everyN === 0) : [];
    const left = { ...(rule.balances ?? {}) };
    const order = rule.deductionOrder === "LEAVE_THEN_LOP" ? (rule.leaveOrder ?? ["CL", "EL"]) : [];
    const leaveDays = {};
    let lopDays = 0;
    const deductions = triggerDates.map((date) => {
        const type = order.find(t => (left[t] ?? 0) >= 0.5);
        if (type) {
            left[type] -= 0.5;
            leaveDays[type] = (leaveDays[type] ?? 0) + 0.5;
            return { date, days: 0.5, from: type };
        }
        lopDays += 0.5;
        return { date, days: 0.5, from: "LOP" };
    });
    const usedLeave = Object.keys(leaveDays).length > 0;
    const deductedFrom = deductions.length === 0 ? "NONE" : !usedLeave ? "LOP" : lopDays > 0 ? "LEAVE_THEN_LOP" : "LEAVE";
    return { markCount: marks.length, deductDays: triggerDates.length * 0.5, triggerDates, deductions, leaveDays, lopDays, deductedFrom };
}
/** Absent for the sandwich test: A, LWP (unpaid full-day leave), an all-unpaid split day; MP only if countsMp. */
function isAbsentForSandwich(d, countsMp) {
    if (d.status === "MISSED_PUNCH")
        return countsMp;
    if (d.status === "ABSENT")
        return true;
    if (d.status === "ON_LEAVE")
        return d.payableValue === 0;
    if (d.status === "HALF_DAY") {
        if (d.firstHalfStatus === "MISSED_PUNCH" || d.secondHalfStatus === "MISSED_PUNCH")
            return countsMp && d.payableValue === 0;
        return d.payableValue === 0;
    }
    return false;
}
/**
 * A run of unworked offs (WO / H) whose neighbours on both sides (consecutive dates) are absent days becomes A with
 * isSandwich=true; the run is one block. Only offs in scope convert (an out-of-scope H inside a WO block stays H).
 * A block at the edge of the list has no neighbour and is left alone: pass the neighbouring days if needed.
 */
export function applySandwichRule(days, opts) {
    const list = byDate(days).map(d => ({ ...d }));
    const isOff = (d) => d.status === "WEEKLY_OFF" || d.status === "HOLIDAY";
    const inScope = (d) => (d.status === "WEEKLY_OFF" && opts.scope !== "H") || (d.status === "HOLIDAY" && opts.scope !== "WO");
    for (let i = 0; i < list.length; i++) {
        if (!isOff(list[i]))
            continue;
        let j = i;
        while (j + 1 < list.length && isOff(list[j + 1]) && list[j + 1].date === addDays(list[j].date, 1))
            j++;
        const before = list[i - 1], after = list[j + 1];
        const touching = before && after && addDays(before.date, 1) === list[i].date && addDays(list[j].date, 1) === after.date;
        if (touching && isAbsentForSandwich(before, opts.countsMp) && isAbsentForSandwich(after, opts.countsMp)) {
            for (let k = i; k <= j; k++) {
                const d = list[k];
                if (!inScope(d))
                    continue;
                Object.assign(d, {
                    status: "ABSENT", statusCode: "A", firstHalfStatus: "ABSENT", secondHalfStatus: "ABSENT",
                    payableValue: 0, lopValue: 1, isSandwich: true, remarks: [...d.remarks, "SANDWICH"],
                });
            }
        }
        i = j;
    }
    return list;
}
const WORKED = ["PRESENT", "HALF_DAY", "ON_DUTY", "WORK_FROM_HOME"];
const WORKING_DAY = ["PRESENT", "HALF_DAY", "ABSENT", "MISSED_PUNCH", "ON_LEAVE", "ON_DUTY", "WORK_FROM_HOME"];
/** Monday of the week containing a "YYYY-MM-DD" date (Assumption in 5.1: weeks run Monday to Sunday). */
export const weekStartOf = (date) => addDays(date, -((weekday(date) + 6) % 7));
/**
 * Adds, per Monday-Sunday week, the worked minutes beyond weeklyLimitMin that daily OT has not already counted,
 * rounded down to otRoundingMin, to the last working day of that week (otKind WORKING_DAY, weeklyOtMinutes set).
 * Counts worked minutes of working days with complete punches (P, HD, OD, WFH); off-day work earns comp-off or
 * off-day OT (5.2) and is left out. Only whole weeks inside `days` are seen: pass the full weeks around a period.
 */
export function weeklyOtPass(days, opts = {}) {
    const list = byDate(days).map(d => ({ ...d }));
    const basis = opts.otBasis ?? "DAILY_WEEKLY_HOURS";
    if (basis !== "DAILY_WEEKLY_HOURS" || opts.otEnabled === false || opts.otEligible === false)
        return { days: list, weeks: [] };
    const limit = opts.weeklyLimitMin ?? 2880, block = opts.otRoundingMin ?? 15, eff = opts.hoursMode === "EFFECTIVE";
    const groups = new Map();
    for (const d of list) {
        const k = weekStartOf(d.date);
        const g = groups.get(k);
        if (g)
            g.push(d);
        else
            groups.set(k, [d]);
    }
    const weeks = [];
    for (const [weekStart, g] of groups) {
        let worked = 0, dailyOt = 0;
        for (const d of g) {
            if (!WORKED.includes(d.status) || d.isMissedPunch)
                continue;
            worked += eff ? d.workedMinutesEffective : d.workedMinutesGross;
            if (d.otKind === "WORKING_DAY")
                dailyOt += d.otMinutes;
        }
        const raw = Math.max(0, worked - limit - dailyOt);
        const extra = block > 0 ? Math.floor(raw / block) * block : raw;
        let target;
        for (let i = g.length - 1; i >= 0 && !target; i--)
            if (WORKING_DAY.includes(g[i].status))
                target = g[i];
        if (extra > 0 && target) {
            target.otMinutes += extra;
            target.otKind = "WORKING_DAY";
            target.weeklyOtMinutes = extra;
            target.remarks = [...target.remarks, `WEEKLY_OT:${extra}`];
        }
        weeks.push({ weekStart, workedMinutes: worked, dailyOtMinutes: dailyOt, weeklyOtMinutes: target ? extra : 0, postedOn: extra > 0 && target ? target.date : null });
    }
    return { days: list, weeks };
}
export function quarterlyOtCapCheck(totalMinutes, capHours = 125) {
    const capMinutes = capHours * 60;
    const status = totalMinutes > capMinutes ? "over" : totalMinutes >= capMinutes * 0.9 ? "warn90" : "ok";
    return {
        status, capMinutes, usedMinutes: totalMinutes, remainingMinutes: Math.max(0, capMinutes - totalMinutes),
        usedPct: capMinutes > 0 ? Math.round((totalMinutes / capMinutes) * 1000) / 10 : 0,
    };
}
// ---------------------------------------------------------------------------------------------------------------
// Lock conversion (Part C 7.4, 4.3)
/**
 * "Lock and apply defaults": unresolved MP becomes A (0), HD (0.5) or P (1). A whole-day MP converts to A, HD
 * (halves P, A) or P. A single MP half on a split day converts to A, or P under "P"; under "HD" it becomes A,
 * matching the payable value computeAttendanceDay previews for that half. isMissedPunch stays true for audit.
 */
export function lockConversion(days, unresolvedMpAtLock) {
    return days.map(d => {
        const mp1 = d.firstHalfStatus === "MISSED_PUNCH", mp2 = d.secondHalfStatus === "MISSED_PUNCH";
        if (!mp1 && !mp2)
            return d;
        const remarks = [...d.remarks, `MP_AT_LOCK:${unresolvedMpAtLock}`];
        if (mp1 && mp2) {
            const [status, h1, h2, pay] = unresolvedMpAtLock === "P" ? ["PRESENT", "PRESENT", "PRESENT", 1]
                : unresolvedMpAtLock === "HD" ? ["HALF_DAY", "PRESENT", "ABSENT", 0.5]
                    : ["ABSENT", "ABSENT", "ABSENT", 0];
            return { ...d, status, statusCode: CODE[status], firstHalfStatus: h1, secondHalfStatus: h2, payableValue: pay, lopValue: 1 - pay, remarks };
        }
        // One MP half: the other half keeps its value (payable of the day minus the MP half's preview value).
        const conv = unresolvedMpAtLock === "P" ? "PRESENT" : "ABSENT";
        const mpPreview = 0.5 * Number(unresolvedMpAtLock === "P");
        const otherPay = d.payableValue - mpPreview;
        const pay = otherPay + (conv === "PRESENT" ? 0.5 : 0);
        const h1 = mp1 ? conv : d.firstHalfStatus, h2 = mp2 ? conv : d.secondHalfStatus;
        return { ...d, status: "HALF_DAY", statusCode: h1 !== h2 ? "HD" : CODE[h1], firstHalfStatus: h1, secondHalfStatus: h2, payableValue: pay, lopValue: 1 - pay, remarks };
    });
}
const WORKED_HALF = ["PRESENT", "ON_DUTY", "WORK_FROM_HOME"];
export function summarisePeriod(days, opts = {}) {
    const countsByCode = {};
    let payable = 0, lop = 0, worked = 0, otW = 0, otO = 0, comp = 0, mp = 0, sandwich = 0, late = 0, early = 0, employed = 0;
    for (const d of days) {
        countsByCode[d.statusCode] = (countsByCode[d.statusCode] ?? 0) + 1;
        payable += d.payableValue;
        lop += d.lopValue;
        comp += d.compOffDays;
        if (d.status !== "NOT_JOINED" && d.status !== "SEPARATED")
            employed++;
        if (d.status === "WEEKLY_OFF_WORKED" || d.status === "HOLIDAY_WORKED")
            worked += 1;
        else
            worked += (WORKED_HALF.includes(d.firstHalfStatus) ? 0.5 : 0) + (WORKED_HALF.includes(d.secondHalfStatus) ? 0.5 : 0);
        if (d.otKind === "WORKING_DAY")
            otW += d.otMinutes;
        else if (d.otKind === "OFF_DAY")
            otO += d.otMinutes;
        if (d.isMissedPunch && (d.firstHalfStatus === "MISSED_PUNCH" || d.secondHalfStatus === "MISSED_PUNCH"))
            mp++;
        if (d.isSandwich)
            sandwich++;
        if (d.isLate)
            late++;
        if (d.isEarlyOut)
            early++;
    }
    const lateRes = opts.late ? lateMarkDeduction(days, opts.late) : null;
    const adj = opts.adjustmentDays ?? 0, lateLop = lateRes?.lopDays ?? 0;
    return {
        daysInPeriod: days.length, employedDays: employed, payableDays: payable, lopDays: lop, daysWorked: worked,
        otWorkingDayMinutes: otW, otOffDayMinutes: otO, compOffCredited: comp, countsByCode, openMissedPunch: mp,
        sandwichDays: sandwich, lateCount: late, earlyOutCount: early,
        lateDeductionDays: lateRes?.deductDays ?? 0, lateDeductedFrom: lateRes?.deductedFrom ?? "NONE",
        lateLeaveDays: lateRes?.leaveDays ?? {}, adjustmentDays: adj,
        netPayableDays: payable - lateLop + adj, netLopDays: lop + lateLop,
    };
}
