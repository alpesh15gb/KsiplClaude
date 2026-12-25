import Link from "next/link";
import { CalendarPlus, CalendarDays, Plane, Sun, Clock3, Inbox } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { RequestRow, SubNav, TypeDot } from "@/components/leave/bits";
import { getBalances } from "@/lib/services/leave/balances";
import { listRequests } from "@/lib/services/leave/requests";
import { whoIsOff } from "@/lib/services/leave/calendar";
import { getMyHolidays } from "@/lib/services/leave/holidays";
import { fmtDate, fmtDayMonth, fmtDays, fmtNum, fmtWeekday, todayIST } from "@/lib/services/leave/engine/dates";
import type { BalanceCard } from "@/lib/services/leave/balances";
import { leaveTabs } from "./_nav";

export const metadata = { title: "Leave" };

function BalanceTile({ c }: { c: BalanceCard }) {
  const big = c.kind === "per-event" ? fmtNum(c.perEventDays ?? 0) : c.kind === "unpaid" ? "—" : fmtNum(c.available ?? 0);
  const unit = c.kind === "per-event" ? "days per event" : c.kind === "unpaid" ? "no balance needed" : c.kind === "optional" ? `of ${c.quota} left to pick` : "available";
  const bits: string[] = [];
  if (c.pending) bits.push(`Pending ${fmtNum(c.pending)}`);
  if (c.kind === "balance" && c.used) bits.push(`Used ${fmtNum(c.used)}`);
  if (c.next) bits.push(`+${fmtNum(c.next.days)} on ${fmtDayMonth(c.next.date)}`);
  if (c.nextExpiry) bits.push(`${fmtNum(c.nextExpiry.days)} expires ${fmtDayMonth(c.nextExpiry.date)}`);
  return (
    <Link
      href={c.eligible ? `/leave/apply?type=${c.leaveTypeId}` : "#"}
      aria-disabled={!c.eligible}
      className="group flex min-h-[124px] flex-col justify-between rounded-[10px] border border-border bg-surface shadow-card p-4 transition hover:border-primary/40 hover:shadow-sm aria-disabled:pointer-events-none aria-disabled:opacity-60"
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        <TypeDot colour={c.colour} />
        <span className="truncate">{c.name}</span>
      </div>
      <div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[28px] leading-8 font-semibold tnum" style={{ color: c.kind === "unpaid" ? undefined : c.colour }}>{big}</span>
          <span className="text-xs text-fg-muted">{unit}</span>
        </div>
        <p className="mt-1 truncate text-xs text-fg-muted">{c.eligible ? bits.join(" · ") || " " : c.ineligibleReason}</p>
      </div>
    </Link>
  );
}

export default async function LeavePage() {
  const ctx = await requireRoute("/leave");
  const tabs = await leaveTabs(ctx);
  const me = ctx.actor.employeeId;
  const today = todayIST();
  const [bal, mine, off, hol] = await Promise.all([
    me ? getBalances(ctx) : null,
    me ? listRequests(ctx, { scope: "mine", take: 12 }) : null,
    tabs.team || tabs.all ? whoIsOff(ctx, { date: today, scope: tabs.team ? "team" : "all" }) : null,
    me ? getMyHolidays(ctx, {}) : null,
  ]);
  const cards = bal?.ok ? bal.data.cards : [];
  const main = cards.filter((c) => c.kind === "balance" || c.kind === "compoff" || c.kind === "optional");
  const other = cards.filter((c) => c.kind === "per-event" || c.kind === "unpaid");
  const reqs = mine?.ok ? mine.data.items : [];
  const upcoming = reqs.filter((r) => r.to >= today && ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"].includes(r.status)).sort((a, b) => a.from.localeCompare(b.from));
  const past = reqs.filter((r) => !upcoming.includes(r)).slice(0, 6);
  const nextHolidays = hol?.ok ? hol.data.holidays.filter((h) => !h.isPast && h.type !== "OPTIONAL").slice(0, 3) : [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Leave"
        description={bal?.ok ? `${bal.data.policyName ?? "No leave policy yet"} · ${bal.data.year}` : "Balances, requests and holidays."}
        actions={
          me ? (
            <>
              <Button asChild variant="secondary"><Link href="/leave/comp-off"><Clock3 /> Claim comp-off</Link></Button>
              <Button asChild><Link href="/leave/apply"><CalendarPlus /> Apply leave</Link></Button>
            </>
          ) : undefined
        }
      />
      <SubNav items={tabs.items} active="/leave" />

      {!me ? (
        <Card><EmptyState icon={Plane} title="Your login isn't linked to an employee record, so there's no leave to show. Use the tabs above to manage leave." /></Card>
      ) : (
        <>
          {tabs.waiting > 0 && (
            <Link href="/leave/approvals" className="flex items-center gap-3 rounded-[10px] border border-warning/30 bg-warning-soft px-4 py-3 text-sm">
              <Inbox className="size-5 text-warning" aria-hidden />
              <span className="flex-1"><span className="font-semibold">{tabs.waiting} {tabs.waiting === 1 ? "request is" : "requests are"} waiting for you.</span> Your team sees your decision straight away.</span>
              <span className="font-medium text-primary">Review</span>
            </Link>
          )}

          <section aria-label="Balances" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {main.map((c) => <BalanceTile key={c.leaveTypeId} c={c} />)}
          </section>
          {other.length > 0 && (
            <p className="-mt-1 text-xs text-fg-muted">
              Also available when needed: {other.filter((c) => c.eligible).map((c) => c.name.toLowerCase()).join(", ")}.
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader title="Upcoming and recent" description={upcoming.length ? `${upcoming.length} coming up` : undefined} />
              {reqs.length === 0 ? (
                <EmptyState icon={CalendarDays} title="No leave requests yet. When you apply, they'll show here." action={<Button asChild variant="secondary" size="sm"><Link href="/leave/apply">Apply leave</Link></Button>} />
              ) : (
                <div className="mt-2 divide-y divide-border">
                  {[...upcoming, ...past].map((r) => <RequestRow key={r.id} r={r} />)}
                </div>
              )}
            </Card>

            <div className="flex flex-col gap-4">
              {off?.ok && (
                <Card>
                  <CardHeader title={tabs.team ? "Who's off today" : "Off today"} href="/leave/team" description={fmtDate(today)} />
                  {off.data.people.length === 0 ? (
                    <p className="px-4 pt-2 pb-4 text-sm text-fg-muted">Everyone is in today.</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-border">
                      {off.data.people.slice(0, 6).map((p) => (
                        <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                          <Avatar name={p.name} size={32} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{p.name}</div>
                            <div className="truncate text-xs text-fg-muted">{p.type}{p.portion !== "FULL" ? " · half day" : ""}{p.pending ? " · not approved yet" : ""}</div>
                          </div>
                          <TypeDot colour={p.colour} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              )}
              <Card>
                <CardHeader title="Next holidays" href="/leave/holidays" description={hol?.ok ? hol.data.calendar?.name ?? undefined : undefined} />
                {nextHolidays.length === 0 ? (
                  <EmptyState compact icon={Sun} title="No more holidays this year." className="mx-4 mb-4" />
                ) : (
                  <ul className="mt-2 divide-y divide-border">
                    {nextHolidays.map((h) => (
                      <li key={h.id} className="flex items-center gap-3 px-4 py-2.5">
                        <div className="flex size-10 shrink-0 flex-col items-center justify-center rounded-[10px] bg-accent/15 text-xs leading-3 font-semibold text-[color-mix(in_srgb,var(--accent-500)_70%,black)] dark:text-accent">
                          <Sun className="mb-0.5 size-3.5" aria-hidden />
                          {fmtDayMonth(h.date).split(" ")[0]}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{h.name}</div>
                          <div className="text-xs text-fg-muted">{fmtWeekday(h.date)}, {fmtDayMonth(h.date)}{h.onWeeklyOff ? " · falls on your weekly off" : ""}</div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
          <p className="text-xs text-fg-muted">Half days count as {fmtDays(0.5)}. Weekly offs and holidays inside your leave aren&apos;t counted.</p>
        </>
      )}
    </div>
  );
}
