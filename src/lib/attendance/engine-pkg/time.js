/* eslint-disable */
// Wall-clock helpers shared by intake, mobile punch and the engine.
// Canonical wall clock = "yyyy-MM-dd HH:mm:ss" (zero padded, no zone). Devices run on IST (no DST).
/** "yyyy-MM-dd HH:mm:ss" (also 'T', no seconds, dd-MM-yyyy, dd/MM/yyyy) -> canonical, or null if not a real time. */
export function parseLocal(s) {
    const t = s.trim().replace(/\s+/g, " ");
    let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    let y, mo, d, h, mi, se;
    if (m)
        [, y, mo, d, h, mi, se] = m;
    else {
        m = t.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
        if (!m)
            return null;
        [, d, mo, y, h, mi, se] = m;
    }
    const p = (x) => (x ?? "0").padStart(2, "0");
    const out = `${y}-${p(mo)}-${p(d)} ${p(h)}:${p(mi)}:${p(se)}`;
    const dt = new Date(out.replace(" ", "T") + "Z");
    if (isNaN(dt.getTime()) || dt.toISOString().slice(0, 19).replace("T", " ") !== out)
        return null; // rejects Feb 30
    return out;
}
/** Wall clock -> Date with the same UTC components (for @db.Timestamp columns). */
export function wallToDate(local) {
    return new Date(local.replace(" ", "T") + "Z");
}
/** Date whose UTC components hold a wall clock -> canonical string. */
export function dateToWall(d) {
    return d.toISOString().slice(0, 19).replace("T", " ");
}
function tzOffsetMin(utcMs, tz) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
    return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs) / 60000);
}
/** Wall clock in an IANA zone -> real instant (for @db.Timestamptz columns). */
export function localToUtc(local, tz = "Asia/Kolkata") {
    const guess = wallToDate(local).getTime();
    const first = guess - tzOffsetMin(guess, tz) * 60000;
    return new Date(guess - tzOffsetMin(first, tz) * 60000);
}
/** Real instant -> canonical wall clock in an IANA zone (mobile punchLocal = IST wall clock of clientAt). */
export function wallClockIn(instant, tz = "Asia/Kolkata") {
    const ms = Math.floor(instant.getTime() / 1000) * 1000;
    return new Date(ms + tzOffsetMin(ms, tz) * 60000).toISOString().slice(0, 19).replace("T", " ");
}
/** "yyyy-MM-dd" of a canonical wall clock. */
export const datePart = (local) => local.slice(0, 10);
/** Add days to a "yyyy-MM-dd" date. */
export function addDays(isoDate, n) {
    return new Date(Date.parse(`${isoDate}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}
/** Inclusive list of "yyyy-MM-dd" dates from..to. */
export function dateRange(from, to) {
    const out = [];
    for (let d = from; d <= to; d = addDays(d, 1))
        out.push(d);
    return out;
}
/** 0 = Sunday .. 6 = Saturday for a "yyyy-MM-dd" date. */
export const weekday = (isoDate) => new Date(`${isoDate}T00:00:00Z`).getUTCDay();
