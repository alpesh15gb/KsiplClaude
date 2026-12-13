"use client";
// Team on one day (ui-guide §7.2): counts strip, then Not punched · Late · Present · On leave · Week off/holiday.
// Not punched rows get "Mark" (mark on behalf with a reason). Empty groups collapse to one line.
import * as React from "react";
import { ChevronDown, Clock, Hourglass, PenLine, Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
  StatusPill,
  fmtDate,
  fmtMinutes,
  fmtTime,
} from "@/components/attendance/status";
import type {
  TeamGroupKey,
  TeamPerson,
  TeamToday,
} from "@/lib/services/attendance/views";
import { MarkForm, type MarkTarget } from "./mark-form";
import { DaySheet, type DayTarget } from "./day-sheet";

const GROUPS: {
  key: TeamGroupKey;
  label: string;
  empty: string;
  dot: string;
  tone: string;
}[] = [
  {
    key: "NOT_PUNCHED",
    label: "Not punched",
    empty: "Everyone has punched in.",
    dot: "bg-danger",
    tone: "text-danger",
  },
  {
    key: "LATE",
    label: "Late",
    empty: "Nobody was late.",
    dot: "bg-warning",
    tone: "text-warning",
  },
  {
    key: "PRESENT",
    label: "Present",
    empty: "Nobody present yet.",
    dot: "bg-success",
    tone: "text-success",
  },
  {
    key: "ON_LEAVE",
    label: "On leave, on duty or WFH",
    empty: "Nobody on leave.",
    dot: "bg-info",
    tone: "text-info",
  },
  {
    key: "OFF",
    label: "Week off or holiday",
    empty: "Nobody off.",
    dot: "bg-muted",
    tone: "text-fg-muted",
  },
];

export function TodayView({
  data,
  markable,
  nowHm,
  reasons,
  kindLabels,
  filtered,
}: {
  data: TeamToday;
  filtered: boolean;
  /** ids the viewer may mark on behalf */
  markable: string[];
  /** current IST time "HH:mm" */
  nowHm: string;
  reasons: readonly string[];
  kindLabels: Record<string, string>;
}) {
  const canMark = React.useMemo(() => new Set(markable), [markable]);
  const [mark, setMark] = React.useState<MarkTarget | null>(null);
  const [day, setDay] = React.useState<DayTarget | null>(null);
  const isToday = data.date === data.today;
  const counts = Object.fromEntries(
    GROUPS.map((g) => [g.key, data.groups[g.key].length]),
  ) as Record<TeamGroupKey, number>;

  if (data.total === 0) {
    return (
      <Card>
        <EmptyState
          icon={Users}
          title={
            filtered
              ? "No one matches these filters."
              : "No one reports to you yet."
          }
        />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Counts strip */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <div className="rounded-[10px] border border-border bg-surface shadow-card px-3 py-2.5">
          <div className="text-xs text-fg-muted">
            {data.scope === "all" ? "People" : "Team"}
          </div>
          <div className="text-[22px] leading-7 font-semibold tnum">
            {data.total}
          </div>
        </div>
        {GROUPS.map((g) => (
          <a
            key={g.key}
            href={`#grp-${g.key}`}
            className={cn(
              "rounded-[10px] border border-border bg-surface shadow-card px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-subtle/60",
              counts[g.key] === 0 && "opacity-60",
            )}
          >
            <div className="flex items-center gap-1.5 truncate text-xs text-fg-muted">
              <span
                className={cn("size-2 shrink-0 rounded-full", g.dot)}
                aria-hidden
              />
              <span className="truncate">
                {g.key === "ON_LEAVE"
                  ? "On leave"
                  : g.key === "OFF"
                    ? "Off"
                    : g.label}
              </span>
            </div>
            <div
              className={cn(
                "text-[22px] leading-7 font-semibold tnum",
                counts[g.key] > 0 && g.key === "NOT_PUNCHED" && "text-danger",
              )}
            >
              {counts[g.key]}
            </div>
          </a>
        ))}
      </div>

      {GROUPS.map((g) => {
        const people = data.groups[g.key];
        if (!people.length) {
          return (
            <div
              key={g.key}
              id={`grp-${g.key}`}
              className="flex items-center gap-2 rounded-[10px] border border-dashed border-border px-4 py-2.5 text-sm text-fg-muted"
            >
              <span className={cn("size-2 rounded-full", g.dot)} aria-hidden />
              <span className="font-medium">{g.label}</span>
              <span className="tnum">0</span>
              <span className="ml-auto hidden text-xs sm:inline">
                {g.empty}
              </span>
            </div>
          );
        }
        return (
          <details
            key={g.key}
            id={`grp-${g.key}`}
            open={g.key !== "OFF"}
            className="group scroll-mt-20 rounded-[10px] border border-border bg-surface shadow-card"
          >
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span
                className={cn("size-2.5 rounded-full", g.dot)}
                aria-hidden
              />
              <h3 className="text-[15px] font-semibold">{g.label}</h3>
              <span className="rounded-full bg-subtle px-2 text-xs font-semibold leading-5 tnum">
                {people.length}
              </span>
              {g.key === "NOT_PUNCHED" && isToday && (
                <span className="hidden text-xs text-fg-muted sm:inline">
                  · check before shift start
                </span>
              )}
              <ChevronDown
                className="ml-auto size-4 text-fg-muted transition-transform group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <ul className="divide-y divide-border border-t border-border">
              {people.map((p) => (
                <PersonRow
                  key={p.id}
                  p={p}
                  group={g.key}
                  isToday={isToday}
                  nowHm={nowHm}
                  onOpen={() =>
                    setDay({
                      employeeId: p.id,
                      name: p.fullName,
                      date: data.date,
                    })
                  }
                  onMark={
                    canMark.has(p.id) && g.key === "NOT_PUNCHED"
                      ? () =>
                          setMark({
                            employeeId: p.id,
                            name: p.fullName,
                            date: data.date,
                            shift: p.shift,
                          })
                      : undefined
                  }
                />
              ))}
            </ul>
          </details>
        );
      })}

      <Sheet open={!!mark} onOpenChange={(o) => !o && setMark(null)}>
        {mark && (
          <SheetContent
            title="Mark attendance"
            description={`${mark.name} · ${fmtDate(mark.date, { weekday: true })}`}
          >
            <MarkForm
              target={mark}
              reasons={reasons}
              onCancel={() => setMark(null)}
              onDone={() => setMark(null)}
            />
          </SheetContent>
        )}
      </Sheet>
      <DaySheet
        target={day}
        onClose={() => setDay(null)}
        reasons={reasons}
        kindLabels={kindLabels}
      />
    </div>
  );
}

function PersonRow({
  p,
  group,
  isToday,
  nowHm,
  onOpen,
  onMark,
}: {
  p: TeamPerson;
  group: TeamGroupKey;
  isToday: boolean;
  nowHm: string;
  onOpen: () => void;
  onMark?: () => void;
}) {
  const shiftText = p.shift
    ? `${fmtTime(p.shift.start)} – ${fmtTime(p.shift.end)}`
    : null;
  const beforeShift =
    group === "NOT_PUNCHED" &&
    isToday &&
    !!p.shift &&
    nowHm < p.shift.start.slice(0, 5);
  const sub = [p.designation, p.branch].filter(Boolean).join(" · ");

  let timeLine: React.ReactNode;
  if (group === "NOT_PUNCHED") {
    timeLine = beforeShift ? (
      <span className="text-fg-muted">
        Shift starts {fmtTime(p.shift!.start)}
      </span>
    ) : (
      <span className="font-medium text-danger">
        {isToday ? "No punch yet" : "No punch"}
      </span>
    );
  } else if (group === "LATE" || group === "PRESENT") {
    timeLine = (
      <span className="tnum">
        <span className="text-fg-muted">In</span>{" "}
        <span className="font-medium">{fmtTime(p.firstIn)}</span>
        <span className="mx-1.5 text-border">|</span>
        <span className="text-fg-muted">Out</span>{" "}
        <span className="font-medium">
          {p.lastOut ? fmtTime(p.lastOut) : p.isInProgress ? "Still in" : "—"}
        </span>
      </span>
    );
  } else if (group === "ON_LEAVE") {
    timeLine = (
      <span className="text-fg-muted">
        {p.status === "ON_DUTY"
          ? "On duty"
          : p.status === "WORK_FROM_HOME"
            ? "Work from home"
            : `On leave${p.leaveCode ? ` (${p.leaveCode})` : ""}`}
      </span>
    );
  } else {
    timeLine = (
      <span className="text-fg-muted">
        {p.status === "HOLIDAY"
          ? "Holiday"
          : p.status === "WEEKLY_OFF"
            ? "Week off"
            : "Not working"}
      </span>
    );
  }

  return (
    <li className="flex min-h-16 items-center gap-3 px-4 py-2.5">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-[6px] text-left focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
        aria-label={`Open ${p.fullName}'s day`}
      >
        <Avatar name={p.fullName} src={p.photoUrl} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{p.fullName}</span>
            {p.pending && (
              <span
                title="A fix or a phone punch is waiting for approval"
                className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning-soft px-1.5 text-[11px] font-medium leading-5 text-warning"
              >
                <Hourglass className="size-3" aria-hidden /> Waiting
              </span>
            )}
          </div>
          <div className="truncate text-xs text-fg-muted">{sub || p.code}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
            {timeLine}
            {shiftText && (
              <span className="inline-flex items-center gap-1 text-fg-muted tnum">
                <Clock className="size-3" aria-hidden /> {shiftText}
              </span>
            )}
          </div>
        </div>
      </button>
      <div className="flex shrink-0 items-center gap-2">
        {group === "LATE" && p.lateMinutes > 0 && (
          <span className="rounded-full bg-warning-soft px-2 text-xs font-semibold leading-6 text-warning tnum">
            +{fmtMinutes(p.lateMinutes)}
          </span>
        )}
        {onMark ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={onMark}
            className="h-9"
          >
            <PenLine /> Mark
          </Button>
        ) : (
          <StatusPill
            status={p.status}
            code={p.leaveCode}
            late={group === "LATE"}
            pending={p.pending}
            size="sm"
          />
        )}
      </div>
    </li>
  );
}
