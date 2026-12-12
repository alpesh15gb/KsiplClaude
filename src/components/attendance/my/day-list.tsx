"use client";
// List view: one row per day (newest first), date · status · in–out · worked · flags.
import { ChevronRight } from "lucide-react";
import type { DayCell } from "@/lib/services/attendance/views";
import { StatusPill, statusMeta, fmtTime, fmtMinutes, weekdayOf } from "@/components/attendance/status";
import { StatusPill as Pill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { dayFlags, notInYet } from "./format";

export function DayList({ days, today, onOpen }: { days: DayCell[]; today: string; onOpen: (date: string) => void }) {
  const rows = days.filter((d) => d.date <= today).slice().reverse();
  return (
    <ul className="divide-y divide-border">
      {rows.map((d) => {
        const waiting = notInYet(d, today);
        const meta = statusMeta(d.status);
        const flags = dayFlags(d);
        const isToday = d.date === today;
        const label = waiting ? "No punch yet" : d.status === "ON_LEAVE" && d.leaveCode ? `On leave (${d.leaveCode})` : meta?.label ?? "Not worked out yet";
        return (
          <li key={d.date}>
            <button
              type="button"
              onClick={() => onOpen(d.date)}
              className="flex min-h-16 w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-subtle/60 focus-visible:bg-subtle focus-visible:outline-none sm:gap-4 sm:px-4"
            >
              <span
                className={cn(
                  "flex w-11 shrink-0 flex-col items-center rounded-[10px] py-1",
                  isToday ? "bg-primary text-white dark:text-[#0b1a1b]" : "bg-subtle text-fg",
                )}
              >
                <span className={cn("text-[10px] font-medium tracking-wide uppercase", isToday ? "opacity-90" : "text-fg-muted")}>{weekdayOf(d.date)}</span>
                <span className="tnum text-[17px] leading-5 font-semibold">{Number(d.date.slice(8, 10))}</span>
              </span>
              {waiting ? (
                <span className="inline-flex h-7 min-w-9 items-center justify-center rounded-md border border-dashed border-primary/50 px-2 text-xs font-semibold text-primary">–</span>
              ) : (
                <StatusPill status={d.status} code={d.leaveCode ?? d.code} late={d.isLate} pending={!!d.pending} />
              )}
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium text-fg">{label}</span>
                  {d.holidayName ? <span className="truncate text-sm text-fg-muted">{d.holidayName}</span> : null}
                </span>
                <span className="tnum block text-[13px] text-fg-muted">
                  {d.firstIn ? (
                    <>
                      {fmtTime(d.firstIn)} – {d.lastOut ? fmtTime(d.lastOut) : d.isInProgress ? "now" : "no out punch"}
                      {d.workedMinutes ? <span className="sm:hidden"> · {fmtMinutes(d.workedMinutes)}</span> : null}
                    </>
                  ) : d.shift && !waiting && d.status !== "WEEKLY_OFF" && d.status !== "HOLIDAY" ? (
                    `${d.shift.name} · no punches`
                  ) : waiting && d.shift ? (
                    `Shift starts ${fmtTime(d.shift.start)}`
                  ) : null}
                </span>
                {flags.length ? (
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    {flags.map((f) => (
                      <Pill key={f.label} tone={f.tone} className="px-2 py-0 text-[11px] leading-5">
                        {f.label}
                      </Pill>
                    ))}
                  </span>
                ) : null}
              </span>
              <span className="tnum hidden w-20 shrink-0 text-right sm:block">
                <span className="block text-sm font-semibold text-fg">{d.workedMinutes ? fmtMinutes(d.workedMinutes) : "—"}</span>
                <span className="block text-[11px] text-fg-muted">worked</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
