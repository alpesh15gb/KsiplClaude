"use client";
// Filter bar for Team attendance (ui-guide §12.4): period switcher, branch, department, search; URL-driven so
// every view is a link. "Clear all" when any filter is on.
import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, fieldBase } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fmtDate, fmtMonth, shiftMonth } from "@/components/attendance/status";

import {
  SHOW_OPTIONS,
  hrefFor,
  type Lookup,
  type TeamFilters,
} from "./filters";

const openPicker = (e: React.MouseEvent<HTMLInputElement>) => {
  try {
    e.currentTarget.showPicker?.();
  } catch {
    /* older browsers open it themselves */
  }
};

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

export function FilterBar({
  filters,
  today,
  branches,
  departments,
  trailing,
}: {
  filters: TeamFilters;
  today: string;
  branches: Lookup[];
  departments: Lookup[];
  trailing?: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = React.useTransition();
  const [q, setQ] = React.useState(filters.q);

  // A new URL (back button, tab switch): take its search text.
  const [seenQ, setSeenQ] = React.useState(filters.q);
  if (seenQ !== filters.q) {
    setSeenQ(filters.q);
    setQ(filters.q);
  }

  const go = React.useCallback(
    (patch: Partial<TeamFilters>) =>
      start(() =>
        router.push(`${pathname}${hrefFor({ ...filters, q }, patch)}`, {
          scroll: false,
        }),
      ),
    [filters, q, pathname, router],
  );

  React.useEffect(() => {
    if (q.trim() === filters.q) return;
    const t = setTimeout(() => go({ q: q.trim() }), 350);
    return () => clearTimeout(t);
  }, [q, filters.q, go]);

  const isToday = filters.tab === "today";
  const thisMonth = today.slice(0, 7);
  const atLatest = isToday ? filters.date >= today : filters.month >= thisMonth;
  const any = !!(
    filters.branch ||
    filters.dept ||
    filters.q ||
    (!isToday && filters.show)
  );

  return (
    <div
      className="mb-4 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center"
      aria-busy={pending}
    >
      {pending && (
        <div
          className="fixed inset-x-0 top-0 z-50 h-0.5 animate-pulse bg-primary"
          aria-hidden
        />
      )}
      {/* Period */}
      <div className="flex items-center gap-1">
        <Button
          variant="secondary"
          size="icon"
          aria-label={isToday ? "Previous day" : "Previous month"}
          onClick={() =>
            go(
              isToday
                ? { date: addDays(filters.date, -1) }
                : { month: shiftMonth(filters.month, -1) },
            )
          }
        >
          <ChevronLeft />
        </Button>
        {isToday ? (
          <label className="relative flex h-11 min-w-0 flex-1 items-center justify-center rounded-[8px] px-2 text-sm font-medium hover:bg-subtle lg:h-9 lg:min-w-40 lg:flex-none">
            <span className="tnum">
              {filters.date === today
                ? `Today, ${fmtDate(filters.date, { year: false })}`
                : fmtDate(filters.date, { weekday: true })}
            </span>
            <input
              type="date"
              aria-label="Pick a date"
              value={filters.date}
              max={today}
              onChange={(e) =>
                e.target.value &&
                go({ date: e.target.value > today ? today : e.target.value })
              }
              onClick={openPicker}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        ) : (
          <label className="relative flex h-11 min-w-0 flex-1 items-center justify-center rounded-[8px] px-2 text-sm font-medium hover:bg-subtle lg:h-9 lg:min-w-40 lg:flex-none">
            <span className="tnum">{fmtMonth(filters.month)}</span>
            <input
              type="month"
              aria-label="Pick a month"
              value={filters.month}
              max={thisMonth}
              onChange={(e) =>
                e.target.value &&
                go({
                  month:
                    e.target.value > thisMonth ? thisMonth : e.target.value,
                })
              }
              onClick={openPicker}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        )}
        <Button
          variant="secondary"
          size="icon"
          aria-label={isToday ? "Next day" : "Next month"}
          disabled={atLatest}
          onClick={() =>
            go(
              isToday
                ? { date: addDays(filters.date, 1) }
                : { month: shiftMonth(filters.month, 1) },
            )
          }
        >
          <ChevronRight />
        </Button>
        {!atLatest && (
          <Button
            variant="tertiary"
            size="sm"
            onClick={() => go(isToday ? { date: today } : { month: thisMonth })}
          >
            {isToday ? "Today" : "This month"}
          </Button>
        )}
      </div>

      {(branches.length > 1 || departments.length > 1 || !isToday) && (
        <div
          className={cn(
            "grid gap-2 lg:flex",
            isToday ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3",
          )}
        >
          {branches.length > 1 && (
            <Select
              aria-label="Branch"
              value={filters.branch}
              onChange={(e) => go({ branch: e.target.value })}
              className="lg:w-44"
            >
              <option value="">All branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}
          {departments.length > 1 && (
            <Select
              aria-label="Department"
              value={filters.dept}
              onChange={(e) => go({ dept: e.target.value })}
              className="lg:w-44"
            >
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
          {!isToday && (
            <Select
              aria-label="Show"
              value={filters.show}
              onChange={(e) => go({ show: e.target.value })}
              className="col-span-2 sm:col-span-1 lg:w-48"
            >
              {SHOW_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}

      <div className="relative lg:w-64">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <input
          type="search"
          aria-label="Search people"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name or employee ID"
          className={cn(fieldBase, "h-12 pl-9 lg:h-10")}
        />
      </div>

      {any && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setQ("");
            go({ branch: "", dept: "", q: "", show: "" });
          }}
          className="self-start lg:self-auto"
        >
          <X /> Clear all
        </Button>
      )}
      {trailing && (
        <div className="flex items-center gap-2 lg:ml-auto">{trailing}</div>
      )}
    </div>
  );
}
