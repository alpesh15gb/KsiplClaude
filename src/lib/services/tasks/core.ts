// Tasks & timesheets: pure rules (docs/spec.md §7, §8). No DB, no Next.js, so
// every rule is unit-testable (tests/tasks-core.test.ts). All "day" maths is in
// IST (UTC+05:30, no DST), which is the company's time zone.

export const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const DAY_MS = 24 * 3600 * 1000;

export type TaskStatusKey = "TODO" | "IN_PROGRESS" | "BLOCKED" | "DONE" | "VERIFIED" | "CANCELLED";
export type PriorityKey = "LOW" | "NORMAL" | "HIGH";

export const OPEN_STATUSES: TaskStatusKey[] = ["TODO", "IN_PROGRESS", "BLOCKED"];
export const DONE_STATUSES: TaskStatusKey[] = ["DONE", "VERIFIED"];

export const STATUS_LABEL: Record<TaskStatusKey, string> = {
  TODO: "To do",
  IN_PROGRESS: "In progress",
  BLOCKED: "Blocked",
  DONE: "Done",
  VERIFIED: "Verified",
  CANCELLED: "Cancelled",
};

export const PRIORITY_LABEL: Record<PriorityKey, string> = { LOW: "Low", NORMAL: "Normal", HIGH: "High" };

export const BLOCKED_REASONS = {
  WAITING_MATERIAL: "Waiting for material",
  WAITING_DRAWING: "Waiting for drawing or approval",
  WAITING_CLIENT: "Waiting for client",
  SITE_NOT_ACCESSIBLE: "Site not accessible",
  NEED_HELP: "Need help",
  OTHER: "Other",
} as const;
export type BlockedReasonKey = keyof typeof BLOCKED_REASONS;

export const CANCEL_REASONS = {
  NOT_NEEDED: "No longer needed",
  DUPLICATE: "Duplicate",
  WRONG_PERSON: "Assigned by mistake",
  MISSED: "Missed (previous occurrence)",
  OTHER: "Other",
} as const;
export type CancelReasonKey = keyof typeof CANCEL_REASONS;

export const REOPEN_REASONS = ["Incomplete", "Quality issue", "Wrong item", "Other"] as const;
export const REASSIGN_REASONS = ["On leave", "Workload", "Skill", "Other"] as const;

export const isOpen = (s: TaskStatusKey) => OPEN_STATUSES.includes(s);
export const isDone = (s: TaskStatusKey) => DONE_STATUSES.includes(s);

// ─── IST calendar helpers ─────────────────────────────────────────────────

/** "YYYY-MM-DD" of the IST calendar day containing `at`. */
export function istDateKey(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC instant of 00:00 IST on the given IST date key. */
export function istStartOfDay(dateKey: string): Date {
  return new Date(Date.parse(`${dateKey}T00:00:00.000Z`) - IST_OFFSET_MS);
}

/** UTC instant for an IST date key + "HH:mm". */
export function istAt(dateKey: string, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(istStartOfDay(dateKey).getTime() + ((h || 0) * 60 + (m || 0)) * 60_000);
}

export function addDaysKey(dateKey: string, n: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday, for an IST date key. */
export function weekdayOfKey(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
}

/** ISO weekday 1 = Monday … 7 = Sunday. */
export function isoWeekdayOfKey(dateKey: string): number {
  const d = weekdayOfKey(dateKey);
  return d === 0 ? 7 : d;
}

/** Monday (by default) of the week containing dateKey. */
export function weekStartKey(dateKey: string, weekStartIsoDay = 1): string {
  const iso = isoWeekdayOfKey(dateKey);
  const back = (iso - weekStartIsoDay + 7) % 7;
  return addDaysKey(dateKey, -back);
}

export function daysBetweenKeys(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** "HH:mm" in IST of an instant. */
export function istTime(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}

// ─── Working days ─────────────────────────────────────────────────────────

/** Weekly-off rule as stored on WeeklyOffPattern.rule / Tenant.workingWeek. */
export type WeekOffRule = { days?: number[]; weekOff?: number[]; saturdays?: number[]; alternateSaturdaysOff?: number[] };

export type WorkingCalendar = {
  weekOff: WeekOffRule;
  holidays?: ReadonlySet<string>; // IST date keys
  leaveDays?: ReadonlySet<string>; // approved full-day leave
};

export function isWeekOff(dateKey: string, rule: WeekOffRule): boolean {
  const wd = weekdayOfKey(dateKey);
  const days = rule.days ?? rule.weekOff ?? [0];
  if (days.includes(wd)) return true;
  const sats = rule.saturdays ?? rule.alternateSaturdaysOff ?? [];
  if (wd === 6 && sats.length) {
    const nth = Math.ceil(Number(dateKey.slice(8, 10)) / 7);
    if (sats.includes(nth)) return true;
  }
  return false;
}

export function isWorkingDay(dateKey: string, cal: WorkingCalendar): boolean {
  if (isWeekOff(dateKey, cal.weekOff)) return false;
  if (cal.holidays?.has(dateKey)) return false;
  if (cal.leaveDays?.has(dateKey)) return false;
  return true;
}

/** Next working day strictly after dateKey (carry forward, spec §7.3). */
export function nextWorkingDay(dateKey: string, cal: WorkingCalendar): string {
  let k = addDaysKey(dateKey, 1);
  for (let i = 0; i < 60; i++) {
    if (isWorkingDay(k, cal)) return k;
    k = addDaysKey(k, 1);
  }
  return addDaysKey(dateKey, 1);
}

// ─── Due chips (spec §7.1) ────────────────────────────────────────────────

export type DueChip = "TODAY" | "TOMORROW" | "THIS_WEEK" | "PICK";

/**
 * Resolves a due chip to an instant. Today/Tomorrow use the assignee's shift
 * end; "This week" = last working day of the week at shift end. No shift: 18:30.
 */
export function resolveDue(
  chip: DueChip,
  opts: { now: Date; shiftEnd?: string | null; weekOff?: WeekOffRule; pickedDate?: string; pickedTime?: string },
): Date {
  const end = opts.shiftEnd || "18:30";
  const today = istDateKey(opts.now);
  switch (chip) {
    case "TODAY":
      return istAt(today, end);
    case "TOMORROW":
      return istAt(addDaysKey(today, 1), end);
    case "THIS_WEEK": {
      const start = weekStartKey(today);
      let last = addDaysKey(start, 6);
      const rule = opts.weekOff ?? { days: [0] };
      while (last > today && isWeekOff(last, rule)) last = addDaysKey(last, -1);
      return istAt(last, end);
    }
    case "PICK":
      if (!opts.pickedDate) throw new Error("Pick a due date.");
      return istAt(opts.pickedDate, opts.pickedTime || end);
  }
}

// ─── Derived states (spec §7.1) ───────────────────────────────────────────

export type TaskLike = {
  status: TaskStatusKey;
  dueAt: Date | null;
  originalDueAt: Date | null;
  doneAt: Date | null;
  createdAt?: Date;
  isPrivate?: boolean;
  cancelReason?: string | null;
  verificationRequired?: boolean;
};

export function isOverdue(t: Pick<TaskLike, "status" | "dueAt">, now: Date): boolean {
  return isOpen(t.status) && !!t.dueAt && t.dueAt.getTime() < now.getTime();
}

export function isDueSoon(t: Pick<TaskLike, "status" | "dueAt">, now: Date, leadMinutes = 120): boolean {
  if (!isOpen(t.status) || !t.dueAt) return false;
  const diff = t.dueAt.getTime() - now.getTime();
  return diff >= 0 && diff <= leadMinutes * 60_000;
}

export function isDoneLate(t: Pick<TaskLike, "status" | "doneAt" | "originalDueAt">): boolean {
  return isDone(t.status) && !!t.doneAt && !!t.originalDueAt && t.doneAt.getTime() > t.originalDueAt.getTime();
}

export function isAwaitingCheck(t: Pick<TaskLike, "status" | "verificationRequired">): boolean {
  return t.status === "DONE" && !!t.verificationRequired;
}

/** "Done 1 day late" / "Done 3h late". */
export function lateLabel(doneAt: Date, originalDueAt: Date): string | null {
  const ms = doneAt.getTime() - originalDueAt.getTime();
  if (ms <= 0) return null;
  const days = daysBetweenKeys(istDateKey(originalDueAt), istDateKey(doneAt));
  if (days >= 1) return `Done ${days} day${days === 1 ? "" : "s"} late`;
  const h = Math.max(1, Math.round(ms / 3600_000));
  return `Done ${h}h late`;
}

/** Whole IST days a task is overdue by (0 = due earlier today). */
export function daysOverdue(dueAt: Date, now: Date): number {
  return Math.max(0, daysBetweenKeys(istDateKey(dueAt), istDateKey(now)));
}

// ─── Status transitions (spec §7.1) ───────────────────────────────────────

export type TaskActorRole = {
  isAssignee: boolean;
  isAssigner: boolean;
  isVerifier: boolean; // verifier, assigner or assignee's manager
  isManagerInScope: boolean;
  isCanceller?: boolean;
};

export type TransitionCheck = { ok: true } | { ok: false; reason: string };

export const UNDO_DONE_MINUTES = 15;
export const REOPEN_VERIFIED_DAYS = 7;
export const RESTORE_CANCELLED_DAYS = 7;

export function checkTransition(
  from: TaskStatusKey,
  to: TaskStatusKey,
  who: TaskActorRole,
  ctx: { now: Date; doneAt?: Date | null; verifiedAt?: Date | null; cancelledAt?: Date | null } = { now: new Date() },
): TransitionCheck {
  const no = (reason: string): TransitionCheck => ({ ok: false, reason });
  if (from === to) return no("The task is already in that state.");

  if (isOpen(from) && (isOpen(to) || to === "DONE")) {
    if (who.isAssignee) return { ok: true };
    // A manager can resolve a block (Blocked -> In progress) or mark Blocked.
    if (who.isManagerInScope && ((from === "BLOCKED" && to === "IN_PROGRESS") || to === "BLOCKED")) return { ok: true };
    return no("Only the person doing the task can change its status.");
  }
  if (isOpen(from) && to === "CANCELLED") {
    return who.isAssigner || who.isManagerInScope ? { ok: true } : no("Only the person who assigned it or their manager can cancel.");
  }
  if (from === "DONE" && (to === "TODO" || to === "IN_PROGRESS")) {
    if (who.isAssignee && ctx.doneAt && ctx.now.getTime() - ctx.doneAt.getTime() <= UNDO_DONE_MINUTES * 60_000) return { ok: true };
    if (who.isVerifier || who.isManagerInScope) return to === "TODO" ? { ok: true } : no("Reopen sends the task back to To do.");
    return no(`Undo works for ${UNDO_DONE_MINUTES} minutes after Done. Ask your supervisor to reopen it.`);
  }
  if (from === "DONE" && to === "VERIFIED") {
    return who.isVerifier ? { ok: true } : no("Only the verifier can mark it checked.");
  }
  if (from === "VERIFIED" && to === "TODO") {
    if (!(who.isVerifier || who.isManagerInScope)) return no("Only the verifier or a manager can reopen.");
    if (ctx.verifiedAt && ctx.now.getTime() - ctx.verifiedAt.getTime() > REOPEN_VERIFIED_DAYS * DAY_MS)
      return no(`Verified tasks can be reopened within ${REOPEN_VERIFIED_DAYS} days.`);
    return { ok: true };
  }
  if (from === "CANCELLED") {
    if (!(who.isCanceller || who.isAssigner || who.isManagerInScope)) return no("Only whoever cancelled it can restore it.");
    if (ctx.cancelledAt && ctx.now.getTime() - ctx.cancelledAt.getTime() > RESTORE_CANCELLED_DAYS * DAY_MS)
      return no(`Cancelled tasks can be restored within ${RESTORE_CANCELLED_DAYS} days.`);
    return { ok: true };
  }
  return no("That change isn't allowed.");
}

// ─── Periods (spec §7.8) ──────────────────────────────────────────────────

export type PeriodKey = "today" | "yesterday" | "this_week" | "last_week" | "this_month" | "last_month" | "custom";

export const PERIOD_LABEL: Record<PeriodKey, string> = {
  today: "Today",
  yesterday: "Yesterday",
  this_week: "This week",
  last_week: "Last week",
  this_month: "This month",
  last_month: "Last month",
  custom: "Custom",
};

export type Period = { key: PeriodKey; fromKey: string; toKey: string; start: Date; end: Date; label: string };

/** Period in IST; `end` is exclusive (00:00 IST of the day after toKey). */
export function resolvePeriod(key: PeriodKey, now: Date, custom?: { from: string; to: string }): Period {
  const today = istDateKey(now);
  let fromKey = today;
  let toKey = today;
  switch (key) {
    case "today":
      break;
    case "yesterday":
      fromKey = toKey = addDaysKey(today, -1);
      break;
    case "this_week":
      fromKey = weekStartKey(today);
      toKey = addDaysKey(fromKey, 6);
      break;
    case "last_week":
      fromKey = addDaysKey(weekStartKey(today), -7);
      toKey = addDaysKey(fromKey, 6);
      break;
    case "this_month":
      fromKey = `${today.slice(0, 7)}-01`;
      toKey = lastDayOfMonth(fromKey);
      break;
    case "last_month": {
      const firstThis = `${today.slice(0, 7)}-01`;
      toKey = addDaysKey(firstThis, -1);
      fromKey = `${toKey.slice(0, 7)}-01`;
      break;
    }
    case "custom": {
      if (!custom) throw new Error("Custom period needs from and to.");
      fromKey = custom.from <= custom.to ? custom.from : custom.to;
      toKey = custom.from <= custom.to ? custom.to : custom.from;
      if (daysBetweenKeys(fromKey, toKey) > 365) toKey = addDaysKey(fromKey, 365);
      break;
    }
  }
  return { key, fromKey, toKey, start: istStartOfDay(fromKey), end: istStartOfDay(addDaysKey(toKey, 1)), label: PERIOD_LABEL[key] };
}

function lastDayOfMonth(firstKey: string): string {
  const [y, m] = firstKey.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

// ─── The done/pending report (spec §7.8) ──────────────────────────────────

export type MetricTask = TaskLike & {
  id: string;
  status: TaskStatusKey;
  verifiedAt?: Date | null;
  reopenedInPeriod?: boolean;
  onLeaveOnDue?: boolean;
};

export type Metrics = {
  assigned: number;
  done: number;
  open: number;
  olderOverdue: number;
  pending: number;
  overdue: number;
  blocked: number;
  inProgress: number;
  doneOnTime: number;
  onTimePct: number | null;
  completionPct: number | null;
  avgDelayHours: number | null;
  alsoCompleted: number;
  verified: number;
  verifiedPct: number | null;
  upcoming: number;
};

/** True when the task counts in KPIs at all (personal tasks never; cancelled only if Missed). */
export function countsInKpis(t: Pick<TaskLike, "status" | "isPrivate" | "cancelReason">): boolean {
  if (t.isPrivate) return false;
  if (t.status === "CANCELLED") return t.cancelReason === "MISSED";
  return true;
}

const pct = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 100));

/**
 * Computes every §7.8 measure for a set of tasks and a period.
 * "As at" = end of the period, or now if the period includes now. Status is
 * the current status (the report reads live data; snapshots keep history).
 */
export function computeMetrics(
  tasks: MetricTask[],
  period: { start: Date; end: Date },
  now: Date,
  opts: { excludeLeaveFromOnTime?: boolean } = {},
): Metrics {
  const asAt = now.getTime() < period.end.getTime() ? now : period.end;
  const s = period.start.getTime();
  const e = period.end.getTime();
  const m: Metrics = {
    assigned: 0, done: 0, open: 0, olderOverdue: 0, pending: 0, overdue: 0, blocked: 0, inProgress: 0,
    doneOnTime: 0, onTimePct: null, completionPct: null, avgDelayHours: null, alsoCompleted: 0, verified: 0, verifiedPct: null, upcoming: 0,
  };
  let delaySum = 0;
  let delayCount = 0;
  let onTimeBase = 0;
  for (const t of tasks) {
    if (!countsInKpis(t)) continue;
    const orig = (t.originalDueAt ?? t.dueAt)?.getTime();
    const doneAtMs = t.doneAt?.getTime();
    const doneAsAt = isDone(t.status) && doneAtMs !== undefined && doneAtMs < asAt.getTime() + 1;
    const openAsAt = t.status === "CANCELLED" ? true /* missed = not done */ : !doneAsAt;
    if (orig === undefined) {
      // Personal tasks without due are excluded above; an assigned task always has a due.
      continue;
    }
    const inPeriod = orig >= s && orig < e;
    if (inPeriod) {
      m.assigned++;
      if (doneAsAt) {
        m.done++;
        if (t.status === "VERIFIED") m.verified++;
        const late = doneAtMs! > orig;
        if (!(opts.excludeLeaveFromOnTime && t.onLeaveOnDue)) {
          onTimeBase++;
          if (!late) m.doneOnTime++;
        }
        if (late) {
          delaySum += doneAtMs! - orig;
          delayCount++;
        }
      } else {
        m.open++;
      }
    } else if (orig < s && openAsAt && t.status !== "CANCELLED") {
      m.olderOverdue++;
    } else if (orig >= e && !doneAsAt && t.status !== "CANCELLED") {
      m.upcoming++;
    }
    if (!inPeriod && doneAsAt && doneAtMs! >= s && doneAtMs! < e) m.alsoCompleted++;

    const pending = (inPeriod && !doneAsAt) || (orig < s && openAsAt && t.status !== "CANCELLED");
    if (pending && t.status !== "CANCELLED") {
      m.pending++;
      const due = (t.dueAt ?? t.originalDueAt)!.getTime();
      if (due < asAt.getTime()) m.overdue++;
      if (t.status === "BLOCKED") m.blocked++;
      if (t.status === "IN_PROGRESS") m.inProgress++;
    }
  }
  // Missed (system-cancelled) tasks stay counted as assigned and not done, but are no longer pending.
  m.onTimePct = pct(m.doneOnTime, onTimeBase);
  m.completionPct = pct(m.done, m.assigned);
  m.avgDelayHours = delayCount ? Math.round((delaySum / delayCount / 3600_000) * 10) / 10 : null;
  m.verifiedPct = pct(m.verified, m.done);
  return m;
}

/** "5h" under 24 h, else days with one decimal. */
export function formatDelay(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 24) return `${Math.round(hours)}h`;
  return `${(hours / 24).toFixed(1)} days`;
}

/** Headline used by the 7 pm summary (spec §7.8). */
export function summaryHeadline(m: Metrics, label = "Today"): string {
  if (m.assigned === 0 && m.pending === 0) return `${label}: all clear. Nothing was due and nothing is pending.`;
  const parts = [`${label}: ${m.assigned} task${m.assigned === 1 ? "" : "s"}`, `${m.done} done`, `${m.pending} pending${m.overdue ? ` (${m.overdue} overdue)` : ""}`];
  if (m.blocked) parts.push(`${m.blocked} blocked`);
  return parts.join(" · ") + "." + (m.onTimePct !== null ? ` On time ${m.onTimePct}%.` : "");
}

/** Trend arrow vs previous period: completion rate difference in points. */
export function trend(curr: number | null, prev: number | null): "up" | "down" | "flat" | null {
  if (curr === null || prev === null) return null;
  if (curr - prev >= 3) return "up";
  if (prev - curr >= 3) return "down";
  return "flat";
}

/** The period of equal length right before p (for trend arrows). */
export function previousPeriod(p: Period): Period {
  const len = daysBetweenKeys(p.fromKey, p.toKey) + 1;
  const toKey = addDaysKey(p.fromKey, -1);
  const fromKey = addDaysKey(toKey, -(len - 1));
  return { key: "custom", fromKey, toKey, start: istStartOfDay(fromKey), end: istStartOfDay(addDaysKey(toKey, 1)), label: "Previous" };
}

// ─── Recurrence (spec §7.3) ───────────────────────────────────────────────

export type RecurrenceLike = {
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  interval: number;
  byWeekdays: number[]; // ISO 1 = Monday
  byMonthDay: number | null;
  startDate: string; // date key
  endDate?: string | null;
  pausedAt?: Date | null;
};

/** Does the rule produce an occurrence on dateKey (before working-day checks)? */
export function occursOn(rule: RecurrenceLike, dateKey: string): boolean {
  if (rule.pausedAt) return false;
  if (dateKey < rule.startDate) return false;
  if (rule.endDate && dateKey > rule.endDate) return false;
  const interval = Math.max(1, rule.interval || 1);
  switch (rule.frequency) {
    case "DAILY":
      return daysBetweenKeys(rule.startDate, dateKey) % interval === 0;
    case "WEEKLY": {
      const days = rule.byWeekdays.length ? rule.byWeekdays : [isoWeekdayOfKey(rule.startDate)];
      if (!days.includes(isoWeekdayOfKey(dateKey))) return false;
      const weeks = Math.floor(daysBetweenKeys(weekStartKey(rule.startDate), weekStartKey(dateKey)) / 7);
      return weeks % interval === 0;
    }
    case "MONTHLY": {
      const want = rule.byMonthDay ?? Number(rule.startDate.slice(8, 10));
      const last = Number(lastDayOfMonth(`${dateKey.slice(0, 7)}-01`).slice(8, 10));
      const day = Number(dateKey.slice(8, 10));
      if (day !== Math.min(want, last)) return false;
      const months = (Number(dateKey.slice(0, 4)) - Number(rule.startDate.slice(0, 4))) * 12 + Number(dateKey.slice(5, 7)) - Number(rule.startDate.slice(5, 7));
      return months % interval === 0;
    }
  }
}

/** "Daily", "Weekly on Mon, Wed", "Monthly on day 5". */
export function describeRecurrence(rule: Pick<RecurrenceLike, "frequency" | "interval" | "byWeekdays" | "byMonthDay">): string {
  const every = rule.interval > 1 ? `Every ${rule.interval} ` : "";
  const names = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  if (rule.frequency === "DAILY") return rule.interval > 1 ? `${every}days` : "Daily";
  if (rule.frequency === "WEEKLY") {
    const days = [...rule.byWeekdays].sort((a, b) => a - b);
    const list = days.length === 5 && days.join() === "1,2,3,4,5" ? "weekdays" : days.map((d) => names[d]).join(", ");
    return rule.interval > 1 ? `${every}weeks on ${list}` : `Weekly on ${list || "the start day"}`;
  }
  return `${rule.interval > 1 ? `${every}months` : "Monthly"} on day ${rule.byMonthDay ?? "—"}`;
}

// ─── Durations and hours (spec §8.1) ──────────────────────────────────────

/** "1.5" / "1:30" / "90m" / "2h" -> minutes; null when unreadable. */
export function parseHours(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{1,2}):(\d{1,2})$/))) {
    const min = Number(m[2]);
    if (min >= 60) return null;
    return Number(m[1]) * 60 + min;
  }
  if ((m = s.match(/^(\d+(?:\.\d+)?)\s*h(?:\s*(\d+)\s*m)?$/))) return Math.round(Number(m[1]) * 60 + Number(m[2] ?? 0));
  if ((m = s.match(/^(\d+)\s*m$/))) return Number(m[1]);
  if ((m = s.match(/^\d+(?:\.\d+)?$/))) return Math.round(Number(s) * 60);
  return null;
}

/** 497 -> "8h 17m", 60 -> "1h", 30 -> "30m", 0 -> "0h". */
export function formatMinutes(min: number | null | undefined): string {
  if (min === null || min === undefined) return "—";
  const sign = min < 0 ? "-" : "";
  const a = Math.abs(Math.round(min));
  const h = Math.floor(a / 60);
  const mm = a % 60;
  if (h === 0 && mm === 0) return "0h";
  if (h === 0) return `${sign}${mm}m`;
  return mm ? `${sign}${h}h ${mm}m` : `${sign}${h}h`;
}

/** Hours as a decimal for exports: 90 -> 1.5. */
export const minutesToDecimal = (min: number) => Math.round((min / 60) * 100) / 100;

export const MIN_ENTRY_MINUTES = 15;
export const MAX_DAY_MINUTES = 24 * 60;

export type EntryValidation = { ok: true } | { ok: false; reason: string };

export function validateEntry(input: {
  minutes: number;
  workDate: string;
  today: string;
  dayTotalOtherMinutes: number;
  onFullLeave?: boolean;
  halfDayCapMinutes?: number | null;
}): EntryValidation {
  if (!Number.isFinite(input.minutes) || input.minutes < MIN_ENTRY_MINUTES) return { ok: false, reason: `Minimum is ${MIN_ENTRY_MINUTES} minutes.` };
  if (input.workDate > input.today) return { ok: false, reason: "You can't log time for a future date." };
  if (input.onFullLeave) return { ok: false, reason: "You're on leave that day." };
  const total = input.dayTotalOtherMinutes + input.minutes;
  if (total > MAX_DAY_MINUTES) return { ok: false, reason: "A day can't have more than 24 hours." };
  if (input.halfDayCapMinutes && total > input.halfDayCapMinutes) return { ok: false, reason: `Half-day leave: at most ${formatMinutes(input.halfDayCapMinutes)} that day.` };
  return { ok: true };
}

// ─── Timesheet gap flags (spec §8.2) ──────────────────────────────────────

export type GapFlag = "ok" | "amber" | "red" | "incomplete" | "none";

/**
 * amber: logged more than 60 min below device hours; red: logged above device
 * hours by more than 15 min. "incomplete" when the device day is missing a punch.
 */
export function gapFlag(
  loggedMinutes: number,
  deviceMinutes: number | null,
  opts: { amberGapMinutes?: number; redOverMinutes?: number; incomplete?: boolean } = {},
): GapFlag {
  if (opts.incomplete) return "incomplete";
  if (deviceMinutes === null) return loggedMinutes > 0 ? "none" : "none";
  const amber = opts.amberGapMinutes ?? 60;
  const red = opts.redOverMinutes ?? 15;
  if (loggedMinutes - deviceMinutes > red) return "red";
  if (deviceMinutes - loggedMinutes > amber) return "amber";
  return "ok";
}

export type TimesheetStatusKey = "DRAFT" | "SUBMITTED" | "RETURNED" | "APPROVED" | "WITHDRAWN";

export const TIMESHEET_STATUS_LABEL: Record<TimesheetStatusKey, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  RETURNED: "Returned",
  APPROVED: "Approved",
  WITHDRAWN: "Withdrawn",
};

/** Entries can be edited only in these states (spec §8.3 lock after approval). */
export const isTimesheetEditable = (s: TimesheetStatusKey) => s === "DRAFT" || s === "RETURNED" || s === "WITHDRAWN";

/** Cost of an entry in paise = minutes × rate per hour. */
export const costPaise = (minutes: number, ratePaisePerHour: number) => Math.round((minutes * ratePaisePerHour) / 60);

/** Cost rate per hour from monthly CTC (₹) ÷ standard hours (default 208). */
export const costRatePaisePerHour = (monthlyCtcRupees: number, standardHours = 208) => Math.round((monthlyCtcRupees * 100) / standardHours);
