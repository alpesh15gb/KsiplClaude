// Weekly-off rules. Shape matches WeeklyOffPattern.rule in the core schema:
// { days: [0], saturdays: [2, 4] } = every Sunday + 2nd and 4th Saturday.
// Tenant.workingWeek uses { weekOff: [0], alternateSaturdaysOff: [2,4] }.
import { weekday, type ISODate } from "./dates";

export type WeekOffRule = { days: number[]; saturdays: number[] };

export const DEFAULT_WEEK_OFF: WeekOffRule = { days: [0], saturdays: [] };

/** Accepts either shape (pattern rule or tenant workingWeek); falls back to Sunday off. */
export function normaliseWeekOff(raw: unknown): WeekOffRule {
  if (!raw || typeof raw !== "object") return DEFAULT_WEEK_OFF;
  const r = raw as Record<string, unknown>;
  const nums = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
  const days = nums(r.days ?? r.weekOff);
  const saturdays = nums(r.saturdays ?? r.alternateSaturdaysOff);
  return { days: days.length || saturdays.length ? days : DEFAULT_WEEK_OFF.days, saturdays };
}

/** Which Saturday of its month a date is (1st…5th). */
export function weekOfMonth(s: ISODate): number {
  return Math.floor((Number(s.slice(8, 10)) - 1) / 7) + 1;
}

export function isWeeklyOff(s: ISODate, rule: WeekOffRule): boolean {
  const wd = weekday(s);
  if (rule.days.includes(wd)) return true;
  if (wd === 6 && rule.saturdays.includes(weekOfMonth(s))) return true;
  return false;
}

export function describeWeekOff(rule: WeekOffRule): string {
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const parts = rule.days.map((d) => names[d]);
  if (rule.saturdays.length) {
    const ord = (n: number) => ["1st", "2nd", "3rd", "4th", "5th"][n - 1];
    parts.push(`${rule.saturdays.map(ord).join(" and ")} Saturday`);
  }
  return parts.join(" + ") || "No weekly off";
}
