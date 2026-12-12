// Attendance status: letter + colour + label, the one place every attendance screen takes them from
// (ui-guide §12.1: always colour + letter, pending fix = dashed border).
import { cn } from "@/lib/utils";

export type DayStatus =
  | "PRESENT" | "HALF_DAY" | "ABSENT" | "MISSED_PUNCH" | "WEEKLY_OFF" | "HOLIDAY" | "WEEKLY_OFF_WORKED" | "HOLIDAY_WORKED"
  | "ON_LEAVE" | "ON_DUTY" | "WORK_FROM_HOME" | "NOT_JOINED" | "SEPARATED";

type Meta = { letter: string; label: string; cls: string; dot: string };

export const STATUS_META: Record<DayStatus, Meta> = {
  PRESENT: { letter: "P", label: "Present", cls: "bg-success-soft text-success border-success/30", dot: "bg-success" },
  HALF_DAY: { letter: "HD", label: "Half day", cls: "bg-warning-soft text-warning border-warning/30", dot: "bg-warning" },
  ABSENT: { letter: "A", label: "Absent", cls: "bg-danger-soft text-danger border-danger/30", dot: "bg-danger" },
  MISSED_PUNCH: { letter: "MP", label: "Missed punch", cls: "bg-surface text-danger border-danger border-dashed", dot: "bg-danger" },
  WEEKLY_OFF: { letter: "WO", label: "Week off", cls: "bg-surface text-fg-muted border-border", dot: "bg-muted" },
  HOLIDAY: { letter: "H", label: "Holiday", cls: "bg-subtle text-fg-muted border-border", dot: "bg-muted" },
  WEEKLY_OFF_WORKED: { letter: "WOP", label: "Worked on week off", cls: "bg-success-soft text-success border-success/30", dot: "bg-success" },
  HOLIDAY_WORKED: { letter: "HP", label: "Worked on holiday", cls: "bg-success-soft text-success border-success/30", dot: "bg-success" },
  ON_LEAVE: { letter: "LV", label: "On leave", cls: "bg-info-soft text-info border-info/30", dot: "bg-info" },
  ON_DUTY: { letter: "OD", label: "On duty", cls: "bg-primary-soft text-primary border-primary/30", dot: "bg-primary" },
  WORK_FROM_HOME: { letter: "WFH", label: "Work from home", cls: "bg-primary-soft text-primary border-primary/30", dot: "bg-primary" },
  NOT_JOINED: { letter: "–", label: "Before joining", cls: "bg-surface text-fg-muted/60 border-transparent", dot: "bg-muted" },
  SEPARATED: { letter: "–", label: "After leaving", cls: "bg-surface text-fg-muted/60 border-transparent", dot: "bg-muted" },
};

export function statusMeta(status: string | null | undefined): Meta | null {
  return status && status in STATUS_META ? STATUS_META[status as DayStatus] : null;
}

/** The letter to show: leave shows its type code (CL, SL ...), everything else the status letter. */
export function statusLetter(status: string | null | undefined, code?: string | null) {
  if (status === "ON_LEAVE" && code) return code;
  return statusMeta(status)?.letter ?? "";
}

export function StatusPill({ status, code, late, pending, size = "md", className }: {
  status: string | null | undefined; code?: string | null; late?: boolean; pending?: boolean; size?: "sm" | "md"; className?: string;
}) {
  const m = statusMeta(status);
  if (!m) return <span className={cn("inline-flex items-center rounded-md border border-dashed border-border px-1.5 text-xs text-fg-muted", className)}>…</span>;
  return (
    <span
      title={`${m.label}${late ? ", late" : ""}${pending ? ", fix waiting for approval" : ""}`}
      className={cn(
        "relative inline-flex items-center justify-center gap-1 rounded-md border font-semibold tabular-nums",
        size === "sm" ? "h-6 min-w-7 px-1 text-[11px]" : "h-7 min-w-9 px-2 text-xs",
        m.cls, pending && "border-dashed border-fg-muted", className,
      )}
    >
      {statusLetter(status, code)}
      {late ? <span aria-hidden className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-warning ring-2 ring-surface" /> : null}
    </span>
  );
}

export function StatusLegend({ className }: { className?: string }) {
  const keys: DayStatus[] = ["PRESENT", "ABSENT", "HALF_DAY", "MISSED_PUNCH", "ON_LEAVE", "ON_DUTY", "HOLIDAY", "WEEKLY_OFF"];
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-fg-muted", className)}>
      {keys.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5"><StatusPill status={k} size="sm" /> {STATUS_META[k].label}</span>
      ))}
      <span className="inline-flex items-center gap-1.5"><StatusPill status="PRESENT" size="sm" late /> Late</span>
      <span className="inline-flex items-center gap-1.5"><StatusPill status="PRESENT" size="sm" pending /> Fix waiting</span>
    </div>
  );
}

// ── formatting (ui-guide §11: "10 Dec 2026", 12-hour times, "8h 17m") ──

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "2026-12-10" -> "10 Dec 2026" */
export function fmtDate(ymd: string, opts: { weekday?: boolean; year?: boolean } = {}) {
  const [y, m, d] = ymd.split("-").map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${opts.weekday ? `${wd}, ` : ""}${d} ${MONTHS[m - 1]}${opts.year === false ? "" : ` ${y}`}`;
}
export const weekdayOf = (ymd: string) => WEEKDAYS[new Date(`${ymd}T00:00:00Z`).getUTCDay()];
/** "2026-12" -> "December 2026" */
export function fmtMonth(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}
/** wall clock "yyyy-MM-dd HH:mm:ss" or "HH:mm" -> "9:42 AM" */
export function fmtTime(wall: string | null | undefined) {
  if (!wall) return "";
  const t = wall.length > 8 ? wall.slice(11, 16) : wall.slice(0, 5);
  const h = Number(t.slice(0, 2)), m = t.slice(3, 5);
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}
/** minutes -> "8h 17m" ("—" for 0 unless zero=true) */
export function fmtMinutes(min: number, zero = false) {
  if (!min && !zero) return "—";
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
export function shiftMonth(ym: string, n: number) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
