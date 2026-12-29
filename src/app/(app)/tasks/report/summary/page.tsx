import { canAny } from "@/lib/rbac";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { CheckCircle2, ChevronRight, History, Users } from "lucide-react";
import { requireContext } from "@/lib/auth/session";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Avatar } from "@/components/ui/avatar";
import { endOfDaySummary, summaryHistory } from "@/lib/services/tasks/report";
import { seesAllTasks } from "@/lib/services/tasks/people";
import { istDateKey } from "@/lib/services/tasks/core";
import { canOpenReport, reportNav, snapshotView, toBoardTask } from "@/lib/services/tasks/ui-report";
import { Breadcrumb, PctBar, ReportNav, longDate, pctTone, plural, weekdayDate } from "@/components/tasks/report-shared";
import { Pct } from "@/components/tasks/shared";
import { SummaryDateNav, SummaryDone, SummaryPending, type PendingGroup } from "@/components/tasks/summary-actions";

export const metadata = { title: "End-of-day summary" };

const PATH = "/tasks/report/summary";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? undefined;

export default async function SummaryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requireContext();
  if (!canOpenReport(ctx)) forbidden();
  const sp = await searchParams;
  const taskLinks = canAny(ctx.roles, ["tasks.self", "tasks.assign", "tasks.viewAll"]);
  const now = new Date();
  const today = istDateKey(now);
  const rawDate = one(sp.date);
  const dateKey = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && !Number.isNaN(Date.parse(`${rawDate}T00:00:00Z`)) && rawDate <= today ? rawDate : today;
  const rawManager = one(sp.manager);
  const managerId = rawManager && /^[A-Za-z0-9_-]{1,40}$/.test(rawManager) && rawManager !== ctx.employee?.id ? rawManager : undefined;

  let s;
  try {
    s = await endOfDaySummary(ctx, { dateKey, managerId, now });
  } catch (e) {
    if (e instanceof Error && e.message === "forbidden") forbidden();
    throw e;
  }
  const nav = await reportNav(ctx);
  const drill = managerId ? s.manager : null;
  const readOnly = s.readOnly || (!!drill && seesAllTasks(ctx));
  const myId = ctx.employee?.id ?? null;
  const history = drill ? [] : (await summaryHistory(ctx, 21)).filter((h) => h.kind === "MANAGER_EOD").map(snapshotView);

  const personById = new Map(s.people.map((r) => [r.person.id, r]));
  const groups: PendingGroup[] = s.pendingGroups.map((g) => {
    const row = personById.get(g.person.id);
    // Older overdue first, oldest first.
    const older = g.older.map((t) => toBoardTask(t, s, now, myId)).sort((a, b) => Date.parse(a.originalDueAt ?? a.dueAt ?? "") - Date.parse(b.originalDueAt ?? b.dueAt ?? ""));
    return {
      person: { id: g.person.id, name: g.person.name, photoUrl: g.person.photoUrl, designation: g.person.designation, badges: dateKey === today ? (row?.badges ?? []) : [] },
      older,
      today: g.today.map((t) => toBoardTask(t, s, now, myId)),
    };
  });
  // People with older overdue tasks come first, then by how much is pending.
  groups.sort((a, b) => b.older.length - a.older.length || b.older.length + b.today.length - (a.older.length + a.today.length));
  const done = s.done.map((t) => toBoardTask(t, s, now, myId));
  const dayLabel = dateKey === today ? "today" : weekdayDate(dateKey);
  const allClear = s.total.assigned === 0 && s.total.pending === 0;
  const extra: Record<string, string> = managerId ? { manager: managerId } : {};
  const periodQs = (key: string) => `period=custom&from=${key}&to=${key}`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={drill ? `${drill.name}'s day` : "End-of-day summary"}
        description={`${weekdayDate(dateKey)} ${dateKey.slice(0, 4)}${dateKey === today ? " · live numbers" : ""}`}
        back={
          drill ? (
            <Breadcrumb
              items={[
                { label: "Roll-up", href: "/tasks/report/rollup" },
                { label: `${drill.name}'s team`, href: `/tasks/report?manager=${drill.id}&${periodQs(dateKey)}` },
                { label: "Day summary" },
              ]}
            />
          ) : undefined
        }
        actions={<SummaryDateNav path={PATH} dateKey={dateKey} today={today} extra={extra} />}
      />
      <ReportNav active="summary" items={nav} />

      {s.scopeSize === 0 ? (
        <Card>
          <EmptyState icon={Users} title={drill ? `No one reports to ${drill.name} right now.` : "The summary covers your direct reports. No one reports to you yet."} />
        </Card>
      ) : (
        <>
          <Card className={allClear ? "border-success/30 bg-success-soft/40" : undefined}>
            <div className="flex items-start gap-3 p-4 lg:p-5">
              {allClear && <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-success" aria-hidden />}
              <div className="min-w-0">
                <p className="text-[17px] leading-6 font-semibold text-balance lg:text-lg">{s.headline}</p>
                {!allClear && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <StatusPill tone="success" className="px-3 py-1 text-[13px]">
                      Done <span className="tnum font-semibold">{s.total.done}</span>
                    </StatusPill>
                    <StatusPill tone="neutral" className="px-3 py-1 text-[13px]">
                      Pending <span className="tnum font-semibold">{s.total.pending}</span>
                    </StatusPill>
                    <StatusPill tone={s.total.overdue ? "danger" : "neutral"} className="px-3 py-1 text-[13px]">
                      Overdue <span className="tnum font-semibold">{s.total.overdue}</span>
                    </StatusPill>
                    {s.total.blocked > 0 && (
                      <StatusPill tone="warning" className="px-3 py-1 text-[13px]">
                        Blocked <span className="tnum font-semibold">{s.total.blocked}</span>
                      </StatusPill>
                    )}
                    <Link href={`/tasks/report?${periodQs(dateKey)}${managerId ? `&manager=${managerId}` : ""}`} className="inline-flex items-center gap-0.5 px-2 py-1 text-[13px] font-medium text-primary hover:underline">
                      Open board <ChevronRight className="size-3.5" aria-hidden />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </Card>

          {groups.length > 0 ? (
            <section aria-labelledby="pending-h" className="flex flex-col gap-2">
              <h2 id="pending-h" className="text-[15px] font-semibold">
                Pending <span className="tnum font-normal text-fg-muted">{groups.reduce((n, g) => n + g.older.length + g.today.length, 0)}</span>
              </h2>
              <SummaryPending groups={groups} readOnly={readOnly} dayLabel={dayLabel} today={today} nowIso={now.toISOString()} taskLinks={taskLinks} />
            </section>
          ) : (
            !allClear && (
              <Card>
                <EmptyState icon={CheckCircle2} title={`Nothing is pending. Everything due ${dayLabel} is done.`} />
              </Card>
            )
          )}

          {done.length > 0 && <SummaryDone tasks={done} readOnly={readOnly} taskLinks={taskLinks} />}

          {s.people.length > 0 && !allClear && (
            <Card>
              <CardHeader title="By person" description={`Tasks due ${dayLabel}, plus anything still pending from before`} />
              <div className="mt-2">
                <Table>
                  <THead>
                    <tr>
                      <TH>Person</TH>
                      <TH className="text-right">Due</TH>
                      <TH className="text-right">Done</TH>
                      <TH className="text-right">Pending</TH>
                      <TH className="hidden sm:table-cell">On time</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {s.people.map((r) => (
                      <TR key={r.person.id}>
                        <TD className="h-12">
                          <span className="flex min-w-0 items-center gap-2">
                            <Avatar name={r.person.name} src={r.person.photoUrl} size={26} />
                            <span className="truncate">{r.person.name}</span>
                          </span>
                        </TD>
                        <TD className="tnum h-12 text-right">{r.metrics.assigned}</TD>
                        <TD className="tnum h-12 text-right">{r.metrics.done}</TD>
                        <TD className="h-12 text-right">
                          <span className="tnum">{r.metrics.pending}</span>
                          {r.metrics.overdue > 0 && <span className="tnum ml-1 text-xs text-danger">({r.metrics.overdue} overdue)</span>}
                        </TD>
                        <TD className="hidden h-12 w-48 sm:table-cell">
                          <PctBar value={r.metrics.onTimePct} tone={pctTone(r.metrics.onTimePct)} />
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            </Card>
          )}

          {s.subLines.length > 0 && (
            <Card>
              <CardHeader title="Your managers' teams" description="One line per team under you. Tap to open their board." />
              <ul className="mt-2 divide-y divide-border">
                {s.subLines.map((r) => (
                  <li key={r.manager.id}>
                    <Link href={`/tasks/report?manager=${r.manager.id}&${periodQs(dateKey)}`} className="flex items-center gap-3 px-4 py-3 hover:bg-subtle/60">
                      <Avatar name={r.manager.name} src={r.manager.photoUrl} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{r.manager.name}&apos;s team</div>
                        <div className="text-xs text-fg-muted">
                          <span className="tnum">{r.metrics.assigned}</span> tasks · <span className="tnum">{r.metrics.done}</span> done · <span className="tnum">{r.metrics.pending}</span> pending
                          {r.metrics.overdue > 0 && (
                            <>
                              {" "}
                              (<span className="tnum text-danger">{r.metrics.overdue} overdue</span>)
                            </>
                          )}
                        </div>
                      </div>
                      <span className="hidden text-xs text-fg-muted sm:inline">
                        On time <Pct value={r.metrics.onTimePct} className="font-medium text-fg" />
                      </span>
                      <ChevronRight className="size-4 text-fg-muted" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {!drill && (
        <Card>
          <CardHeader title="Past summaries" description="What each evening summary said, for the last 3 weeks." />
          {history.length === 0 ? (
            <EmptyState icon={History} title="Your first summary is saved at 7 pm on your next working day." className="py-8" />
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {history.map((h) => (
                <li key={h.id}>
                  <Link href={h.dateKey === today ? PATH : `${PATH}?date=${h.dateKey}`} className={`flex items-start gap-3 px-4 py-3 hover:bg-subtle/60 ${h.dateKey === dateKey ? "bg-primary-soft/40" : ""}`}>
                    <div className="w-[88px] shrink-0">
                      <div className="text-sm font-medium">{weekdayDate(h.dateKey)}</div>
                      <div className="text-xs text-fg-muted">{longDate(h.dateKey).slice(-4)}</div>
                    </div>
                    <p className="min-w-0 flex-1 text-sm text-fg-muted">{h.headline}</p>
                    {h.acted ? (
                      <StatusPill tone="success" className="shrink-0 text-xs">
                        Acted on
                      </StatusPill>
                    ) : !h.sent ? (
                      <StatusPill tone="neutral" className="shrink-0 text-xs">
                        Not sent
                      </StatusPill>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {history.length > 0 && <p className="px-4 pb-3 text-xs text-fg-muted">{plural(history.length, "summary", "summaries")} saved.</p>}
        </Card>
      )}
    </div>
  );
}
