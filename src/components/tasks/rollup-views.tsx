// MD roll-up views (spec §7.6 A, §7.8 digest): by supervisor, by department,
// and the attention list. Server-safe (no hooks): every row is a plain link
// into the read-only drill-down.
import * as React from "react";
import Link from "next/link";
import { AlertOctagon, ChevronRight, Clock, UserX } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { DeptRowView, DigestTask, RollupRowView } from "@/lib/services/tasks/ui-report";
import { Pct } from "./shared";
import { PctBar, TrendArrow, pctTone, plural, longDate } from "./report-shared";

function Num({ v, danger }: { v: number; danger?: boolean }) {
  return <span className={cn("tnum", danger && v > 0 ? "font-semibold text-danger" : v === 0 ? "text-fg-muted" : "")}>{v.toLocaleString("en-IN")}</span>;
}

/** Table on desktop, cards on phones. `href(id)` gives the drill-down link. */
export function RollupTable({ rows, href, empty }: { rows: RollupRowView[]; href: (id: string) => string; empty: string }) {
  if (!rows.length)
    return (
      <Card>
        <EmptyState title={empty} />
      </Card>
    );
  return (
    <>
      <Card className="hidden overflow-hidden lg:block">
        <Table>
          <THead>
            <tr>
              <TH>Supervisor</TH>
              <TH className="text-right">Team</TH>
              <TH className="text-right">Present</TH>
              <TH className="text-right">Assigned</TH>
              <TH className="text-right">Done</TH>
              <TH className="text-right">Pending</TH>
              <TH className="text-right">Overdue</TH>
              <TH className="text-right">On time</TH>
              <TH className="w-52">Completion</TH>
              <TH className="w-8" />
            </tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id} className={cn("relative", r.metrics.overdue > 0 && "shadow-[inset_3px_0_0_var(--color-danger)]")}>
                <TD>
                  <Link href={href(r.id)} className="flex min-w-0 items-center gap-3 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">
                    <Avatar name={r.name} src={r.photoUrl} size={34} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{r.name}</span>
                      <span className="block truncate text-xs text-fg-muted">
                        {[r.designation, r.department].filter(Boolean).join(" · ") || "—"}
                        {r.subManagers > 0 && ` · ${plural(r.subManagers, "sub-team")}`}
                      </span>
                    </span>
                  </Link>
                </TD>
                <TD className="text-right">
                  <Num v={r.teamSize} />
                </TD>
                <TD className="text-right">
                  <Pct value={r.presentPct} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.assigned} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.done} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.pending} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.overdue} danger />
                </TD>
                <TD className="text-right">
                  <Pct value={r.metrics.onTimePct} />
                </TD>
                <TD>
                  <span className="flex items-center gap-2">
                    <PctBar value={r.metrics.completionPct} tone={pctTone(r.metrics.completionPct)} className="flex-1" />
                    <TrendArrow trend={r.trend} />
                  </span>
                </TD>
                <TD>
                  <ChevronRight className="size-4 text-fg-muted" aria-hidden />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>

      <ul className="flex flex-col gap-2 lg:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={href(r.id)} className={cn("block rounded-[10px] border border-border bg-surface shadow-card p-4 hover:border-primary/40", r.metrics.overdue > 0 && "border-l-[3px] border-l-danger")}>
              <div className="flex items-center gap-3">
                <Avatar name={r.name} src={r.photoUrl} size={38} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{r.name}</div>
                  <div className="truncate text-xs text-fg-muted">
                    {plural(r.teamSize, "person", "people")}
                    {r.presentPct !== null && ` · ${r.presentPct}% present today`}
                  </div>
                </div>
                <ChevronRight className="size-5 text-fg-muted" aria-hidden />
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                <MiniStat label="Assigned" v={r.metrics.assigned} />
                <MiniStat label="Done" v={r.metrics.done} />
                <MiniStat label="Pending" v={r.metrics.pending} />
                <MiniStat label="Overdue" v={r.metrics.overdue} danger />
              </div>
              <div className="mt-3 flex items-center gap-2 text-xs text-fg-muted">
                <span className="shrink-0">Completion</span>
                <PctBar value={r.metrics.completionPct} tone={pctTone(r.metrics.completionPct)} className="flex-1" />
                <TrendArrow trend={r.trend} />
              </div>
              <div className="mt-1 text-xs text-fg-muted">
                On time <Pct value={r.metrics.onTimePct} className="font-medium text-fg" />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function MiniStat({ label, v, danger }: { label: string; v: number; danger?: boolean }) {
  return (
    <div className="rounded-[6px] bg-app/80 py-1.5">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={cn("tnum text-base font-semibold", danger && v > 0 && "text-danger")}>{v}</div>
    </div>
  );
}

/** Departments as an indented tree (a department includes its child departments). */
export function DepartmentTable({ rows }: { rows: DeptRowView[] }) {
  if (!rows.length)
    return (
      <Card>
        <EmptyState title="No department had tasks due in this period." />
      </Card>
    );
  return (
    <>
      <Card className="hidden overflow-hidden lg:block">
        <Table>
          <THead>
            <tr>
              <TH>Department</TH>
              <TH className="text-right">People</TH>
              <TH className="text-right">Assigned</TH>
              <TH className="text-right">Done</TH>
              <TH className="text-right">Pending</TH>
              <TH className="text-right">Overdue</TH>
              <TH className="text-right">On time</TH>
              <TH className="w-52">Completion</TH>
            </tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id}>
                <TD>
                  <span className="flex items-center gap-2" style={{ paddingLeft: r.depth * 20 }}>
                    {r.depth > 0 && <span aria-hidden className="h-4 w-3 shrink-0 rounded-bl border-b border-l border-border" />}
                    <span className={cn("truncate", r.depth === 0 && "font-semibold")}>{r.name}</span>
                  </span>
                </TD>
                <TD className="text-right">
                  <Num v={r.headcount} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.assigned} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.done} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.pending} />
                </TD>
                <TD className="text-right">
                  <Num v={r.metrics.overdue} danger />
                </TD>
                <TD className="text-right">
                  <Pct value={r.metrics.onTimePct} />
                </TD>
                <TD>
                  <span className="flex items-center gap-2">
                    <PctBar value={r.metrics.completionPct} tone={pctTone(r.metrics.completionPct)} className="flex-1" />
                    <TrendArrow trend={r.trend} />
                  </span>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
      <Card className="divide-y divide-border lg:hidden">
        {rows.map((r) => (
          <div key={r.id} className="px-4 py-3" style={{ paddingLeft: 16 + r.depth * 14 }}>
            <div className="flex items-center justify-between gap-2">
              <span className={cn("truncate text-sm", r.depth === 0 ? "font-semibold" : "font-medium")}>{r.name}</span>
              <span className="tnum shrink-0 text-xs text-fg-muted">{plural(r.headcount, "person", "people")}</span>
            </div>
            <div className="mt-1 text-xs text-fg-muted">
              <span className="tnum">{r.metrics.assigned}</span> assigned · <span className="tnum">{r.metrics.done}</span> done · <span className="tnum">{r.metrics.pending}</span> pending
              {r.metrics.overdue > 0 && (
                <>
                  {" · "}
                  <span className="tnum font-medium text-danger">{r.metrics.overdue} overdue</span>
                </>
              )}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <PctBar value={r.metrics.completionPct} tone={pctTone(r.metrics.completionPct)} className="flex-1" />
              <TrendArrow trend={r.trend} />
            </div>
          </div>
        ))}
      </Card>
    </>
  );
}

/** Attention list from the MD digest. */
export function DigestAttention({
  oldest,
  blocked,
  noAction,
  drillHref,
  taskLinks = true,
}: {
  oldest: DigestTask[];
  blocked: DigestTask[];
  noAction: { id: string; name: string; photoUrl: string | null }[];
  drillHref: (id: string) => string;
  /** False for logins that can't open a task (the auditor): rows show without links. */
  taskLinks?: boolean;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      <AttentionCard icon={Clock} title="Oldest overdue" description="The five tasks overdue the longest" tasks={oldest} empty="Nothing is overdue." unit="overdue" links={taskLinks} />
      <AttentionCard icon={AlertOctagon} title="Blocked over 24 hours" description="No one has resolved these for a day or more" tasks={blocked} empty="No task has been blocked for more than a day." unit="blocked" links={taskLinks} />
      <Card>
        <CardHeader title="Didn't act on yesterday's summary" description="Pending tasks, but no carry forward, extend or verify" />
        {noAction.length === 0 ? (
          <EmptyState icon={UserX} title="Every supervisor acted on their summary." className="py-8" />
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {noAction.map((p) => (
              <li key={p.id}>
                <Link href={drillHref(p.id)} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle/60">
                  <Avatar name={p.name} src={p.photoUrl} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
                  <ChevronRight className="size-4 text-fg-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function TaskRowLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  const cls = "flex items-start gap-3 px-4 py-2.5";
  return href ? <Link href={href} className={`${cls} hover:bg-subtle/60`}>{children}</Link> : <div className={cls}>{children}</div>;
}

function AttentionCard({ icon: Icon, title, description, tasks, empty, unit, links }: { icon: typeof Clock; title: string; description: string; tasks: DigestTask[]; empty: string; unit: string; links: boolean }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {tasks.length === 0 ? (
        <EmptyState icon={Icon} title={empty} className="py-8" />
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {tasks.map((t) => (
            <li key={t.id}>
              <TaskRowLink href={links ? `/tasks/${t.id}` : null}>
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-sm font-medium">{t.title}</div>
                  <div className="text-xs text-fg-muted">
                    {t.person}
                    {t.since && ` · since ${longDate(new Date(new Date(t.since).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10))}`}
                    {t.note && ` · ${t.note}`}
                  </div>
                </div>
                {t.days !== null && (
                  <StatusPill tone={unit === "blocked" ? "warning" : "danger"} className="shrink-0 text-xs">
                    {t.days === 0 ? `${unit} today` : `${plural(t.days, "day")}`}
                  </StatusPill>
                )}
              </TaskRowLink>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
