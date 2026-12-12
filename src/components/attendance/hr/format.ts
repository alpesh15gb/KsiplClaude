// Pure formatting helpers for the HR attendance pages (no server-only imports, so client components can use them).

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const IST_MS = 5.5 * 3600 * 1000;

/** IST calendar date of an instant, "2026-12-10". */
export function istYmd(at: Date | string = new Date()): string {
  return new Date(new Date(at).getTime() + IST_MS).toISOString().slice(0, 10);
}

/** "10 Dec 2026" for an instant, in IST. */
export function fmtIstDate(at: Date | string | null | undefined): string {
  if (!at) return "—";
  const l = new Date(new Date(at).getTime() + IST_MS);
  return `${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}`;
}

/** "10 Dec 2026, 9:42 AM" for an instant, in IST. */
export function fmtIstDateTime(at: Date | string | null | undefined): string {
  if (!at) return "—";
  const l = new Date(new Date(at).getTime() + IST_MS);
  const h = l.getUTCHours();
  return `${l.getUTCDate()} ${MONTHS[l.getUTCMonth()]} ${l.getUTCFullYear()}, ${h % 12 || 12}:${String(l.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** "just now", "12 minutes ago", "3 hours ago", "yesterday", "5 days ago", else the date. */
export function fmtRelative(at: Date | string, now: Date = new Date()): string {
  const diff = Math.max(0, now.getTime() - new Date(at).getTime());
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} ${min === 1 ? "minute" : "minutes"} ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 30) return `${d} days ago`;
  return fmtIstDate(at);
}

const dayFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
/** Day counts: 22, 21.5, 0.25. */
export const fmtDays = (n: number) => dayFmt.format(n);

/** "12h 30m" from minutes, "0" for none (table cells). */
export function fmtHm(min: number): string {
  if (!min) return "0";
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

/** The month before today's month in IST, "2026-11". */
export function previousMonth(today = istYmd()): string {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export const isMonthParam = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
