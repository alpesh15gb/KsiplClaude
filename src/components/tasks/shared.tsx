// Small building blocks shared by every tasks/timesheets screen (ui-guide §7.6, §12.1).
// Server-safe (no hooks), so server and client components can both use them.
import * as React from "react";
import Link from "next/link";
import { StatusPill } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import {
  STATUS_LABEL,
  PRIORITY_LABEL,
  TIMESHEET_STATUS_LABEL,
  formatMinutes,
  isOverdue,
  istDateKey,
  istTime,
  addDaysKey,
  type TaskStatusKey,
  type PriorityKey,
  type TimesheetStatusKey,
} from "@/lib/services/tasks/core";

type Tone = "neutral" | "primary" | "success" | "warning" | "danger" | "info" | "accent";

export const TASK_STATUS_TONE: Record<TaskStatusKey, Tone> = {
  TODO: "neutral",
  IN_PROGRESS: "info",
  BLOCKED: "warning",
  DONE: "success",
  VERIFIED: "success",
  CANCELLED: "neutral",
};

/** Status pill with an Overdue variant when an open task is past its due time. */
export function TaskStatusPill({ status, dueAt, now, verificationRequired, className }: { status: string; dueAt?: Date | string | null; now?: Date; verificationRequired?: boolean; className?: string }) {
  const s = status as TaskStatusKey;
  const due = dueAt ? new Date(dueAt) : null;
  if (due && isOverdue({ status: s, dueAt: due }, now ?? new Date())) {
    return <StatusPill tone="danger" className={className}>{s === "BLOCKED" ? "Blocked · overdue" : "Overdue"}</StatusPill>;
  }
  if (s === "DONE" && verificationRequired) return <StatusPill tone="accent" className={className}>Done · to check</StatusPill>;
  return <StatusPill tone={TASK_STATUS_TONE[s] ?? "neutral"} className={className}>{STATUS_LABEL[s] ?? status}</StatusPill>;
}

export function PriorityTag({ priority, className }: { priority: string; className?: string }) {
  if (priority === "NORMAL") return null;
  const p = priority as PriorityKey;
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", p === "HIGH" ? "text-danger" : "text-fg-muted", className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", p === "HIGH" ? "bg-danger" : "bg-muted")} />
      {PRIORITY_LABEL[p]} priority
    </span>
  );
}

/** "Due today 6:30 pm", "Due tomorrow", "Due 12 Dec", "2 days overdue". */
export function dueText(dueAt: Date | string | null | undefined, status: string, now = new Date()): string {
  if (!dueAt) return "No due date";
  const due = new Date(dueAt);
  const today = istDateKey(now);
  const key = istDateKey(due);
  const time = istTime(due);
  const t12 = to12h(time);
  if ((status === "TODO" || status === "IN_PROGRESS" || status === "BLOCKED") && due < now) {
    const days = Math.floor((now.getTime() - due.getTime()) / 86400_000);
    if (days < 1) return `Overdue since ${t12}`;
    return `${days} day${days === 1 ? "" : "s"} overdue`;
  }
  if (key === today) return `Due today ${t12}`;
  if (key === addDaysKey(today, 1)) return `Due tomorrow ${t12}`;
  return `Due ${formatShortDate(key)}`;
}

export function to12h(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  const ap = h >= 12 ? "pm" : "am";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return m ? `${hh}:${String(m).padStart(2, "0")} ${ap}` : `${hh} ${ap}`;
}

/** "10 Dec" from a YYYY-MM-DD key; "10 Dec 2026" with year. */
export function formatShortDate(key: string, withYear = false) {
  return new Date(`${key}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}

export function PersonChip({ name, photoUrl, sub, href, size = 32, className }: { name: string; photoUrl?: string | null; sub?: React.ReactNode; href?: string; size?: number; className?: string }) {
  const body = (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <Avatar name={name} src={photoUrl} size={size} />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-fg">{name}</span>
        {sub ? <span className="block truncate text-xs text-fg-muted">{sub}</span> : null}
      </span>
    </span>
  );
  return href ? (
    <Link href={href} className="rounded-md hover:bg-subtle focus-visible:outline-2">
      {body}
    </Link>
  ) : (
    body
  );
}

export type BarCounts = { done: number; inProgress: number; todo: number; blocked: number; overdue: number };

/** Stacked bar: done · in progress · to do · blocked · overdue (colour + legend, ui-guide §8). */
export function StackedBar({ counts, className, label }: { counts: BarCounts; className?: string; label?: string }) {
  const total = counts.done + counts.inProgress + counts.todo + counts.blocked + counts.overdue;
  const seg = [
    { k: "done", v: counts.done, c: "bg-success" },
    { k: "inProgress", v: counts.inProgress, c: "bg-info" },
    { k: "todo", v: counts.todo, c: "bg-muted/60" },
    { k: "blocked", v: counts.blocked, c: "bg-warning" },
    { k: "overdue", v: counts.overdue, c: "bg-danger" },
  ];
  return (
    <div
      role="img"
      aria-label={label ?? `${counts.done} done, ${counts.inProgress} in progress, ${counts.todo} to do, ${counts.blocked} blocked, ${counts.overdue} overdue`}
      className={cn("flex h-2 w-full overflow-hidden rounded-full bg-subtle", className)}
    >
      {total > 0 ? seg.map((s) => (s.v ? <span key={s.k} className={s.c} style={{ width: `${(s.v / total) * 100}%` }} /> : null)) : null}
    </div>
  );
}

export function BarLegend({ className }: { className?: string }) {
  const items = [
    ["bg-success", "Done"],
    ["bg-info", "In progress"],
    ["bg-muted/60", "To do"],
    ["bg-warning", "Blocked"],
    ["bg-danger", "Overdue"],
  ];
  return (
    <div className={cn("flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-muted", className)}>
      {items.map(([c, l]) => (
        <span key={l} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={cn("size-2 rounded-full", c)} />
          {l}
        </span>
      ))}
    </div>
  );
}

export const TIMESHEET_TONE: Record<TimesheetStatusKey | "NOT_STARTED", Tone> = {
  DRAFT: "neutral",
  SUBMITTED: "info",
  RETURNED: "warning",
  APPROVED: "success",
  WITHDRAWN: "neutral",
  NOT_STARTED: "neutral",
};

export function TimesheetStatusPill({ status, className }: { status: string; className?: string }) {
  const s = status as TimesheetStatusKey | "NOT_STARTED";
  const label = s === "NOT_STARTED" ? "Not started" : s === "SUBMITTED" ? "Waiting for approval" : TIMESHEET_STATUS_LABEL[s as TimesheetStatusKey];
  return <StatusPill tone={TIMESHEET_TONE[s] ?? "neutral"} className={className}>{label ?? status}</StatusPill>;
}

export function Hours({ minutes, className }: { minutes: number | null | undefined; className?: string }) {
  return <span className={cn("tnum", className)}>{minutes === null || minutes === undefined ? "—" : formatMinutes(minutes)}</span>;
}

/** Percent with a muted dash when there's nothing to measure. */
export function Pct({ value, className }: { value: number | null | undefined; className?: string }) {
  return <span className={cn("tnum", className)}>{value === null || value === undefined ? "—" : `${value}%`}</span>;
}
