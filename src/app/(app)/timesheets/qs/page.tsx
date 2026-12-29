import Link from "next/link";
import { AlertTriangle, CalendarClock, ClipboardCheck, FileSignature, Hourglass, Users } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { qsBoard, registerLookups } from "@/lib/services/tasks/qs";
import { FilterBar, FilterSelect, KindChip, QsTabs } from "@/components/tasks/qs-views";
import { QsItemButton } from "@/components/tasks/qs-register";
import { formatShortDate } from "@/components/tasks/shared";
import { istDateTime } from "@/components/tasks/timesheet-common";
import { formatAmountShort } from "@/shared/qs";
import { cn } from "@/lib/utils";

export const metadata = { title: "QS board" };

export default async function QsBoardPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const ctx = await requirePermission(["timesheet.self", "timesheet.team"]);
  const sp = await searchParams;
  const projectId = sp.project?.slice(0, 40) || null;
  const [b, lookups] = await Promise.all([qsBoard(ctx, { projectId }), registerLookups(ctx)]);
  const reg = (q: Record<string, string>) => `/timesheets/qs/register?${new URLSearchParams({ ...(projectId ? { project: projectId } : {}), ...q }).toString()}`;

  return (
    <div>
      <PageHeader title="QS board" description="Bills, work orders, measurements, programs, reports and meetings by stage, with what is overdue." actions={<QsItemButton lookups={lookups} defaultProjectId={projectId ?? undefined} />} />
      <QsTabs active="/timesheets/qs" />
      <FilterBar action="/timesheets/qs" reset={!!projectId}>
        <FilterSelect label="Project" name="project" value={projectId ?? ""} options={[{ value: "", label: "All projects" }, ...b.projects.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))]} />
      </FilterBar>

      {/* Bills: open amounts */}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {b.bills.map((x) => (
          <Link key={x.kind} href={reg({ kind: x.kind })} className="rounded-[10px] border border-border bg-surface p-4 shadow-card hover:border-primary/40">
            <div className="flex items-center gap-2 text-xs text-fg-muted">
              <KindChip kind={x.kind} /> open
            </div>
            <div className="mt-1 text-[22px] leading-7 font-semibold tnum">{x.count}</div>
            <div className="text-xs text-fg-muted tnum">
              {x.amountPaise ? `${formatAmountShort(x.amountPaise)} billed` : "No amounts entered"}
              {x.certifiedPaise ? ` · ${formatAmountShort(x.certifiedPaise)} certified` : ""}
            </div>
          </Link>
        ))}
      </div>

      {/* Stage lanes */}
      <div className="mb-4 grid gap-3 lg:grid-cols-2">
        {b.lanes.map((lane) => (
          <Card key={lane.kind}>
            <CardHeader title={lane.label} description={`${lane.openCount} open`} action={<Link className="text-sm text-primary hover:underline" href={reg({ kind: lane.kind })}>Open list</Link>} />
            <div className="flex gap-2 overflow-x-auto p-3">
              {lane.stages.map((st) => (
                <Link
                  key={st.key}
                  href={reg({ kind: lane.kind, stage: st.key, open: st.done ? "all" : "open" })}
                  className={cn("flex min-w-28 flex-1 flex-col rounded-[8px] border px-3 py-2 hover:border-primary/40", st.count ? "border-border bg-surface" : "border-dashed border-border bg-subtle/40 text-fg-muted")}
                >
                  <span className="text-xs leading-4">{st.label}</span>
                  <span className="mt-1 text-lg font-semibold tnum">{st.count}</span>
                  {lane.hasAmount && st.amountPaise ? <span className="text-xs text-fg-muted tnum">{formatAmountShort(st.amountPaise)}</span> : null}
                  {st.done && <span className="text-[11px] text-fg-muted">last 30 days</span>}
                </Link>
              ))}
            </div>
          </Card>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader title="Overdue" icon={<AlertTriangle className="size-4 text-danger" aria-hidden />} description={b.overdue.length ? `${b.overdue.length} past the due date` : "Nothing overdue"} />
          <ItemList rows={b.overdue} empty="Nothing is past its due date." due />
        </Card>
        <Card>
          <CardHeader title="Due in the next 7 days" icon={<CalendarClock className="size-4 text-warning" aria-hidden />} />
          <ItemList rows={b.dueSoon} empty="Nothing due this week." due />
        </Card>
        <Card>
          <CardHeader title="Stuck" icon={<Hourglass className="size-4 text-warning" aria-hidden />} description={b.stuck.length ? "At the same stage for 15 days or more (meetings 7)" : "Nothing stuck"} />
          {b.stuck.length ? (
            <ul className="divide-y divide-border">
              {b.stuck.map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-4 py-2.5">
                  <KindChip kind={r.kind} className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <Link href={`/timesheets/qs/${r.id}`} className="block truncate text-sm font-medium hover:text-primary">
                      {r.label}
                    </Link>
                    <div className="text-xs text-fg-muted">
                      {r.project} · {r.stageLabel} since {formatShortDate(r.since)}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-warning tnum">{r.days} days</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-sm text-fg-muted">Nothing has been at one stage for 15 days.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Action points open" icon={<ClipboardCheck className="size-4 text-fg-muted" aria-hidden />} description={b.points.length ? `${b.points.filter((p) => p.overdue).length} past their date` : "None open"} />
          {b.points.length ? (
            <ul className="divide-y divide-border">
              {b.points.map((p) => (
                <li key={p.id} className="px-4 py-2.5 text-sm">
                  <Link href={`/timesheets/qs/${p.item.id}`} className="font-medium hover:text-primary">
                    {p.text}
                  </Link>
                  <div className="text-xs text-fg-muted">
                    {p.owner ?? "Nobody yet"} · {p.item.label}
                    {p.dueDate ? <span className={p.overdue ? "font-medium text-danger" : ""}> · by {formatShortDate(p.dueDate)}</span> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-sm text-fg-muted">No open action points. Add them on a meeting&apos;s page.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Work orders: billed against value" icon={<FileSignature className="size-4 text-fg-muted" aria-hidden />} description="Open work orders, those billed past their value first" />
          {b.workOrders.length ? (
            <ul className="divide-y divide-border">
              {b.workOrders.map((w) => {
                const pct = w.billing.valuePaise ? Math.min(100, Math.round((w.billing.billedPaise / w.billing.valuePaise) * 100)) : null;
                return (
                  <li key={w.id} className="px-4 py-2.5">
                    <div className="flex items-start justify-between gap-3 text-sm">
                      <Link href={`/timesheets/qs/${w.id}`} className="min-w-0 truncate font-medium hover:text-primary">
                        {w.label}
                      </Link>
                      <span className={cn("shrink-0 text-xs font-semibold tnum", w.billing.overBilled && "text-danger")}>
                        {w.billing.valuePaise === null ? "No value set" : `${formatAmountShort(w.billing.billedPaise)} of ${formatAmountShort(w.billing.valuePaise)}`}
                      </span>
                    </div>
                    <div className="text-xs text-fg-muted">
                      {w.project}
                      {w.party ? ` · ${w.party}` : ""} · {w.billing.bills} bills
                      {w.billing.overBilled ? <span className="font-medium text-danger"> · billed past value</span> : w.billing.balancePaise !== null ? ` · ${formatAmountShort(w.billing.balancePaise)} left` : ""}
                    </div>
                    {pct !== null && (
                      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle">
                        <div className={cn("h-full", w.billing.overBilled ? "bg-danger" : "bg-primary")} style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-4 py-6 text-sm text-fg-muted">No open work orders.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Meetings" icon={<Users className="size-4 text-fg-muted" aria-hidden />} action={<Link className="text-sm text-primary hover:underline" href={reg({ kind: "MEETING", open: "all" })}>All meetings</Link>} />
          {b.meetings.length ? (
            <ul className="divide-y divide-border">
              {b.meetings.map((m) => (
                <li key={m.id} className="px-4 py-3">
                  <Link href={`/timesheets/qs/${m.id}`} className="font-medium hover:text-primary">
                    {m.label}
                  </Link>
                  <div className="text-xs text-fg-muted">
                    {m.project}
                    {m.meetingAt ? ` · ${istDateTime(m.meetingAt)}` : ""} · {m.stageLabel}
                  </div>
                  {m.openPoints > 0 && <p className="mt-1 text-xs text-fg-muted">{m.openPoints} action points open</p>}
                  {m.actionPoints && <p className="mt-1 line-clamp-3 text-sm whitespace-pre-line">{m.actionPoints}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-sm text-fg-muted">No meetings in the register yet.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Recent changes" />
          {b.recent.length ? (
            <ul className="divide-y divide-border">
              {b.recent.map((e) => (
                <li key={e.id} className="px-4 py-2.5 text-sm">
                  <Link href={`/timesheets/qs/${e.itemId}`} className="font-medium hover:text-primary">
                    {e.label}
                  </Link>
                  <span className="text-fg-muted"> · {e.project}</span>
                  <div className="text-xs text-fg-muted">
                    {e.from ? `${e.from} → ${e.to}` : e.to}
                    {e.by ? ` · ${e.by}` : ""} · {istDateTime(e.at)}
                    {e.note ? ` · ${e.note}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-sm text-fg-muted">No changes yet. Add a bill or work order to start.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function ItemList({ rows, empty, due }: { rows: { id: string; kind: string; label: string; project: string; stageLabel: string; dueDate: string | null; amountPaise: number | null; party: string | null }[]; empty: string; due?: boolean }) {
  if (!rows.length) return <p className="px-4 py-6 text-sm text-fg-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id} className="flex items-start gap-3 px-4 py-2.5">
          <KindChip kind={r.kind} className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <Link href={`/timesheets/qs/${r.id}`} className="block truncate text-sm font-medium hover:text-primary">
              {r.label}
            </Link>
            <div className="text-xs text-fg-muted">
              {r.project} · {r.stageLabel}
              {r.party ? ` · ${r.party}` : ""}
              {r.amountPaise ? ` · ${formatAmountShort(r.amountPaise)}` : ""}
            </div>
          </div>
          {due && r.dueDate && <span className="shrink-0 text-xs font-medium tnum">{formatShortDate(r.dueDate)}</span>}
        </li>
      ))}
    </ul>
  );
}
