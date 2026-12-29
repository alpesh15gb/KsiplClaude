// Building blocks shared by the Timesheets screens (spec §8, ui-guide §7.7).
// Server-safe (no hooks): week labels, flag pills, line grouping.
import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowDownUp, Check, ChevronLeft, ChevronRight, Clock3, MinusCircle } from "lucide-react";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { addDaysKey, formatMinutes, istDateKey, istTime, weekdayOfKey, type GapFlag } from "@/lib/services/tasks/core";
import { formatShortDate, to12h } from "./shared";
import type { weekView } from "@/lib/services/tasks/timesheets";
import type { TaskOption } from "@/lib/services/tasks/admin";
import { qsItemLabel, qsKindShort, stageLabel } from "@/shared/qs";

export type WeekView = Awaited<ReturnType<typeof weekView>>;
export type WeekEntry = WeekView["entries"][number];
export type WeekDay = WeekView["days"][number];
export type { TaskOption };

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WD_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const weekdayShort = (key: string) => WD[weekdayOfKey(key)];
export const weekdayLong = (key: string) => WD_LONG[weekdayOfKey(key)];
/** "Wed, 09 Dec" */
export const dayLabel = (key: string) => `${weekdayShort(key)}, ${formatShortDate(key)}`;

/** "07 Dec – 13 Dec 2026", or "Wed, 09 Dec 2026" for a daily period. */
export function periodLabel(range: { fromKey: string; toKey: string }) {
  if (range.fromKey === range.toKey) return `${weekdayShort(range.fromKey)}, ${formatShortDate(range.fromKey, true)}`;
  return `${formatShortDate(range.fromKey)} – ${formatShortDate(range.toKey, true)}`;
}

/** "09 Dec, 5:40 pm" in IST. */
export function istDateTime(d: Date | string | null | undefined) {
  if (!d) return "";
  const at = new Date(d);
  return `${formatShortDate(istDateKey(at))}, ${to12h(istTime(at))}`;
}

/** "9:42 am–6:59 pm" from device "HH:mm" values. */
export function punchRange(firstIn: string | null, lastOut: string | null) {
  if (!firstIn) return null;
  return lastOut ? `${to12h(firstIn)}–${to12h(lastOut)}` : `In ${to12h(firstIn)}, no out punch`;
}

// ─── Flags ────────────────────────────────────────────────────────────────

export function flagText(flag: GapFlag, logged: number, device: number | null): string | null {
  if (flag === "amber") return `Logged ${formatMinutes(Math.max(0, (device ?? 0) - logged))} less than device`;
  if (flag === "red") return `More than device by ${formatMinutes(Math.max(0, logged - (device ?? 0)))}`;
  if (flag === "incomplete") return "Missing punch";
  if (flag === "ok") return "Matches device";
  return null;
}

/** Colour + word, always (ui-guide §12.1). */
export function FlagPill({ flag, logged, device, short, className }: { flag: GapFlag; logged: number; device: number | null; short?: boolean; className?: string }) {
  const text = flagText(flag, logged, device);
  if (!text) return null;
  const shortText = flag === "amber" ? `${formatMinutes(Math.max(0, (device ?? 0) - logged))} less` : flag === "red" ? "More than device" : flag === "ok" ? "Matches" : text;
  const body = short ? shortText : text;
  if (flag === "incomplete") {
    return (
      <StatusPill title={text} className={cn("border border-dashed border-danger bg-transparent text-danger", className)}>
        <MinusCircle className="size-3" aria-hidden />
        {body}
      </StatusPill>
    );
  }
  const tone = flag === "amber" ? "warning" : flag === "red" ? "danger" : "success";
  const Icon = flag === "ok" ? Check : flag === "red" ? AlertTriangle : ArrowDownUp;
  return (
    <StatusPill tone={tone} title={text} className={className}>
      <Icon className="size-3" aria-hidden />
      {body}
    </StatusPill>
  );
}

export type DayDot = "empty" | "logged" | "amber" | "red" | "future" | "off";

export function dayDot(d: WeekDay): DayDot {
  if (d.future) return "future";
  if (d.flag === "red" || d.flag === "incomplete") return "red";
  if (d.flag === "amber") return "amber";
  if (d.loggedMinutes > 0) return "logged";
  return d.weekOff ? "off" : "empty";
}

export const DOT_CLASS: Record<DayDot, string> = {
  empty: "border border-muted bg-transparent",
  logged: "bg-success",
  amber: "bg-warning",
  red: "bg-danger",
  future: "bg-transparent",
  off: "bg-muted/40",
};

// ─── Lines (grid rows) ────────────────────────────────────────────────────

export type LineKind = "task" | "project" | "note";

export type Line = {
  key: string;
  kind: LineKind;
  taskId: string | null;
  projectId: string | null;
  activityId: string | null;
  note: string | null;
  title: string;
  sub: string | null;
  taskStatus: string | null;
  cells: Record<string, WeekEntry[]>;
  total: number;
};

export type ProjectLite = { id: string; code: string; name: string };
export type ActivityLite = { id: string; code: string; name: string };

export function lineKeyOf(e: { task: { id: string } | null; projectId: string | null; activity: { id: string } | null; note: string | null; qsKind?: string | null; qsItem?: { id?: string } | null }) {
  if (e.task) return `t:${e.task.id}`;
  if (e.qsKind) return `q:${e.projectId ?? ""}:${e.qsKind}:${e.qsItem?.id ?? ""}`;
  if (e.projectId || e.activity) return `p:${e.projectId ?? ""}:${e.activity?.id ?? ""}`;
  return `n:${(e.note ?? "").trim().toLowerCase()}`;
}

export function projectLabel(p: ProjectLite | undefined | null) {
  return p ? `${p.name}` : null;
}

export type LineSeed = {
  taskId: string | null;
  taskTitle?: string | null;
  taskStatus?: string | null;
  projectId: string | null;
  activityId: string | null;
  note: string | null;
  qsKind?: string | null;
  qsStage?: string | null;
  qsItem?: { refNo: string | null; title: string } | null;
};

/** The describeLine seed of a saved entry. */
export function entrySeed(e: { task: { id: string; title: string } | null; projectId: string | null; activity: { id: string } | null; note: string | null; qsKind?: string | null; qsStage?: string | null; qsItem?: { refNo: string | null; title: string } | null }): LineSeed {
  return { taskId: e.task?.id ?? null, taskTitle: e.task?.title, projectId: e.projectId, activityId: e.activity?.id ?? null, note: e.note, qsKind: e.qsKind ?? null, qsStage: e.qsStage ?? null, qsItem: e.qsItem ?? null };
}

/** "RA bill · RA-07 · Block C" for a QS line, or null. */
export function qsTitle(seed: Pick<LineSeed, "qsKind" | "qsItem">) {
  if (!seed.qsKind) return null;
  return [qsKindShort(seed.qsKind), seed.qsItem ? qsItemLabel(seed.qsItem) : null].filter(Boolean).join(" · ");
}

export function describeLine(seed: LineSeed, projects: Map<string, ProjectLite>, activities: Map<string, ActivityLite>): { kind: LineKind; title: string; sub: string | null } {
  const proj = seed.projectId ? projects.get(seed.projectId) : null;
  const act = seed.activityId ? activities.get(seed.activityId) : null;
  const qs = qsTitle(seed);
  if (qs && !seed.taskId) {
    const stage = seed.qsKind && seed.qsStage ? `Moved to ${stageLabel(seed.qsKind, seed.qsStage)}` : null;
    return { kind: "project", title: qs, sub: [proj?.name, stage, seed.note].filter(Boolean).join(" · ") || null };
  }
  if (seed.taskId) return { kind: "task", title: seed.taskTitle ?? "Task", sub: proj ? `${proj.code} · ${proj.name}` : null };
  if (proj || act) {
    const title = [proj?.name, act?.name].filter(Boolean).join(" · ") || "Project";
    return { kind: "project", title, sub: seed.note ?? (proj ? proj.code : null) };
  }
  return { kind: "note", title: seed.note || "Other work", sub: null };
}

export function buildLines(entries: WeekEntry[], projects: ProjectLite[], activities: ActivityLite[]): Line[] {
  const pm = new Map(projects.map((p) => [p.id, p]));
  const am = new Map(activities.map((a) => [a.id, a]));
  const lines = new Map<string, Line>();
  for (const e of entries) {
    const key = lineKeyOf(e);
    let line = lines.get(key);
    if (!line) {
      const d = describeLine(entrySeed(e), pm, am);
      if (e.activity && !am.has(e.activity.id) && d.kind === "project") d.title = [pm.get(e.projectId ?? "")?.name, e.activity.name].filter(Boolean).join(" · ");
      line = { key, kind: d.kind, taskId: e.task?.id ?? null, projectId: e.projectId, activityId: e.activity?.id ?? null, note: e.task ? null : e.note, title: d.title, sub: d.sub, taskStatus: e.task?.status ?? null, cells: {}, total: 0 };
      lines.set(key, line);
    }
    (line.cells[e.workDate] ??= []).push(e);
    line.total += e.minutes;
    if (!e.task && e.note && line.kind === "project") {
      line.note = e.note;
      line.sub = e.note;
    }
  }
  return [...lines.values()];
}

// ─── Navigation ───────────────────────────────────────────────────────────

/** Prev / next / "This week" for any period length; links keep the page's other params. */
export function PeriodNav({ range, navBase, today, className }: { range: { fromKey: string; toKey: string; days: string[] }; navBase: string; today: string; className?: string }) {
  const len = range.days.length;
  const prev = addDaysKey(range.fromKey, -len);
  const next = addDaysKey(range.fromKey, len);
  const isCurrent = today >= range.fromKey && today <= range.toKey;
  const href = (k: string | null) => (k ? `${navBase}week=${k}` : navBase.replace(/[?&]$/, "") || "?");
  const unit = len === 1 ? "day" : "week";
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Link href={href(prev)} aria-label={`Previous ${unit}`} className={buttonVariants({ variant: "secondary", size: "icon" })} scroll={false}>
        <ChevronLeft />
      </Link>
      <div className="min-w-40 px-2 text-center text-sm font-semibold tnum sm:text-[15px]">{periodLabel(range)}</div>
      <Link href={href(next)} aria-label={`Next ${unit}`} className={buttonVariants({ variant: "secondary", size: "icon" })} scroll={false}>
        <ChevronRight />
      </Link>
      {!isCurrent && (
        <Link href={href(null)} className={buttonVariants({ variant: "tertiary", size: "sm" })} scroll={false}>
          {len === 1 ? "Today" : "This week"}
        </Link>
      )}
    </div>
  );
}

/** Small "Logged vs device" summary numbers. */
export function Metric({ label, value, hint, tone, className }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "default" | "warning" | "danger" | "success"; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={cn("mt-0.5 text-[20px] leading-7 font-semibold tnum lg:text-[22px]", tone === "warning" && "text-warning", tone === "danger" && "text-danger", tone === "success" && "text-success")}>{value}</div>
      {hint ? <div className="truncate text-xs text-fg-muted">{hint}</div> : null}
    </div>
  );
}

export function SourceTag({ source }: { source: string }) {
  if (source === "TEAM_ENTRY") return <span className="inline-flex items-center gap-1 text-xs text-fg-muted">Entered by your supervisor</span>;
  if (source === "TASK_DONE") return <span className="inline-flex items-center gap-1 text-xs text-fg-muted"><Clock3 className="size-3" aria-hidden /> From a finished task</span>;
  if (source === "COPIED") return <span className="text-xs text-fg-muted">Copied from last week</span>;
  return null;
}

export const MODE_LABEL: Record<string, string> = { OFF: "Off", TASK: "Task-based", DAILY_SUMMARY: "Daily summary", SITE: "Site-based", QS: "QS (bills, work orders, reports)" };
