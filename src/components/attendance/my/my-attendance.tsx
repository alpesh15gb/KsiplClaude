"use client";
// "My attendance" (ui-guide §7.1): header, month switcher, summary, calendar | list, legend, my requests,
// plus the day sheet and the regularise sheet. The server page fetches; this component owns the sheets.
import * as React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, CalendarDays, List, Lock, Plus, ArrowLeft, CalendarX2, Info } from "lucide-react";
import type { DayDetail, MonthView } from "@/lib/services/attendance/views";
import type { RegularisationRow } from "@/lib/services/attendance/regularisation";
import { AttendanceNav, type AttendanceNavItem } from "@/components/attendance/attendance-nav";
import { StatusLegend, fmtMonth } from "@/components/attendance/status";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { SummaryStrip } from "./summary-strip";
import { MonthCalendar } from "./month-calendar";
import { DayList } from "./day-list";
import { DaySheet } from "./day-sheet";
import { RegulariseSheet, type Route } from "./regularise-sheet";
import { MyRequests } from "./my-requests";
import { EXEMPT_STATUSES } from "./format";

export type MyAttendanceHrefs = {
  prev: string;
  next: string | null;
  thisMonth: string | null;
  calendar: string;
  list: string;
  own: string | null;
};

type Props = {
  view: MonthView;
  mode: "calendar" | "list";
  isSelf: boolean;
  hrefs: MyAttendanceHrefs;
  navItems: AttendanceNavItem[];
  route: Route | null;
  reasons: string[];
  requests: RegularisationRow[] | null;
  requestsError?: string | null;
  initialDay?: string | null;
};

export function MyAttendance({ view, mode, isSelf, hrefs, navItems, route, reasons, requests, requestsError, initialDay }: Props) {
  const [openDay, setOpenDay] = React.useState<string | null>(initialDay && initialDay <= view.today ? initialDay : null);
  const [fix, setFix] = React.useState<{ date: string; day?: DayDetail["day"] } | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);
  const { today, days, month } = view;
  const monthLabel = fmtMonth(month);
  const past = days.filter((d) => d.date <= today);
  const noData = past.length > 0 && past.every((d) => !d.status);
  const noShift = !noData && past.some((d) => d.status) && past.every((d) => !d.shift);

  /** "Request a fix" from the header: the latest problem day of this month that has no fix waiting, else today. */
  const suggestDate = () => {
    const problem = [...past].reverse().find((d) => d.status && EXEMPT_STATUSES.includes(d.status) && !d.pending && !(d.date === today && !d.firstIn));
    return problem?.date ?? (month === today.slice(0, 7) ? today : past[past.length - 1]?.date ?? today);
  };
  const startFix = () => setFix({ date: suggestDate() });
  const canFixHere = isSelf && !!route && !view.locked;

  return (
    <div className="space-y-5 lg:space-y-6">
      <div>
        <PageHeader
          title="Attendance"
          description={isSelf ? "Your days at a glance. Tap a day to see its punches or fix it." : undefined}
          actions={canFixHere ? <Button onClick={startFix}><Plus /> Request a fix</Button> : undefined}
          className="mb-3 lg:mb-4"
        />
        <AttendanceNav items={navItems} />
        {!isSelf ? (
          <div className="mb-1 flex flex-wrap items-center gap-3 rounded-[10px] border border-accent/40 bg-[color-mix(in_srgb,var(--accent-500)_10%,transparent)] px-3 py-2.5">
            <Avatar name={view.employee.fullName} src={view.employee.photoUrl} size={36} />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-fg-muted">Viewing</p>
              <p className="truncate font-semibold text-fg">
                {view.employee.fullName}
                <span className="font-normal text-fg-muted"> · {[view.employee.code, view.employee.designation, view.employee.branch].filter(Boolean).join(" · ")}</span>
              </p>
            </div>
            {hrefs.own ? (
              <Link href={hrefs.own} className={buttonVariants({ variant: "tertiary", size: "sm" })}>
                <ArrowLeft /> Back to mine
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Link href={hrefs.prev} scroll={false} aria-label="Previous month" className={buttonVariants({ variant: "secondary", size: "icon" })}>
            <ChevronLeft />
          </Link>
          <h2 className="min-w-32 px-1 text-center sm:min-w-44 sm:px-2 text-[17px] font-semibold tracking-tight text-fg sm:text-lg" aria-live="polite">{monthLabel}</h2>
          {hrefs.next ? (
            <Link href={hrefs.next} scroll={false} aria-label="Next month" className={buttonVariants({ variant: "secondary", size: "icon" })}>
              <ChevronRight />
            </Link>
          ) : (
            <span aria-disabled className={cn(buttonVariants({ variant: "secondary", size: "icon" }), "pointer-events-none opacity-40")} title="You're on the current month">
              <ChevronRight />
            </span>
          )}
          {hrefs.thisMonth ? (
            <Link href={hrefs.thisMonth} scroll={false} className={cn(buttonVariants({ variant: "tertiary", size: "sm" }), "ml-1")}>This month</Link>
          ) : null}
        </div>
        <Segmented
          label="How to show the month"
          value={mode}
          items={[
            { key: "calendar", href: hrefs.calendar, label: <span className="inline-flex items-center gap-1.5"><CalendarDays className="size-4" aria-hidden /> Calendar</span> },
            { key: "list", href: hrefs.list, label: <span className="inline-flex items-center gap-1.5"><List className="size-4" aria-hidden /> List</span> },
          ]}
        />
      </div>

      {view.locked ? (
        <Notice icon={Lock}>{monthLabel} is locked for payroll. Ask HR if a day needs correcting.</Notice>
      ) : null}
      {noData ? (
        <Notice icon={CalendarX2} action={<Link href={hrefs.prev} className={buttonVariants({ variant: "secondary", size: "sm" })}>See last month</Link>}>
          {isSelf ? "Your" : `${view.employee.fullName}'s`} attendance for {monthLabel} hasn&apos;t been worked out yet. If there&apos;s no shift plan, ask HR to assign one.
        </Notice>
      ) : noShift ? (
        <Notice icon={Info}>{isSelf ? "You don't" : `${view.employee.fullName} doesn't`} have a shift plan this month, so late marks and hours can&apos;t be worked out. Ask HR to assign a shift.</Notice>
      ) : null}

      <SummaryStrip view={view} />

      <Card className={cn(mode === "list" ? "overflow-hidden" : "p-2 sm:p-4")}>
        {mode === "list" ? (
          past.length ? <DayList days={days} today={today} onOpen={setOpenDay} /> : <EmptyState icon={CalendarX2} title={`No days to show yet for ${monthLabel}.`} className="py-10" />
        ) : (
          <MonthCalendar days={days} today={today} onOpen={setOpenDay} />
        )}
        <div className={cn(mode === "list" ? "border-t border-border px-4 py-3" : "mt-4 border-t border-border px-1 pt-3 sm:px-0")}>
          <StatusLegend />
        </div>
      </Card>

      <MyRequests
        rows={requests}
        error={requestsError}
        isSelf={isSelf}
        monthLabel={monthLabel}
        onOpenDay={(d) => setOpenDay(d)}
        onNew={canFixHere ? startFix : undefined}
      />

      {openDay ? (
        <DaySheet
          date={openDay}
          employeeId={isSelf ? undefined : view.employee.id}
          isSelf={isSelf}
          today={today}
          windowDays={route?.windowDays ?? 7}
          reloadKey={reloadKey}
          onClose={() => setOpenDay(null)}
          onFix={(d) => {
            setOpenDay(null);
            setFix({ date: d.day.date, day: d.day });
          }}
          onChanged={() => setReloadKey((k) => k + 1)}
        />
      ) : null}
      {fix && route ? (
        <RegulariseSheet
          initialDate={fix.date}
          initialDay={fix.day}
          days={days}
          today={today}
          route={route}
          reasons={reasons}
          onClose={() => setFix(null)}
          onDone={() => {
            setFix(null);
            setReloadKey((k) => k + 1);
          }}
        />
      ) : null}
    </div>
  );
}

function Notice({ icon: Icon, children, action }: { icon: typeof Info; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface shadow-card px-4 py-3 sm:flex-row sm:items-center">
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-subtle text-fg-muted">
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <p className="flex-1 text-sm text-fg">{children}</p>
      {action}
    </div>
  );
}
