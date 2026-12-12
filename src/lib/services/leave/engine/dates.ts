// Calendar-date helpers for leave. Every leave date is an ISO "YYYY-MM-DD"
// string in IST wall-clock terms; Prisma @db.Date values arrive as UTC
// midnight Date objects and are converted with toISO(). No time zones here.

export type ISODate = string;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function isISODate(s: unknown): s is ISODate {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Prisma @db.Date (UTC midnight) or any Date -> "YYYY-MM-DD" (UTC calendar date). */
export function toISO(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" -> Date at UTC midnight, the form Prisma stores in @db.Date. */
export function fromISO(s: ISODate): Date {
  return new Date(s + "T00:00:00.000Z");
}

/** Today's calendar date in India (Asia/Kolkata, UTC+05:30, no DST). */
export function todayIST(now: Date = new Date()): ISODate {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

export function addDays(s: ISODate, n: number): ISODate {
  const d = fromISO(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toISO(d);
}

export function addMonths(s: ISODate, n: number): ISODate {
  const [y, m, d] = s.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return toISO(target);
}

/** b - a in whole days. */
export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((fromISO(b).getTime() - fromISO(a).getTime()) / 86_400_000);
}

export function eachDay(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 0 = Sunday … 6 = Saturday */
export function weekday(s: ISODate): number {
  return fromISO(s).getUTCDay();
}

export function maxDate(a: ISODate, b: ISODate): ISODate {
  return a > b ? a : b;
}
export function minDate(a: ISODate, b: ISODate): ISODate {
  return a < b ? a : b;
}

export function startOfMonth(s: ISODate): ISODate {
  return s.slice(0, 8) + "01";
}
export function endOfMonth(s: ISODate): ISODate {
  const [y, m] = s.split("-").map(Number);
  return toISO(new Date(Date.UTC(y, m, 0)));
}

/** The leave year a date belongs to, labelled by the calendar year it starts in. */
export function leaveYearOf(s: ISODate, startMonth: number): number {
  const [y, m] = s.split("-").map(Number);
  if (startMonth <= 1) return y;
  return m >= startMonth ? y : y - 1;
}

export function leaveYearRange(year: number, startMonth: number): { start: ISODate; end: ISODate } {
  const sm = Math.max(1, startMonth);
  const start = `${year}-${String(sm).padStart(2, "0")}-01`;
  const end = addDays(addMonths(start, 12), -1);
  return { start, end };
}

/** "2026" for Jan-Dec, "2026-27" for Apr-Mar. */
export function leaveYearLabel(year: number, startMonth: number): string {
  return startMonth <= 1 ? String(year) : `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

// ── Display (ui-guide §11) ──────────────────────────────────────────────

/** "10 Dec 2026" */
export function fmtDate(s: ISODate): string {
  const [y, m, d] = s.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
/** "10 Dec" */
export function fmtDayMonth(s: ISODate): string {
  const [, m, d] = s.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
/** "Wed, 10 Dec" */
export function fmtWeekday(s: ISODate): string {
  return `${DAYS[weekday(s)]}, ${fmtDayMonth(s)}`;
}
export function weekdayShort(s: ISODate): string {
  return DAYS[weekday(s)];
}
export function monthName(m: number): string {
  return MONTHS[m - 1];
}
/** DD/MM/YYYY for forms and exports */
export function fmtDMY(s: ISODate): string {
  const [y, m, d] = s.split("-");
  return `${d}/${m}/${y}`;
}
/** "11–12 Dec", "30 Dec – 2 Jan 2027", "11 Dec" */
export function fmtRange(from: ISODate, to: ISODate, withYear = false): string {
  if (from === to) return withYear ? fmtDate(from) : fmtDayMonth(from);
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  if (fy === ty && fm === tm) return `${fd}–${td} ${MONTHS[tm - 1]}${withYear ? " " + ty : ""}`;
  if (fy === ty) return `${fd} ${MONTHS[fm - 1]} – ${td} ${MONTHS[tm - 1]}${withYear ? " " + ty : ""}`;
  return `${fmtDate(from)} – ${fmtDate(to)}`;
}

/** 1 -> "1 day", 0.5 -> "½ day", 2.5 -> "2.5 days" */
export function fmtDays(n: number): string {
  if (n === 0.5) return "½ day";
  const v = Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  return `${v} ${Math.abs(n) === 1 ? "day" : "days"}`;
}

/** Number shown on chips: 11.5, 4, 0 */
export function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

/** Round down to the nearest half day. */
export function floorHalf(n: number): number {
  return Math.floor(n * 2 + 1e-9) / 2;
}
export function roundHalf(n: number): number {
  return Math.round(n * 2) / 2;
}
