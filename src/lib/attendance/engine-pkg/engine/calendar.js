/* eslint-disable */
// Weekly offs, holidays by branch state, day type and locked periods (attendance-integration.md Part C 1.3, 1.4,
// 4.1, 7.4). Pure functions over plain data; dates are "yyyy-MM-dd".
/** Rules from Part C 1.3. */
export const WEEKLY_OFF_RULES = {
    EVERY_SUNDAY: { weekdays: [0] },
    SUNDAY_2ND_4TH_SATURDAY: { weekdays: [0], nthWeekdays: [{ weekday: 6, nth: [2, 4] }] },
    SUNDAY_1ST_3RD_5TH_SATURDAY: { weekdays: [0], nthWeekdays: [{ weekday: 6, nth: [1, 3, 5] }] },
    NONE: {},
};
/** Any weekday set, e.g. weekdaySet(2) = every Tuesday (a shop open on Sunday). */
export const weekdaySet = (...days) => ({ weekdays: days });
const ymd = (date) => ({ y: +date.slice(0, 4), m: +date.slice(5, 7), d: +date.slice(8, 10) });
const dow = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** True when `date` is a weekly off under the pattern's rule (Part C 1.3). */
export function isWeeklyOffByPattern(p, date) {
    const rule = "rule" in p ? p.rule : p;
    const wd = dow(date);
    if (rule.weekdays?.includes(wd))
        return true;
    if (!rule.nthWeekdays?.length)
        return false;
    const { y, m, d } = ymd(date);
    const nth = Math.ceil(d / 7), last = d + 7 > daysInMonth(y, m);
    return rule.nthWeekdays.some(r => r.weekday === wd && (r.nth.includes(nth) || (last && r.nth.includes(-1))));
}
// ---------- holidays by state (Part C 1.4) ----------
/** Indian states and union territories, ISO 3166-2:IN two-letter codes (the `State.code` seed, e.g. MH). */
export const INDIAN_STATE_CODES = {
    AN: "Andaman and Nicobar Islands", AP: "Andhra Pradesh", AR: "Arunachal Pradesh", AS: "Assam", BR: "Bihar",
    CH: "Chandigarh", CG: "Chhattisgarh", DH: "Dadra and Nagar Haveli and Daman and Diu", DL: "Delhi", GA: "Goa",
    GJ: "Gujarat", HR: "Haryana", HP: "Himachal Pradesh", JK: "Jammu and Kashmir", JH: "Jharkhand", KA: "Karnataka",
    KL: "Kerala", LA: "Ladakh", LD: "Lakshadweep", MP: "Madhya Pradesh", MH: "Maharashtra", MN: "Manipur",
    ML: "Meghalaya", MZ: "Mizoram", NL: "Nagaland", OD: "Odisha", PY: "Puducherry", PB: "Punjab", RJ: "Rajasthan",
    SK: "Sikkim", TN: "Tamil Nadu", TS: "Telangana", TR: "Tripura", UP: "Uttar Pradesh", UK: "Uttarakhand",
    WB: "West Bengal",
};
const STATE_ALIASES = { CT: "CG", OR: "OD", TG: "TS", UT: "UK", DN: "DH", DD: "DH" };
/** Upper-cases and maps older ISO codes (CT, OR, TG, UT, DN, DD) to the current ones. */
export const normalizeStateCode = (code) => {
    const c = code.trim().toUpperCase();
    return STATE_ALIASES[c] ?? c;
};
/** Index holidays by date once per batch. */
export function buildHolidayIndex(holidays) {
    const idx = new Map();
    for (const h of holidays) {
        const e = h.stateCodes === "ALL" ? h : { ...h, stateCodes: h.stateCodes.map(normalizeStateCode) };
        const list = idx.get(h.date);
        if (list)
            list.push(e);
        else
            idx.set(h.date, [e]);
    }
    return idx;
}
/** The holiday on `date` for an employee whose branch is in `stateCode`, or null. */
export function holidayFor(holidays, date, stateCode) {
    const list = Array.isArray(holidays) ? holidays.filter(h => h.date === date) : holidays.get(date) ?? [];
    const sc = stateCode ? normalizeStateCode(stateCode) : null;
    for (const h of list)
        if (h.stateCodes === "ALL" || (sc !== null && h.stateCodes.includes(sc)))
            return h;
    return null;
}
export function resolveDayType(holiday, isWeeklyOff) {
    if (holiday)
        return { dayType: "HOLIDAY", holidayId: holiday.id };
    return { dayType: isWeeklyOff ? "WEEKLY_OFF" : "WORKING", holidayId: null };
}
export function isDateLocked(date, locks) {
    return !!locks?.some(l => (l.status ?? "LOCKED") === "LOCKED" && l.periodStart <= date && date <= l.periodEnd);
}
