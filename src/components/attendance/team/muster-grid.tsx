"use client";
// Muster grid (ui-guide §7.2): people down, days across, a status letter per cell, sticky first column and header,
// weekends tinted, today outlined, month totals at the end. Clicking a cell opens the day.
import * as React from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import {
  StatusLegend,
  StatusPill,
  statusMeta,
  weekdayOf,
  fmtDate,
} from "@/components/attendance/status";
import type { MusterView } from "@/lib/services/attendance/views";
import { DaySheet, type DayTarget } from "./day-sheet";

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

export function MusterGrid({
  data,
  prevHref,
  nextHref,
  reasons,
  kindLabels,
  filtered,
  clearHref,
}: {
  data: MusterView;
  prevHref: string | null;
  nextHref: string | null;
  reasons: readonly string[];
  kindLabels: Record<string, string>;
  filtered: boolean;
  clearHref: string;
}) {
  const [day, setDay] = React.useState<DayTarget | null>(null);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const first = (data.page - 1) * data.pageSize + 1;
  const last = Math.min(data.total, data.page * data.pageSize);

  if (data.rows.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={CalendarDays}
          title={
            filtered
              ? "No records for these filters."
              : "No one in your team for this month."
          }
          action={
            filtered ? (
              <Button asChild variant="secondary" size="sm">
                <Link href={clearHref}>Clear filters</Link>
              </Button>
            ) : undefined
          }
        />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Card className="overflow-hidden">
        <div className="max-h-[calc(100dvh-14rem)] min-h-64 overflow-auto overscroll-x-contain">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th
                  scope="col"
                  className="sticky top-0 left-0 z-30 min-w-40 border-r border-b border-border bg-surface px-3 py-2 text-left text-xs font-medium text-fg-muted sm:min-w-56 sm:px-4"
                >
                  Person
                </th>
                {data.dates.map((d) => {
                  const wd = weekdayOf(d);
                  const weekend = wd === "Sat" || wd === "Sun";
                  const isToday = d === data.today;
                  return (
                    <th
                      key={d}
                      scope="col"
                      title={fmtDate(d, { weekday: true })}
                      className={cn(
                        "sticky top-0 z-20 min-w-10 border-b border-border px-0.5 py-1.5 text-center text-[11px] font-medium",
                        weekend
                          ? "bg-subtle text-fg-muted"
                          : "bg-surface text-fg-muted",
                        isToday && "text-primary",
                      )}
                    >
                      <div
                        className={cn(
                          "mx-auto flex w-9 flex-col items-center rounded-[8px] py-0.5",
                          isToday &&
                            "bg-primary text-white dark:text-[#0b1a1b]",
                        )}
                      >
                        <span className="text-sm leading-5 font-semibold tnum">
                          {Number(d.slice(8, 10))}
                        </span>
                        <span className="leading-3">{wd.slice(0, 2)}</span>
                      </div>
                    </th>
                  );
                })}
                {(["P", "A", "LV", "Late", "OT h", "Payable"] as const).map(
                  (h, i) => (
                    <th
                      key={h}
                      scope="col"
                      className={cn(
                        "sticky top-0 z-20 min-w-12 border-b border-border bg-subtle px-2 py-2 text-right text-xs font-semibold text-fg-muted",
                        i === 0 && "border-l",
                        h === "Payable" && "min-w-16 pr-4",
                      )}
                    >
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.employee.id} className="group">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 border-r border-b border-border bg-surface px-3 py-1.5 text-left font-normal group-hover:bg-subtle sm:px-4"
                  >
                    <div className="max-w-36 truncate font-medium sm:max-w-52">
                      {r.employee.fullName}
                    </div>
                    <div className="max-w-36 truncate text-xs text-fg-muted tnum sm:max-w-52">
                      {r.employee.code}
                      {r.employee.department ? (
                        <span className="hidden sm:inline">
                          {" "}
                          · {r.employee.department}
                        </span>
                      ) : null}
                    </div>
                  </th>
                  {r.cells.map((c) => {
                    const wd = weekdayOf(c.date);
                    const weekend = wd === "Sat" || wd === "Sun";
                    const isToday = c.date === data.today;
                    const future = c.date > data.today;
                    const m = statusMeta(c.status);
                    return (
                      <td
                        key={c.date}
                        className={cn(
                          "border-b border-border p-0.5 text-center",
                          weekend && "bg-subtle/70",
                          isToday &&
                            "bg-primary-soft/60 shadow-[inset_1px_0_0_var(--color-primary),inset_-1px_0_0_var(--color-primary)]",
                        )}
                      >
                        {future ? (
                          <span className="inline-block h-6 w-7" aria-hidden />
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setDay({
                                employeeId: r.employee.id,
                                name: r.employee.fullName,
                                date: c.date,
                              })
                            }
                            className="rounded-md p-0.5 transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:outline-none"
                            aria-label={`${r.employee.fullName}, ${fmtDate(c.date, { weekday: true })}: ${m?.label ?? "not worked out yet"}${c.late ? ", late" : ""}${c.pending ? ", fix waiting" : ""}`}
                          >
                            <StatusPill
                              status={c.status}
                              code={c.code}
                              late={c.late}
                              pending={c.pending}
                              size="sm"
                            />
                          </button>
                        )}
                      </td>
                    );
                  })}
                  <Sum
                    v={r.summary.present + r.summary.halfDay * 0.5}
                    first
                    tone="text-success"
                  />
                  <Sum
                    v={r.summary.absent + r.summary.missedPunch}
                    tone="text-danger"
                    title={
                      r.summary.missedPunch
                        ? `${r.summary.absent} absent, ${r.summary.missedPunch} missed punch`
                        : undefined
                    }
                  />
                  <Sum v={r.summary.leave} tone="text-info" />
                  <Sum v={r.summary.late} tone="text-warning" />
                  <Sum v={Math.round(r.summary.otMinutes / 6) / 10} />
                  <Sum v={r.summary.payableDays} strong />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <StatusLegend />
        {pages > 1 && (
          <nav
            aria-label="Pages"
            className="flex items-center gap-2 self-end sm:self-auto"
          >
            <span className="text-sm text-fg-muted tnum">
              {first}–{last} of {data.total.toLocaleString("en-IN")}
            </span>
            {prevHref ? (
              <Button
                asChild
                variant="secondary"
                size="icon"
                aria-label="Previous page"
              >
                <Link href={prevHref} scroll={false}>
                  <ChevronLeft />
                </Link>
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="icon"
                disabled
                aria-label="Previous page"
              >
                <ChevronLeft />
              </Button>
            )}
            {nextHref ? (
              <Button
                asChild
                variant="secondary"
                size="icon"
                aria-label="Next page"
              >
                <Link href={nextHref} scroll={false}>
                  <ChevronRight />
                </Link>
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="icon"
                disabled
                aria-label="Next page"
              >
                <ChevronRight />
              </Button>
            )}
          </nav>
        )}
      </div>
      <p className="text-xs text-fg-muted">
        P counts a half day as 0.5. A includes missed punches not fixed. OT in
        hours.
      </p>

      <DaySheet
        target={day}
        onClose={() => setDay(null)}
        reasons={reasons}
        kindLabels={kindLabels}
      />
    </div>
  );
}

function Sum({
  v,
  tone,
  first,
  strong,
  title,
}: {
  v: number;
  tone?: string;
  first?: boolean;
  strong?: boolean;
  title?: string;
}) {
  return (
    <td
      title={title}
      className={cn(
        "border-b border-border bg-subtle/40 px-2 py-1.5 text-right tnum",
        first && "border-l",
        strong && "pr-4 font-semibold",
        v ? tone : "text-fg-muted/60",
      )}
    >
      {v ? fmtNum(v) : "0"}
    </td>
  );
}
