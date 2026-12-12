import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** `10 Dec 2026` (ui-guide §11). Dates are treated as calendar dates (UTC). */
export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return "—";
  return `${String(date.getUTCDate()).padStart(2, "0")} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** `Wed, 10 Dec` in IST. */
export function formatWeekdayDate(d: Date = new Date()): string {
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
  return `${DAYS[ist.getUTCDay()]}, ${String(ist.getUTCDate()).padStart(2, "0")} ${MONTHS[ist.getUTCMonth()]}`;
}

/** Indian digit grouping: 125000 -> "₹1,25,000". */
export function formatINR(amount: number, withSymbol = true): string {
  const s = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(amount);
  return withSymbol ? `₹${s}` : s;
}

/** For <input type="date"> values. */
export function toDateInput(d: Date | null | undefined): string {
  if (!d) return "";
  return d.toISOString().slice(0, 10);
}


export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Greeting by IST hour. */
export function greeting(d: Date = new Date()): string {
  const h = new Date(d.getTime() + 5.5 * 3600 * 1000).getUTCHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

/** Mask all but the last 4 characters: "123456789012" -> "••••9012". */
export function maskTail(value: string | null | undefined, keep = 4): string {
  if (!value) return "—";
  if (value.length <= keep) return value;
  return "••••" + value.slice(-keep);
}

/** Empty strings from forms -> null. */
export function emptyToNull<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = typeof v === "string" && v.trim() === "" ? null : v;
  return out as T;
}
