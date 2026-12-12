// Shifts and rosters: pure rules (spec §5.1, attendance-integration Part C §1).
// No Prisma, Next.js or server imports, so attendance can reuse it and the
// vitest suite (tests/shifts-roster.test.ts) runs without a database.
//
// Calendar dates are "YYYY-MM-DD" strings; times are "HH:mm" IST wall clock.
// A shift instance belongs to the date it STARTS on (a 22:00-06:00 night shift
// that starts on 09 Dec counts on 09 Dec, including the 06:00 out-punch on 10 Dec).

// ─── Types ─────────────────────────────────────────────────────────────────

export type ShiftTypeKey = "FIXED" | "FLEXIBLE";

/** The shift fields roster resolution needs. */
export type ShiftLite = {
  id: string;
  code: string;
  name: string;
  type: ShiftTypeKey;
  startTime: string;
  endTime: string;
  crossesMidnight: boolean;
  colour: string | null;
  isActive: boolean;
  breakMinutes: number;
  windowBeforeMin: number;
  windowAfterMin: number;
};

/** WeeklyOffPattern.rule: weekdays always off (0 = Sunday) + which Saturdays of the month (1-5). */
export type WeeklyOffRule = { days: number[]; saturdays: number[] };

export type PatternLite = { id: string; rule: WeeklyOffRule; halfDayOffs: WeeklyOffRule | null };

/** ShiftRotation.steps entry. */
export type RotationStep = { day: number; shiftId?: string | null; weeklyOff?: boolean };

export type RotationLite = { id: string; cycleDays: number; steps: RotationStep[] };

export type PlanLite = {
  id: string;
  employeeId: string;
  validFrom: string;
  validTo: string | null;
  shiftId: string | null;
  rotationId: string | null;
  rotationStartDate: string | null;
  weeklyOffPatternId: string | null;
};

/** A ShiftAssignment row (roster override). A roster row always wins. */
export type OverrideLite = {
  employeeId: string;
  date: string;
  shiftId: string | null;
  isWeeklyOff: boolean;
  source: "PLAN" | "MANUAL" | "CSV";
};

export type RosterSourceKey = "MANUAL" | "CSV" | "ROSTER" | "ROTATION" | "PLAN" | "NONE";

export type RosterDay = {
  employeeId: string;
  date: string;
  /** null on a weekly off or when nothing is assigned. */
  shiftId: string | null;
  isWeeklyOff: boolean;
  /** Pattern says this is a half-day off (e.g. Saturday afternoon). The shift still applies. */
  isHalfDayOff: boolean;
  /** Where the answer came from: an override row (MANUAL/CSV/ROSTER) or the standing plan. */
  source: RosterSourceKey;
  planId: string | null;
};

/** Swatches offered for a new shift (first one is the default). */
export const SHIFT_COLOURS = ["#0B6E73", "#E9A23B", "#4B5563", "#2563EB", "#7C3AED", "#DB2777", "#16A34A", "#DC2626", "#0891B2", "#9A3412"];

// ─── Dates ─────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function isIsoDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00.000Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function toUtc(date: string): number {
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
}

export function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Date column (UTC midnight) → "YYYY-MM-DD". */
export function dateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" → Date at UTC midnight, for @db.Date columns. */
export function dbDate(date: string): Date {
  return new Date(date + "T00:00:00.000Z");
}

export function addDays(date: string, n: number): string {
  return fromUtc(toUtc(date) + n * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(date: string): number {
  return new Date(toUtc(date)).getUTCDay();
}

/** 1st, 2nd … 5th occurrence of this weekday in its month. */
export function nthInMonth(date: string): number {
  return Math.floor((Number(date.slice(8, 10)) - 1) / 7) + 1;
}

/** Monday of the week holding `date`. */
export function weekStart(date: string): string {
  const wd = weekday(date);
  return addDays(date, wd === 0 ? -6 : 1 - wd);
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Today in IST as "YYYY-MM-DD". */
export function todayIst(now: Date = new Date()): string {
  return fromUtc(now.getTime() + 5.5 * 3600 * 1000).slice(0, 10);
}

/** "Wed, 10 Dec" */
export function shortDay(date: string): string {
  return `${WEEKDAYS[weekday(date)]}, ${date.slice(8, 10)} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
}

// ─── Times ─────────────────────────────────────────────────────────────────

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isTime(s: string | null | undefined): s is string {
  return !!s && TIME_RE.test(s);
}

export function toMinutes(t: string): number {
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
}

export function fromMinutes(m: number): string {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}

/** End is earlier than start: the shift runs past midnight. */
export function crossesMidnight(start: string, end: string): boolean {
  return toMinutes(end) < toMinutes(start);
}

/** Minutes from start to end, across midnight when needed. Equal times = 0. */
export function spanMinutes(start: string, end: string): number {
  const d = toMinutes(end) - toMinutes(start);
  return d >= 0 ? d : d + 1440;
}

/** "9:30 AM" */
export function formatTime12(t: string): string {
  const m = toMinutes(t);
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  const suffix = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${suffix}`;
}

/** "9:30 AM – 6:30 PM" (adds "next day" for a night shift). */
export function formatTimings(start: string, end: string): string {
  return `${formatTime12(start)} – ${formatTime12(end)}${crossesMidnight(start, end) ? " (next day)" : ""}`;
}

/** 450 → "7 h 30 m", 240 → "4 h", 45 → "45 m". */
export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h && m) return `${h} h ${m} m`;
  if (h) return `${h} h`;
  return `${m} m`;
}

/** Hours as typed: "7:30", "7.5", "7h 30m" or "8" → minutes. null when it can't be read. */
export function parseHours(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  let m = /^(\d{1,2}):([0-5]?\d)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(\d{1,2})h(?:(\d{1,2})m?)?$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2] ?? 0);
  if (/^\d{1,2}(\.\d+)?$/.test(s)) return Math.round(Number(s) * 60);
  return null;
}

/** 450 → "7:30" (the form's hours format). */
export function toHoursInput(min: number | null | undefined): string {
  if (min === null || min === undefined) return "";
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`;
}

// ─── Shift rules ───────────────────────────────────────────────────────────

/** Everything the shift drawer edits, already parsed to numbers. */
export type ShiftRulesInput = {
  type: ShiftTypeKey;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  requiredMinutes: number | null;
  bandStart: string | null;
  bandEnd: string | null;
  coreStart: string | null;
  coreEnd: string | null;
  graceInMin: number;
  graceOutMin: number;
  fullDayMinMinutes: number;
  halfDayMinMinutes: number;
  veryLateAfterMin: number | null;
  otAfterMin: number | null;
  windowBeforeMin: number;
  windowAfterMin: number;
};

/** Field → message. Empty = valid. Warnings never block a save. */
export function validateShiftRules(v: ShiftRulesInput): { errors: Record<string, string>; warnings: string[] } {
  const errors: Record<string, string> = {};
  const warnings: string[] = [];
  const start = v.type === "FLEXIBLE" ? v.bandStart : v.startTime;
  const end = v.type === "FLEXIBLE" ? v.bandEnd : v.endTime;
  if (!isTime(start)) errors[v.type === "FLEXIBLE" ? "bandStart" : "startTime"] = "Pick a start time";
  if (!isTime(end)) errors[v.type === "FLEXIBLE" ? "bandEnd" : "endTime"] = "Pick an end time";
  if (Object.keys(errors).length) return { errors, warnings };
  if (start === end) {
    errors[v.type === "FLEXIBLE" ? "bandEnd" : "endTime"] = "End time can't be the same as the start time";
    return { errors, warnings };
  }
  const length = spanMinutes(start!, end!);
  if (v.type === "FIXED") {
    if (v.breakMinutes >= length) errors.breakMinutes = "Break must be shorter than the shift";
    const net = length - v.breakMinutes;
    if (v.fullDayMinMinutes > net) errors.fullDayMinMinutes = `Full day can be at most ${formatMinutes(net)} (shift length minus break)`;
    if (v.veryLateAfterMin !== null && v.veryLateAfterMin <= v.graceInMin) errors.veryLateAfterMin = "Very late must be more than the late grace";
    if (v.veryLateAfterMin !== null && v.veryLateAfterMin >= length) errors.veryLateAfterMin = "Very late must fall inside the shift";
    if (v.graceInMin >= length) errors.graceInMin = "Grace must be shorter than the shift";
    if (v.graceOutMin >= length) errors.graceOutMin = "Grace must be shorter than the shift";
  } else {
    if (v.requiredMinutes === null) errors.requiredMinutes = "Enter the hours needed in a day";
    else if (v.requiredMinutes > length) errors.requiredMinutes = `Required hours can be at most ${formatMinutes(length)} (the band)`;
    if (v.fullDayMinMinutes > length) errors.fullDayMinMinutes = `Full day can be at most ${formatMinutes(length)} (the band)`;
    if (!!v.coreStart !== !!v.coreEnd) errors[v.coreStart ? "coreEnd" : "coreStart"] = "Give both core hours, or neither";
    if (isTime(v.coreStart) && isTime(v.coreEnd)) {
      const cs = spanMinutes(start!, v.coreStart);
      const ce = spanMinutes(start!, v.coreEnd);
      if (v.coreStart === v.coreEnd || ce < cs) errors.coreEnd = "Core hours must end after they start";
      else if (cs > length || ce > length) errors.coreStart = "Core hours must sit inside the band";
    }
  }
  if (v.halfDayMinMinutes >= v.fullDayMinMinutes) errors.halfDayMinMinutes = "Half day must be less than full day";
  if (v.windowBeforeMin + v.windowAfterMin + length >= 1440) {
    warnings.push("The punch windows of back-to-back days overlap. That's fine for wide bands; punches are split at the midpoint.");
  }
  return { errors, warnings };
}

/** "Late after 9:40 AM · Half day under 4 h · Full day from 7 h 30 m" */
export function shiftPreview(v: Partial<ShiftRulesInput> & { type: ShiftTypeKey }): string {
  const parts: string[] = [];
  if (v.type === "FIXED" && isTime(v.startTime)) {
    parts.push(`Late after ${formatTime12(fromMinutes(toMinutes(v.startTime) + (v.graceInMin ?? 0)))}`);
    if (v.veryLateAfterMin) parts.push(`First half absent after ${formatTime12(fromMinutes(toMinutes(v.startTime) + v.veryLateAfterMin))}`);
  } else if (v.type === "FLEXIBLE") {
    if (isTime(v.coreStart)) parts.push(`Late after ${formatTime12(fromMinutes(toMinutes(v.coreStart) + (v.graceInMin ?? 0)))} (core hours)`);
    else parts.push("No late marks (no core hours)");
    if (v.requiredMinutes) parts.push(`${formatMinutes(v.requiredMinutes)} needed`);
  }
  if (v.halfDayMinMinutes) parts.push(`Half day under ${formatMinutes(v.halfDayMinMinutes)}`);
  if (v.fullDayMinMinutes) parts.push(`Full day from ${formatMinutes(v.fullDayMinMinutes)}`);
  if (v.otAfterMin !== null && v.otAfterMin !== undefined && v.type === "FIXED" && isTime(v.endTime)) {
    parts.push(`Overtime after ${formatTime12(fromMinutes(toMinutes(v.endTime) + v.otAfterMin))}`);
  }
  return parts.join(" · ");
}

/** Start and end of one shift instance on its attendance date, plus its punch window ("YYYY-MM-DDTHH:mm"). */
export function shiftInstance(date: string, shift: Pick<ShiftLite, "startTime" | "endTime" | "windowBeforeMin" | "windowAfterMin">) {
  const base = toUtc(date);
  const startMs = base + toMinutes(shift.startTime) * 60_000;
  const endMs = startMs + spanMinutes(shift.startTime, shift.endTime) * 60_000;
  const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 16);
  return {
    date,
    start: fmt(startMs),
    end: fmt(endMs),
    windowOpen: fmt(startMs - shift.windowBeforeMin * 60_000),
    windowClose: fmt(endMs + shift.windowAfterMin * 60_000),
    endsNextDay: dateKey(new Date(endMs)) !== date,
  };
}

/**
 * Attendance date for a punch at local wall-clock time "YYYY-MM-DDTHH:mm":
 * the rostered day whose punch window holds it (yesterday's night shift first,
 * then today, then tomorrow). null = outside every window.
 */
export function attendanceDateForPunch(punchLocal: string, days: Map<string, RosterDay>, shifts: Map<string, ShiftLite>): string | null {
  const d = punchLocal.slice(0, 10);
  const hits: { date: string; distance: number }[] = [];
  for (const date of [addDays(d, -1), d, addDays(d, 1)]) {
    const day = days.get(date);
    const shift = day?.shiftId ? shifts.get(day.shiftId) : undefined;
    if (!day || !shift) continue;
    const inst = shiftInstance(date, shift);
    if (punchLocal >= inst.windowOpen && punchLocal <= inst.windowClose) {
      const p = Date.parse(punchLocal + ":00Z");
      const distance = Math.min(Math.abs(p - Date.parse(inst.start + ":00Z")), Math.abs(p - Date.parse(inst.end + ":00Z")));
      hits.push({ date, distance });
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.distance - b.distance);
  return hits[0].date;
}

// ─── Weekly offs and rotations ─────────────────────────────────────────────

/** Tolerant reader for WeeklyOffPattern.rule / halfDayOffs JSON. */
export function parseWeeklyOffRule(json: unknown): WeeklyOffRule | null {
  if (!json || typeof json !== "object") return null;
  const o = json as { days?: unknown; saturdays?: unknown };
  const nums = (v: unknown, min: number, max: number) =>
    Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n >= min && n <= max))].sort((a, b) => a - b) : [];
  const days = nums(o.days, 0, 6);
  const saturdays = days.includes(6) ? [] : nums(o.saturdays, 1, 5);
  if (!days.length && !saturdays.length) return null;
  return { days, saturdays };
}

export function isOffByRule(rule: WeeklyOffRule | null, date: string): boolean {
  if (!rule) return false;
  const wd = weekday(date);
  if (rule.days.includes(wd)) return true;
  return wd === 6 && rule.saturdays.includes(nthInMonth(date));
}

const ORD = ["", "1st", "2nd", "3rd", "4th", "5th"];

/** "Sunday + 2nd and 4th Saturday" */
export function describeRule(rule: WeeklyOffRule | null): string {
  if (!rule) return "No weekly off";
  const parts: string[] = rule.days.map((d) => WEEKDAYS_LONG[d]);
  if (rule.saturdays.length) {
    const s = rule.saturdays.map((n) => ORD[n]);
    const joined = s.length > 1 ? `${s.slice(0, -1).join(", ")} and ${s[s.length - 1]}` : s[0];
    parts.push(`${joined} Saturday`);
  }
  return parts.join(" + ");
}

/** Tolerant reader for ShiftRotation.steps JSON, padded/cut to cycleDays. */
export function parseRotationSteps(json: unknown, cycleDays: number): RotationStep[] {
  const raw = Array.isArray(json) ? (json as RotationStep[]) : [];
  const byDay = new Map<number, RotationStep>();
  for (const s of raw) {
    if (!s || typeof s !== "object" || !Number.isInteger(s.day)) continue;
    byDay.set(s.day, s.weeklyOff ? { day: s.day, weeklyOff: true } : { day: s.day, shiftId: s.shiftId ?? null });
  }
  return Array.from({ length: Math.max(0, cycleDays) }, (_, day) => byDay.get(day) ?? { day, weeklyOff: true });
}

/** Step index for `date`: (date - start) mod cycle, never negative. */
export function rotationIndex(start: string, date: string, cycleDays: number): number {
  const n = daysBetween(start, date) % cycleDays;
  return n < 0 ? n + cycleDays : n;
}

// ─── Resolution ────────────────────────────────────────────────────────────

/** The plan effective on `date` (latest validFrom wins if rows overlap). */
export function planOn(plans: PlanLite[], date: string): PlanLite | null {
  let best: PlanLite | null = null;
  for (const p of plans) {
    if (p.validFrom > date || (p.validTo !== null && p.validTo < date)) continue;
    if (!best || p.validFrom > best.validFrom) best = p;
  }
  return best;
}

export type RosterInputs = {
  plans: PlanLite[];
  overrides: OverrideLite[];
  patterns: Map<string, PatternLite>;
  rotations: Map<string, RotationLite>;
};

/** One employee, one day: override row → plan (rotation step / shift, then weekly-off pattern). */
export function resolveDay(employeeId: string, date: string, plans: PlanLite[], override: OverrideLite | undefined, maps: Pick<RosterInputs, "patterns" | "rotations">): RosterDay {
  const plan = planOn(plans, date);
  const pattern = plan?.weeklyOffPatternId ? maps.patterns.get(plan.weeklyOffPatternId) : undefined;
  const isHalfDayOff = isOffByRule(pattern?.halfDayOffs ?? null, date);
  if (override) {
    return {
      employeeId,
      date,
      shiftId: override.isWeeklyOff ? null : override.shiftId,
      isWeeklyOff: override.isWeeklyOff,
      isHalfDayOff: override.isWeeklyOff ? false : isHalfDayOff,
      source: override.source === "PLAN" ? "ROSTER" : override.source,
      planId: plan?.id ?? null,
    };
  }
  if (!plan) return { employeeId, date, shiftId: null, isWeeklyOff: false, isHalfDayOff: false, source: "NONE", planId: null };

  let shiftId: string | null = plan.shiftId;
  let off = false;
  let source: RosterSourceKey = "PLAN";
  const rotation = plan.rotationId ? maps.rotations.get(plan.rotationId) : undefined;
  if (rotation && rotation.cycleDays > 0) {
    const step = rotation.steps[rotationIndex(plan.rotationStartDate ?? plan.validFrom, date, rotation.cycleDays)];
    source = "ROTATION";
    if (!step || step.weeklyOff) {
      off = true;
      shiftId = null;
    } else {
      shiftId = step.shiftId ?? null;
    }
  }
  if (!off && isOffByRule(pattern?.rule ?? null, date)) off = true;
  return { employeeId, date, shiftId: off ? null : shiftId, isWeeklyOff: off, isHalfDayOff: off ? false : isHalfDayOff, source, planId: plan.id };
}

/** Every employee × every date in [from, to]. Returns employeeId → days in date order. */
export function resolveRoster(employeeIds: string[], from: string, to: string, input: RosterInputs): Map<string, RosterDay[]> {
  const plansBy = new Map<string, PlanLite[]>();
  for (const p of input.plans) {
    const list = plansBy.get(p.employeeId);
    if (list) list.push(p);
    else plansBy.set(p.employeeId, [p]);
  }
  const overrideBy = new Map<string, OverrideLite>();
  for (const o of input.overrides) overrideBy.set(`${o.employeeId}|${o.date}`, o);
  const dates = dateRange(from, to);
  const out = new Map<string, RosterDay[]>();
  for (const id of employeeIds) {
    const plans = plansBy.get(id) ?? [];
    out.set(
      id,
      dates.map((d) => resolveDay(id, d, plans, overrideBy.get(`${id}|${d}`), input)),
    );
  }
  return out;
}
