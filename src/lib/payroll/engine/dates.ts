// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/** Date helpers. All dates are ISO strings (YYYY-MM-DD); months are YYYY-MM. No time zones. */

export type IsoDate = string;
export type IsoMonth = string;

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

export function parseDate(s: IsoDate): Ymd {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) throw new RangeError(`Bad date: ${s}`);
  return { y: +m[1], m: +m[2], d: +m[3] };
}

export function parseMonth(s: IsoMonth): { y: number; m: number } {
  const m = /^(\d{4})-(\d{2})/.exec(s);
  if (!m) throw new RangeError(`Bad month: ${s}`);
  const out = { y: +m[1], m: +m[2] };
  if (out.m < 1 || out.m > 12) throw new RangeError(`Bad month: ${s}`);
  return out;
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function fmtDate(y: number, m: number, d: number): IsoDate {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

export function fmtMonth(y: number, m: number): IsoMonth {
  return `${y}-${pad2(m)}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function monthStart(month: IsoMonth): IsoDate {
  const { y, m } = parseMonth(month);
  return fmtDate(y, m, 1);
}

export function monthEnd(month: IsoMonth): IsoDate {
  const { y, m } = parseMonth(month);
  return fmtDate(y, m, daysInMonth(y, m));
}

/** Day number since epoch (UTC), for differences. */
export function dayNumber(s: IsoDate): number {
  const { y, m, d } = parseDate(s);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

export function fromDayNumber(n: number): IsoDate {
  const dt = new Date(n * 86400000);
  return fmtDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(s: IsoDate, n: number): IsoDate {
  return fromDayNumber(dayNumber(s) + n);
}

/** Inclusive day count between two dates (0 if end < start). */
export function daysInclusive(start: IsoDate, end: IsoDate): number {
  return Math.max(0, dayNumber(end) - dayNumber(start) + 1);
}

export function maxDate(a: IsoDate, b: IsoDate): IsoDate {
  return a >= b ? a : b;
}

export function minDate(a: IsoDate, b: IsoDate): IsoDate {
  return a <= b ? a : b;
}

export function addMonths(month: IsoMonth, n: number): IsoMonth {
  const { y, m } = parseMonth(month);
  const idx = y * 12 + (m - 1) + n;
  return fmtMonth(Math.floor(idx / 12), (idx % 12) + 1);
}

/** Age in completed years on a date. */
export function ageOn(dob: IsoDate, on: IsoDate): number {
  const b = parseDate(dob);
  const d = parseDate(on);
  return d.y - b.y - (d.m < b.m || (d.m === b.m && d.d < b.d) ? 1 : 0);
}

/** Financial-year month index: April = 1 ... March = 12. */
export function fyMonthIndex(month: IsoMonth): number {
  const { m } = parseMonth(month);
  return ((m - 4 + 12) % 12) + 1;
}

/** Financial year label of a month, e.g. 2026-11 -> "2026-27". */
export function financialYear(month: IsoMonth): string {
  const { y, m } = parseMonth(month);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${pad2((start + 1) % 100)}`;
}

/** First month of the financial year containing `month`. */
export function fyStartMonth(month: IsoMonth): IsoMonth {
  const { y, m } = parseMonth(month);
  return fmtMonth(m >= 4 ? y : y - 1, 4);
}

/**
 * Completed service from date of joining to last working day, both inclusive,
 * as years, months and days.
 */
export function serviceYmd(doj: IsoDate, lwd: IsoDate): { years: number; months: number; days: number } {
  const a = parseDate(doj);
  const e = parseDate(addDays(lwd, 1));
  let years = e.y - a.y;
  let months = e.m - a.m;
  let days = e.d - a.d;
  if (days < 0) {
    months -= 1;
    const pm = e.m > 1 ? { y: e.y, m: e.m - 1 } : { y: e.y - 1, m: 12 };
    days += daysInMonth(pm.y, pm.m);
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days };
}

/** Half-year (ESI contribution period / half-yearly PT) containing a month: Apr-Sep or Oct-Mar. */
export function halfYearOf(month: IsoMonth): { start: IsoMonth; end: IsoMonth; label: 'H1' | 'H2' } {
  const { y, m } = parseMonth(month);
  if (m >= 4 && m <= 9) return { start: fmtMonth(y, 4), end: fmtMonth(y, 9), label: 'H1' };
  const sy = m >= 10 ? y : y - 1;
  return { start: fmtMonth(sy, 10), end: fmtMonth(sy + 1, 3), label: 'H2' };
}

/** Quarter of the financial year (1-4) for a month. */
export function fyQuarter(month: IsoMonth): 1 | 2 | 3 | 4 {
  return (Math.floor((fyMonthIndex(month) - 1) / 3) + 1) as 1 | 2 | 3 | 4;
}
