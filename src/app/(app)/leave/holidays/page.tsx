import Link from "next/link";
import { CalendarCheck2, AlertTriangle, ChevronRight } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { getMyHolidays, listCalendars } from "@/lib/services/leave/holidays";
import { INDIAN_STATES } from "@/lib/constants/india";
import { SubNav } from "@/components/leave/bits";
import { leaveTabs } from "../_nav";
import { MyHolidayList } from "./my-holidays";
import { CreateCalendars } from "./create-calendars";
import { cn } from "@/lib/utils";

export const metadata = { title: "Holidays" };

export default async function HolidaysPage({ searchParams }: { searchParams: Promise<{ year?: string; view?: string }> }) {
  const ctx = await requireRoute("/leave/holidays");
  const sp = await searchParams;
  const tabs = await leaveTabs(ctx);
  const thisYear = Number(new Date().toISOString().slice(0, 4));
  const year = Number(sp.year) || thisYear;
  const view = tabs.hr && (sp.view === "calendars" || !ctx.actor.employeeId) ? "calendars" : "mine";
  const years = [thisYear - 1, thisYear, thisYear + 1];
  const link = (o: { year?: number; view?: string }) => `/leave/holidays?${new URLSearchParams({ year: String(o.year ?? year), view: o.view ?? view })}`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Leave" description="Public holidays and the optional holidays you can pick." />
      <SubNav items={tabs.items} active="/leave/holidays" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        {tabs.hr ? (
          <div className="inline-flex rounded-[10px] border border-border bg-subtle p-1 text-sm">
            {ctx.actor.employeeId && <Link href={link({ view: "mine" })} className={cn("rounded-[6px] px-3 py-1.5", view === "mine" ? "bg-surface font-medium shadow-sm" : "text-fg-muted")}>My holidays</Link>}
            <Link href={link({ view: "calendars" })} className={cn("rounded-[6px] px-3 py-1.5", view === "calendars" ? "bg-surface font-medium shadow-sm" : "text-fg-muted")}>State calendars</Link>
          </div>
        ) : <span />}
        <div className="inline-flex rounded-[10px] border border-border bg-subtle p-1 text-sm" aria-label="Year">
          {years.map((y) => <Link key={y} href={link({ year: y })} className={cn("rounded-[6px] px-3 py-1.5 tnum", y === year ? "bg-surface font-medium shadow-sm" : "text-fg-muted")}>{y}</Link>)}
        </div>
      </div>
      {view === "mine" ? <Mine year={year} /> : <Calendars year={year} />}
    </div>
  );

  async function Mine({ year }: { year: number }) {
    const res = await getMyHolidays(ctx, { year });
    if (!res.ok) return <Card><EmptyState title={res.error} /></Card>;
    const d = res.data;
    if (!d.calendar) return <Card><EmptyState icon={CalendarCheck2} title={`No holiday list is published for your branch for ${year} yet. HR will publish it soon.`} /></Card>;
    return (
      <>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Card className="p-4"><div className="text-xs text-fg-muted">Your calendar</div><div className="mt-1 font-semibold">{d.calendar.stateName}</div><div className="text-xs text-fg-muted">{d.employee.branchName ?? ""}</div></Card>
          <Card className="p-4"><div className="text-xs text-fg-muted">Holidays</div><div className="mt-1 text-2xl font-semibold tnum">{d.holidays.filter((h) => !h.optional).length}</div><div className="text-xs text-fg-muted">{d.holidays.filter((h) => !h.optional && !h.isPast).length} still to come</div></Card>
          <Card className="p-4"><div className="text-xs text-fg-muted">Optional holidays</div><div className="mt-1 text-2xl font-semibold tnum">{d.optional.picked} <span className="text-sm font-normal text-fg-muted">of {d.optional.quota} picked</span></div><div className="text-xs text-fg-muted">{d.optional.left > 0 ? `You can pick ${d.optional.left} more` : d.optional.quota ? "You've used all your picks" : "None in your policy"}</div></Card>
        </div>
        <MyHolidayList holidays={d.holidays} left={d.optional.left} />
      </>
    );
  }

  async function Calendars({ year }: { year: number }) {
    const res = await listCalendars(ctx, { year });
    if (!res.ok) return <Card><EmptyState title={res.error} /></Card>;
    const { calendars, gaps } = res.data;
    const missing = gaps.statesWithoutCalendar;
    return (
      <>
        {(missing.length > 0 || gaps.branchesOnDraftOnly.length > 0) && (
          <div className="flex items-start gap-3 rounded-[10px] bg-warning-soft px-4 py-3 text-sm text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div>
              {missing.length > 0 && <p>{missing.length} {missing.length === 1 ? "state has" : "states have"} branches but no {year} calendar: {missing.map((m) => `${m.stateName} (${m.employees} people)`).join(", ")}.</p>}
              {gaps.branchesOnDraftOnly.length > 0 && <p>{gaps.branchesOnDraftOnly.length} {gaps.branchesOnDraftOnly.length === 1 ? "branch only has" : "branches only have"} a draft calendar, so their people see no holidays yet.</p>}
            </div>
          </div>
        )}
        <CreateCalendars year={year} states={INDIAN_STATES.map((s) => ({ code: s.code, name: s.name }))} missing={missing.length} />
        {calendars.length === 0 ? (
          <Card><EmptyState icon={CalendarCheck2} title={`No holiday calendars for ${year} yet.`} /></Card>
        ) : (
          <Card className="divide-y divide-border">
            {calendars.map((c) => (
              <Link key={c.id} href={`/leave/holidays/${c.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-subtle">
                <span className="flex h-10 w-12 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-sm font-semibold text-primary">{c.stateCode}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{c.name}</div>
                  <div className="truncate text-xs text-fg-muted">
                    {c.holidayCount} holidays · {c.optionalCount} optional (pick {c.optionalQuota}) · {c.branches.length ? c.branches.map((b) => b.name).join(", ") : "No branches linked"}
                  </div>
                </div>
                {c.toConfirmCount > 0 && <StatusPill tone="warning">{c.toConfirmCount} to confirm</StatusPill>}
                <StatusPill tone={c.status === "PUBLISHED" ? "success" : "neutral"}>{c.status === "PUBLISHED" ? "Published" : "Draft"}</StatusPill>
                <ChevronRight className="size-4 text-fg-muted" />
              </Link>
            ))}
          </Card>
        )}
      </>
    );
  }
}
