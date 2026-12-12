"use client";
// Month grid, Monday first. Each cell: day number, status letter + colour (late dot, dashed when a fix waits),
// in/out times on wide screens. At phone width the cell shrinks to the number and the letter.
import type { DayCell } from "@/lib/services/attendance/views";
import { StatusPill, statusMeta, fmtDate, fmtTime, fmtMinutes } from "@/components/attendance/status";
import { cn } from "@/lib/utils";
import { notInYet } from "./format";

const WEEK = [
  { short: "M", long: "Mon" }, { short: "T", long: "Tue" }, { short: "W", long: "Wed" }, { short: "T", long: "Thu" },
  { short: "F", long: "Fri" }, { short: "S", long: "Sat" }, { short: "S", long: "Sun" },
];

const OFF = new Set(["WEEKLY_OFF", "HOLIDAY", "NOT_JOINED", "SEPARATED"]);

export function MonthCalendar({ days, today, onOpen }: { days: DayCell[]; today: string; onOpen: (date: string) => void }) {
  if (!days.length) return null;
  const lead = (new Date(`${days[0].date}T00:00:00Z`).getUTCDay() + 6) % 7;
  const trail = (7 - ((lead + days.length) % 7)) % 7;
  return (
    <div>
      <div className="mb-1.5 grid grid-cols-7 gap-1 sm:gap-2" aria-hidden>
        {WEEK.map((w, i) => (
          <div key={i} className={cn("text-center text-[11px] font-medium tracking-wide text-fg-muted uppercase sm:text-xs", i >= 5 && "text-fg-muted/70")}>
            <span className="sm:hidden">{w.short}</span>
            <span className="hidden sm:inline">{w.long}</span>
          </div>
        ))}
      </div>
      <div aria-label="Days of the month" className="grid grid-cols-7 gap-1 sm:gap-2">
        {Array.from({ length: lead }, (_, i) => <div key={`l${i}`} aria-hidden />)}
        {days.map((d) => <Cell key={d.date} d={d} today={today} onOpen={onOpen} />)}
        {Array.from({ length: trail }, (_, i) => <div key={`t${i}`} aria-hidden />)}
      </div>
    </div>
  );
}

function Cell({ d, today, onOpen }: { d: DayCell; today: string; onOpen: (date: string) => void }) {
  const n = Number(d.date.slice(8, 10));
  const isToday = d.date === today;
  const future = d.date > today;
  const waitingToday = notInYet(d, today);
  const off = d.status ? OFF.has(d.status) : false;
  const meta = statusMeta(d.status);

  if (future) {
    return (
      <div aria-label={`${fmtDate(d.date, { weekday: true })}, not yet`} className="flex min-h-14 flex-col rounded-[10px] border border-dashed border-border/70 px-1 py-1 sm:min-h-[84px] sm:p-2 lg:min-h-[96px]">
        <span className="tnum text-[11px] text-fg-muted/60 sm:text-xs">{n}</span>
      </div>
    );
  }

  const label = [
    fmtDate(d.date, { weekday: true }),
    waitingToday ? "no punch yet" : meta?.label ?? "not worked out yet",
    d.isLate ? `late ${fmtMinutes(d.lateMinutes, true)}` : null,
    d.pending ? "fix waiting for approval" : null,
    d.pendingPunch ? "phone punch waiting" : null,
  ].filter(Boolean).join(", ");

  const detail = d.holidayName ?? (d.firstIn ? `${fmtTime(d.firstIn)} – ${d.lastOut ? fmtTime(d.lastOut) : d.isInProgress ? "now" : "no out"}` : null);

  return (
    <div>
      <button
        type="button"
        onClick={() => onOpen(d.date)}
        aria-label={label}
        aria-current={isToday ? "date" : undefined}
        className={cn(
          "group relative flex h-full min-h-14 w-full flex-col items-stretch rounded-[10px] border px-0.5 py-1 text-left transition-[border-color,box-shadow,background-color] duration-150 ease-out sm:min-h-[84px] sm:p-2 lg:min-h-[96px]",
          "focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none",
          off ? "border-transparent bg-subtle/70 hover:border-border" : "border-border bg-surface hover:border-primary/50 hover:shadow-sm",
          isToday && "border-primary ring-1 ring-primary",
        )}
      >
        <span className="flex items-center justify-between gap-1 pl-0.5 sm:pl-0">
          <span
            className={cn(
              "tnum inline-flex items-center justify-center text-[11px] leading-none font-medium sm:text-xs",
              isToday ? "size-5 rounded-full bg-primary font-semibold text-white sm:size-6 dark:text-[#0b1a1b]" : "text-fg-muted group-hover:text-fg",
            )}
          >
            {n}
          </span>
          {d.pendingPunch ? <span aria-hidden title="Phone punch waiting" className="size-1.5 rounded-full bg-accent sm:size-2" /> : null}
        </span>
        <span className="mt-auto flex justify-center pt-1 sm:justify-start">
          {waitingToday ? (
            <span className="inline-flex h-6 min-w-7 items-center justify-center rounded-md border border-dashed border-primary/50 px-1 text-[11px] font-semibold text-primary sm:h-7 sm:min-w-9 sm:text-xs">
              –
            </span>
          ) : (
            <>
              <StatusPill status={d.status} code={d.leaveCode ?? d.code} late={d.isLate} pending={!!d.pending} size="sm" className="sm:hidden" />
              <StatusPill status={d.status} code={d.leaveCode ?? d.code} late={d.isLate} pending={!!d.pending} className="hidden sm:inline-flex" />
            </>
          )}
        </span>
        {detail ? <span className="tnum mt-1 hidden truncate text-[11px] leading-4 text-fg-muted lg:block">{detail}</span> : <span className="mt-1 hidden h-4 lg:block" />}
      </button>
    </div>
  );
}
