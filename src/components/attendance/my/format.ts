// Small helpers for the "My attendance" screen (client-safe: no server imports).
import type { DayCell } from "@/lib/services/attendance/views";
import { fmtMinutes } from "@/components/attendance/status";

export type Tone = "neutral" | "primary" | "success" | "warning" | "danger" | "info" | "accent";

export function addDaysYmd(ymd: string, n: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "09:30" or "9:30" -> minutes after midnight. */
export function toMin(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** A shift whose end is before its start runs past midnight. */
export function isNightShift(shift: DayCell["shift"]) {
  return !!shift && toMin(shift.end) < toMin(shift.start);
}

/** 8 -> "8", 7.5 -> "7.5" */
export function fmtDays(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** Today, before the first punch has come in: don't shout "Absent" yet. */
export function notInYet(d: DayCell, today: string) {
  return d.date === today && !d.firstIn && (d.status === "ABSENT" || d.status === "MISSED_PUNCH" || d.status === null);
}

/** The short flags shown in list view and the day sheet. */
export function dayFlags(d: DayCell): { label: string; tone: Tone }[] {
  const f: { label: string; tone: Tone }[] = [];
  if (d.isInProgress && d.firstIn) f.push({ label: "At work now", tone: "primary" });
  if (d.isLate) f.push({ label: `Late ${fmtMinutes(d.lateMinutes, true)}`, tone: "warning" });
  if (d.isEarlyOut) f.push({ label: d.earlyMinutes ? `Left early ${fmtMinutes(d.earlyMinutes, true)}` : "Left early", tone: "warning" });
  if (d.isMissedPunch && !d.isInProgress) f.push({ label: "Missed punch", tone: "danger" });
  if (d.otMinutes > 0) f.push({ label: `OT ${fmtMinutes(d.otMinutes)}`, tone: "info" });
  if (d.pending) f.push({ label: "Fix waiting", tone: "accent" });
  if (d.pendingPunch) f.push({ label: "Phone punch waiting", tone: "accent" });
  if (d.isRegularised && !d.pending) f.push({ label: "Fixed", tone: "success" });
  return f;
}

export const KIND_LABEL: Record<string, string> = {
  FIX_PUNCH: "Fix punches",
  ON_DUTY: "On duty",
  WFH: "Work from home",
  EXEMPT: "Count as present",
  MARK_STATUS: "Marked by manager",
};

export const REQ_STATUS: Record<string, { label: string; tone: Tone }> = {
  PENDING: { label: "Waiting", tone: "warning" },
  APPROVED: { label: "Approved", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
  WITHDRAWN: { label: "Withdrawn", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export const HALF_LABEL: Record<string, string> = { FULL: "Full day", FIRST: "First half", SECOND: "Second half" };

/** Statuses on which "Count as present" (EXEMPT) is offered. */
export const EXEMPT_STATUSES = ["ABSENT", "MISSED_PUNCH", "HALF_DAY"];

/** One line under "Fix this day" saying what a fix can do for this day. */
export function dayActionLabel(d: DayCell) {
  if (d.isMissedPunch || d.status === "MISSED_PUNCH") return d.firstIn && !d.lastOut ? "Add the missing out time, or count the day as present." : "Add the missing punch, or count the day as present.";
  if (d.status === "ABSENT") return "Add your punch times, mark on duty or work from home, or count as present.";
  if (d.status === "HALF_DAY") return "Correct your times, or count the day as present.";
  if (d.isLate || d.isEarlyOut) return "Correct a wrong in or out time, or mark on duty.";
  return "Correct a punch, or mark on duty or work from home.";
}

/** A timestamp's calendar date in India (IST, +05:30). */
export function istYmd(t: Date | string) {
  return new Date(new Date(t).getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
