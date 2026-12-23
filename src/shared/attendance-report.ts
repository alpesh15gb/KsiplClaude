// Pure helpers for the attendance reports (src/lib/services/attendance/report-kit.ts): which dates a report
// covers (a day, a Mon–Sun week, a month or a short range), the colour for each day status, and the small
// formatting rules every report shares (12-hour times, h:mm hours). No database, no Next.js; safe anywhere.

export type ReportPeriod = "day" | "week" | "month" | "range";
export type Tone = "present" | "absent" | "half" | "leave" | "off" | "duty" | "missed";

export type ResolvedPeriod = {
  period: ReportPeriod;
  from: string;
  to: string;
  dates: string[];
  /** "Wed, 23 Dec 2026", "21 – 27 Dec 2026", "December 2026" */
  label: string;
  /** For file names: 2026-12-23, 2026-W52-21dec, 2026-12, 2026-12-01_2026-12-15 */
  slug: string;
};

export const MAX_RANGE_DAYS = 62;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const YMD = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isYmd = (s: unknown): s is string => typeof s === "string" && YMD.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
export const isYm = (s: unknown): s is string => typeof s === "string" && YM.test(s);

export function addDaysYmd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export const weekdayOf = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
/** Monday of the week the date falls in. */
export const weekStart = (ymd: string) => addDaysYmd(ymd, -((weekdayOf(ymd) + 6) % 7));
export const monthFirst = (ym: string) => `${ym}-01`;
export const monthLast = (ym: string) => addDaysYmd(`${addDaysYmd(`${ym}-28`, 4).slice(0, 7)}-01`, -1);

export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= 400; d = addDaysYmd(d, 1)) out.push(d);
  return out;
}

export function shortDate(ymd: string, opts: { weekday?: boolean; year?: boolean } = {}) {
  const [y, m, d] = ymd.split("-").map(Number);
  return `${opts.weekday ? `${WEEKDAYS[weekdayOf(ymd)]}, ` : ""}${d} ${MONTHS[m - 1]}${opts.year === false ? "" : ` ${y}`}`;
}
export const weekdayShort = (ymd: string) => WEEKDAYS[weekdayOf(ymd)];
export const monthLabel = (ym: string) => `${MONTHS_LONG[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/**
 * Works out the dates for a report. `date` may be a day (YYYY-MM-DD) or, for a month, YYYY-MM. `fixed` forces
 * the period for reports that only make sense one way (the muster is always a month, the weekly sheet a week).
 */
export function resolvePeriod(
  input: { period?: string | null; date?: string | null; month?: string | null; from?: string | null; to?: string | null },
  today: string,
  fixed?: "week" | "month",
): { ok: true; value: ResolvedPeriod } | { ok: false; error: string } {
  let period = (fixed ?? input.period ?? (input.month ? "month" : "day")) as ReportPeriod;
  if (!["day", "week", "month", "range"].includes(period)) return { ok: false, error: "Pick a day, a week or a month." };
  let date = input.date ?? (input.month ? `${input.month}-01` : null) ?? today;
  if (isYm(date)) date = `${date}-01`;
  if (period !== "range" && !isYmd(date)) return { ok: false, error: "That date isn't valid. Use YYYY-MM-DD, for example 2026-12-21." };

  if (period === "range") {
    const from = input.from ?? "", to = input.to ?? "";
    if (!isYmd(from) || !isYmd(to)) return { ok: false, error: "Pick a start and an end date." };
    if (to < from) return { ok: false, error: "The end date is before the start date." };
    const dates = datesBetween(from, to);
    if (dates.length > MAX_RANGE_DAYS) return { ok: false, error: `Pick ${MAX_RANGE_DAYS} days or fewer, or use a month.` };
    if (from === to) period = "day";
    else {
      const sameYear = from.slice(0, 4) === to.slice(0, 4);
      return { ok: true, value: { period, from, to, dates, label: `${shortDate(from, { year: !sameYear })} – ${shortDate(to)}`, slug: `${from}_${to}` } };
    }
    date = from;
  }
  if (period === "day") {
    return { ok: true, value: { period, from: date, to: date, dates: [date], label: shortDate(date, { weekday: true }), slug: date } };
  }
  if (period === "week") {
    const from = weekStart(date), to = addDaysYmd(from, 6);
    const sameMonth = from.slice(0, 7) === to.slice(0, 7);
    const label = sameMonth
      ? `${Number(from.slice(8))} – ${shortDate(to)}`
      : `${shortDate(from, { year: from.slice(0, 4) !== to.slice(0, 4) })} – ${shortDate(to)}`;
    return { ok: true, value: { period, from, to, dates: datesBetween(from, to), label: `Week of ${label}`, slug: `week-${from}` } };
  }
  const ym = date.slice(0, 7);
  const from = monthFirst(ym), to = monthLast(ym);
  return { ok: true, value: { period: "month", from, to, dates: datesBetween(from, to), label: monthLabel(ym), slug: ym } };
}

// ── statuses ──

export const PRESENT_LIKE = new Set(["PRESENT", "WEEKLY_OFF_WORKED", "HOLIDAY_WORKED", "ON_DUTY", "WORK_FROM_HOME"]);
export const OFF_LIKE = new Set(["WEEKLY_OFF", "HOLIDAY"]);
export const OUTSIDE = new Set(["NOT_JOINED", "SEPARATED"]);

export const STATUS_LABEL: Record<string, string> = {
  PRESENT: "Present", HALF_DAY: "Half day", ABSENT: "Absent", MISSED_PUNCH: "Missed punch", WEEKLY_OFF: "Week off", HOLIDAY: "Holiday",
  WEEKLY_OFF_WORKED: "Worked on week off", HOLIDAY_WORKED: "Worked on holiday", ON_LEAVE: "On leave", ON_DUTY: "On duty",
  WORK_FROM_HOME: "Work from home", NOT_JOINED: "Before joining", SEPARATED: "After leaving",
};

export function toneFor(status: string | null | undefined): Tone | null {
  switch (status) {
    case "PRESENT": case "WEEKLY_OFF_WORKED": case "HOLIDAY_WORKED": return "present";
    case "ABSENT": return "absent";
    case "HALF_DAY": return "half";
    case "MISSED_PUNCH": return "missed";
    case "ON_LEAVE": return "leave";
    case "ON_DUTY": case "WORK_FROM_HOME": return "duty";
    case "WEEKLY_OFF": case "HOLIDAY": case "NOT_JOINED": case "SEPARATED": return "off";
    default: return null;
  }
}

/** The short code a register shows for a day: P, A, HD, MP, WO, H, CL (the leave type), OD ... and – outside employment. */
export function dayCode(status: string | null | undefined, statusCode?: string | null): string {
  if (!status) return "";
  if (OUTSIDE.has(status)) return "–";
  return statusCode || "";
}

export const SOURCE_LABEL: Record<string, string> = { DEVICE: "Machine", MOBILE: "Phone", MANUAL: "Fixed by HR" };
export const sourceLabel = (s: string | null | undefined) => (s ? (SOURCE_LABEL[s] ?? s) : "");

// ── formatting ──

/** 497 -> "8:17"; 0 -> "" */
export const hm = (min: number | null | undefined) => (min ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}` : "");
/** 497 -> "8:17", 0 -> "0:00" (for totals) */
export const hmZero = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;

/** A wall-clock timestamp (stored as UTC fields) -> "9:05 AM" */
export function t12(d: Date | null | undefined): string {
  if (!d) return "";
  const h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}
/** Short form for the photo sheet's small boxes: "9:05a" */
export function t12s(d: Date | null | undefined): string {
  if (!d) return "";
  const h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${m}${h < 12 ? "a" : "p"}`;
}

export const pct = (num: number, den: number) => (den > 0 ? `${Math.round((num / den) * 1000) / 10}%` : "");
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Mon–Sun rows for a month calendar: each row has 7 slots, null outside the month. */
export function monthWeeks(ym: string): (string | null)[][] {
  const first = monthFirst(ym), last = monthLast(ym);
  const rows: (string | null)[][] = [];
  let d = weekStart(first);
  while (d <= last) {
    const row: (string | null)[] = [];
    for (let i = 0; i < 7; i++, d = addDaysYmd(d, 1)) row.push(d >= first && d <= last ? d : null);
    rows.push(row);
  }
  return rows;
}
