"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, Moon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { Select } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { resetRosterDayAction, setRosterDayAction } from "@/app/(app)/shifts/actions";
import { SearchBox } from "@/components/org/responsive-list";
import type { RosterPerson, RosterWeek, ShiftLookups } from "@/lib/services/shifts-plans";
import { WEEKDAYS, addDays, formatTimings, shortDay, todayIst, weekStart, type RosterDay, type ShiftLite } from "@/lib/services/shifts-core";
import { RosterChip, ShiftDot } from "./common";

export type RosterFilters = { week: string; branch: string; dept: string; q: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const changed = (d: RosterDay) => d.source === "MANUAL" || d.source === "CSV" || d.source === "ROSTER";

export function RosterPanel({ roster, lookups, filters }: { roster: RosterWeek; lookups: ShiftLookups; filters: RosterFilters }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = React.useTransition();
  const [people, setPeople] = React.useState<RosterPerson[]>(roster.people);
  const [q, setQ] = React.useState(filters.q);
  const [editing, setEditing] = React.useState<{ person: RosterPerson; day: RosterDay } | null>(null);
  const today = todayIst();
  const [mobileDay, setMobileDay] = React.useState(() => (roster.dates.includes(today) ? today : roster.dates[0]));

  // New server data (week, filters, page or a refresh): take it over.
  const [seen, setSeen] = React.useState(roster);
  if (seen !== roster) {
    setSeen(roster);
    setPeople(roster.people);
    if (!roster.dates.includes(mobileDay)) setMobileDay(roster.dates.includes(today) ? today : roster.dates[0]);
  }

  const shiftsById = React.useMemo(() => new Map(roster.shifts.map((s) => [s.id, s])), [roster.shifts]);

  const go = React.useCallback(
    (patch: Partial<RosterFilters & { page: number }>) => {
      const next = { ...filters, q, page: 1, ...patch };
      const sp = new URLSearchParams({ tab: "roster" });
      if (next.week) sp.set("week", next.week);
      if (next.branch) sp.set("branch", next.branch);
      if (next.dept) sp.set("dept", next.dept);
      if (next.q) sp.set("q", next.q);
      if (next.page && next.page > 1) sp.set("page", String(next.page));
      start(() => router.push(`${pathname}?${sp.toString()}`, { scroll: false }));
    },
    [filters, q, pathname, router],
  );

  // Search as you type (debounced).
  React.useEffect(() => {
    if (q === filters.q) return;
    const t = setTimeout(() => go({ q }), 350);
    return () => clearTimeout(t);
  }, [q, filters.q, go]);

  const pages = Math.max(1, Math.ceil(roster.total / roster.pageSize));
  const replaceDay = (employeeId: string, day: RosterDay) => setPeople((list) => list.map((p) => (p.id === employeeId ? { ...p, days: p.days.map((d) => (d.date === day.date ? day : d)) } : p)));
  const onCell = roster.canEdit ? (person: RosterPerson, day: RosterDay) => setEditing({ person, day }) : undefined;
  const weekEnd = addDays(roster.weekStart, 6);

  return (
    <div className={cn(pending && "opacity-70 transition-opacity")}>
      {/* Filters */}
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="icon" aria-label="Previous week" onClick={() => go({ week: addDays(roster.weekStart, -7) })}>
            <ChevronLeft />
          </Button>
          <div className="min-w-36 px-2 text-center text-sm font-medium tnum">
            {dm(roster.weekStart)} – {dm(weekEnd)} {weekEnd.slice(0, 4)}
          </div>
          <Button variant="secondary" size="icon" aria-label="Next week" onClick={() => go({ week: addDays(roster.weekStart, 7) })}>
            <ChevronRight />
          </Button>
          {roster.weekStart !== weekStart(today) && (
            <Button variant="tertiary" size="sm" onClick={() => go({ week: weekStart(today) })}>
              This week
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 lg:flex">
          <Select aria-label="Branch" value={filters.branch} onChange={(e) => go({ branch: e.target.value })} className="lg:w-48">
            <option value="">All branches</option>
            {lookups.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <Select aria-label="Department" value={filters.dept} onChange={(e) => go({ dept: e.target.value })} className="lg:w-48">
            <option value="">All departments</option>
            {lookups.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
        <SearchBox value={q} onChange={setQ} placeholder="Search name or employee ID" label="Search people" />
        <span className="text-sm text-fg-muted lg:ml-auto">
          {roster.total.toLocaleString("en-IN")} {roster.total === 1 ? "person" : "people"}
          {roster.teamOnly ? " in your team" : ""}
        </span>
      </div>

      <Legend shifts={roster.shifts} people={people} canEdit={roster.canEdit} />

      {people.length === 0 ? (
        <Card>
          <EmptyState icon={CalendarDays} title={roster.total === 0 && !filters.q && !filters.branch && !filters.dept ? "Nobody to show on the roster yet." : "No one matches these filters."} />
        </Card>
      ) : (
        <>
          {/* Desktop and tablet: people × 7 days grid */}
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="sticky left-0 z-10 min-w-52 bg-surface px-4 py-2.5 text-left text-xs font-medium text-fg-muted">Person</th>
                  {roster.dates.map((d) => (
                    <th key={d} className={cn("px-1 py-2.5 text-center text-xs font-medium", d === today ? "text-primary" : "text-fg-muted")}>
                      <div>{WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()]}</div>
                      <div className="tnum">{dm(d)}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id} className="border-b border-border last:border-0">
                    <th scope="row" className="sticky left-0 z-10 bg-surface px-4 py-2 text-left font-normal">
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-fg-muted">
                        {p.code}
                        {p.designation ? ` · ${p.designation}` : ""}
                      </div>
                    </th>
                    {p.days.map((d) => (
                      <td key={d.date} className={cn("px-1 py-2 text-center", d.date === today && "bg-primary-soft/40")}>
                        <Cell person={p} day={d} shifts={shiftsById} onClick={onCell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Phones: one day at a time */}
          <div className="md:hidden">
            <div className="-mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4 pb-1" role="tablist" aria-label="Day">
              {roster.dates.map((d) => (
                <button
                  key={d}
                  type="button"
                  role="tab"
                  aria-selected={d === mobileDay}
                  onClick={() => setMobileDay(d)}
                  className={cn(
                    "flex min-h-14 min-w-12 shrink-0 flex-col items-center justify-center rounded-[10px] border px-2 text-xs",
                    d === mobileDay ? "border-primary bg-primary text-white dark:text-[#0b1a1b]" : "border-border bg-surface",
                    d === today && d !== mobileDay && "border-primary text-primary",
                  )}
                >
                  <span>{WEEKDAYS[new Date(d + "T00:00:00Z").getUTCDay()]}</span>
                  <span className="text-base font-semibold tnum">{Number(d.slice(8, 10))}</span>
                </button>
              ))}
            </div>
            <Card className="divide-y divide-border">
              {people.map((p) => {
                const d = p.days.find((x) => x.date === mobileDay);
                if (!d) return null;
                const s = d.shiftId ? shiftsById.get(d.shiftId) : undefined;
                const inner = (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{p.name}</div>
                      <div className="truncate text-xs text-fg-muted">{d.isWeeklyOff ? "Weekly off" : s ? `${s.name} · ${formatTimings(s.startTime, s.endTime)}` : "No shift assigned"}</div>
                    </div>
                    <RosterChip code={s?.code ?? null} colour={s?.colour ?? null} weeklyOff={d.isWeeklyOff} changed={changed(d)} halfOff={d.isHalfDayOff} />
                    {roster.canEdit && <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />}
                  </>
                );
                return onCell ? (
                  <button key={p.id} type="button" onClick={() => onCell(p, d)} className="flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-subtle/60" aria-label={`Change ${shortDay(d.date)} for ${p.name}`}>
                    {inner}
                  </button>
                ) : (
                  <div key={p.id} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                    {inner}
                  </div>
                );
              })}
            </Card>
          </div>

          {pages > 1 && (
            <div className="mt-3 flex items-center justify-between gap-2 text-sm">
              <Button variant="secondary" disabled={roster.page <= 1} onClick={() => go({ page: roster.page - 1, q: filters.q })}>
                <ChevronLeft /> Previous
              </Button>
              <span className="text-fg-muted tnum">
                Page {roster.page} of {pages}
              </span>
              <Button variant="secondary" disabled={roster.page >= pages} onClick={() => go({ page: roster.page + 1, q: filters.q })}>
                Next <ChevronRight />
              </Button>
            </div>
          )}
        </>
      )}

      {editing && (
        <DaySheet
          key={`${editing.person.id}|${editing.day.date}`}
          person={editing.person}
          day={editing.day}
          shifts={roster.shifts}
          onClose={() => setEditing(null)}
          onSaved={(d) => {
            replaceDay(editing.person.id, d);
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function Cell({ person, day, shifts, onClick }: { person: RosterPerson; day: RosterDay; shifts: Map<string, ShiftLite>; onClick?: (p: RosterPerson, d: RosterDay) => void }) {
  const s = day.shiftId ? shifts.get(day.shiftId) : undefined;
  const label = `${person.name}, ${shortDay(day.date)}: ${day.isWeeklyOff ? "weekly off" : s ? `${s.code} ${formatTimings(s.startTime, s.endTime)}` : "no shift"}${changed(day) ? ", changed on the roster" : ""}`;
  const chip = <RosterChip code={s?.code ?? null} colour={s?.colour ?? null} weeklyOff={day.isWeeklyOff} changed={changed(day)} halfOff={day.isHalfDayOff} />;
  if (!onClick) return <span title={label}>{chip}</span>;
  return (
    <button type="button" onClick={() => onClick(person, day)} aria-label={`Change: ${label}`} title={label} className="rounded-md p-1 hover:bg-subtle focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none">
      {chip}
    </button>
  );
}

function Legend({ shifts, people, canEdit }: { shifts: ShiftLite[]; people: RosterPerson[]; canEdit: boolean }) {
  const used = new Set(people.flatMap((p) => p.days.map((d) => d.shiftId)));
  const shown = shifts.filter((s) => used.has(s.id));
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fg-muted">
      {shown.map((s) => (
        <span key={s.id} className="inline-flex items-center gap-1.5">
          <ShiftDot colour={s.colour} />
          <span className="font-medium text-fg">{s.code}</span> {formatTimings(s.startTime, s.endTime)}
          {s.crossesMidnight && <Moon className="size-3" aria-label="night" />}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="rounded bg-subtle px-1 font-semibold">WO</span> Weekly off
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-accent" /> Changed on the roster
      </span>
      {canEdit && <span>Tap a day to change it.</span>}
    </div>
  );
}

function DaySheet({ person, day, shifts, onClose, onSaved }: { person: RosterPerson; day: RosterDay; shifts: ShiftLite[]; onClose: () => void; onSaved: (d: RosterDay) => void }) {
  const [value, setValue] = React.useState(day.isWeeklyOff ? "WO" : (day.shiftId ?? ""));
  const [pending, start] = React.useTransition();
  const options = shifts.filter((s) => s.isActive);
  const run = (fn: () => Promise<{ ok: boolean; error?: string; message?: string; data?: unknown }>) =>
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) {
          toast.success(r.message ?? "Saved.");
          onSaved(r.data as RosterDay);
        } else toast.error(r.error ?? "Couldn't save.");
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={`${person.name} · ${shortDay(day.date)}`}
        description={changed(day) ? "Changed on the roster. Reset to go back to their plan." : "Follows their shift plan. A change here affects only this day."}
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              {changed(day) && (
                <Button type="button" variant="secondary" disabled={pending} onClick={() => run(() => resetRosterDayAction({ employeeId: person.id, date: day.date }))}>
                  Reset to plan
                </Button>
              )}
            </div>
            <Button type="button" disabled={pending || !value} onClick={() => run(() => setRosterDayAction({ employeeId: person.id, date: day.date, value }))}>
              {pending ? "Saving…" : "Save this day"}
            </Button>
          </div>
        }
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold">Shift for this day</legend>
          {[...options.map((s) => ({ id: s.id, s })), { id: "WO", s: null }].map(({ id, s }) => (
            <label key={id} className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-[8px] border px-3 py-2", value === id ? "border-primary bg-primary-soft" : "border-border hover:bg-subtle")}>
              <input type="radio" name="rosterValue" value={id} checked={value === id} onChange={() => setValue(id)} className="size-5 accent-[var(--primary-600)]" />
              <RosterChip code={s?.code ?? null} colour={s?.colour ?? null} weeklyOff={!s} />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-medium">{s ? s.name : "Weekly off"}</span>
                {s && (
                  <span className="block text-xs text-fg-muted">
                    {formatTimings(s.startTime, s.endTime)}
                    {s.crossesMidnight ? " · counts on this date" : ""}
                  </span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      </SheetContent>
    </Sheet>
  );
}
