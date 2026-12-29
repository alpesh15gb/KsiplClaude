import { canAny } from "@/lib/rbac";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { Newspaper } from "lucide-react";
import { requireContext } from "@/lib/auth/session";
import { Card, CardHeader } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { seesAllTasks } from "@/lib/services/tasks/people";
import { istDateKey, type Metrics } from "@/lib/services/tasks/core";
import { summaryHistory } from "@/lib/services/tasks/report";
import {
  canOpenRollup,
  loadDepartments,
  loadDigest,
  loadRollup,
  parseReportQuery,
  periodDescription,
  queryRecord,
  reportNav,
  snapshotView,
} from "@/lib/services/tasks/ui-report";
import { Delta, KpiStrip, ReportNav, buildHref, weekdayDate, type Kpi } from "@/components/tasks/report-shared";
import { PeriodPicker } from "@/components/tasks/report-filters";
import { DepartmentTable, DigestAttention, RollupTable } from "@/components/tasks/rollup-views";

export const metadata = { title: "Work roll-up" };

const PATH = "/tasks/report/rollup";
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? undefined;
type Tab = "managers" | "departments" | "digest";

function kpis(current: Metrics, previous: Metrics, presentPct: number | null, presentLabel: string): Kpi[] {
  const pctText = (v: number | null) => (v === null ? "—" : `${v}%`);
  return [
    { key: "assigned", label: "Assigned", value: current.assigned.toLocaleString("en-IN"), tone: "primary", hint: <Delta current={current.assigned} previous={previous.assigned} /> },
    { key: "done", label: "Done", value: current.done.toLocaleString("en-IN"), tone: "success", hint: <Delta current={current.done} previous={previous.done} /> },
    { key: "pending", label: "Pending", value: current.pending.toLocaleString("en-IN"), tone: "neutral", hint: <Delta current={current.pending} previous={previous.pending} goodWhenUp={false} /> },
    { key: "overdue", label: "Overdue", value: current.overdue.toLocaleString("en-IN"), tone: "danger", emphasise: current.overdue > 0, hint: <Delta current={current.overdue} previous={previous.overdue} goodWhenUp={false} /> },
    { key: "ontime", label: "On time", value: pctText(current.onTimePct), tone: "success", hint: <Delta current={current.onTimePct} previous={previous.onTimePct} unit=" pts" /> },
    { key: "completion", label: "Completion", value: pctText(current.completionPct), tone: "info", hint: <Delta current={current.completionPct} previous={previous.completionPct} unit=" pts" /> },
    { key: "present", label: presentLabel, value: pctText(presentPct), tone: "primary", hint: "From device punches" },
  ];
}

export default async function RollupPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requireContext();
  if (!(await canOpenRollup(ctx))) forbidden();
  const sp = await searchParams;
  const now = new Date();
  const today = istDateKey(now);
  const yesterday = istDateKey(new Date(now.getTime() - 86400_000));
  const q = parseReportQuery(sp, now);
  const all = seesAllTasks(ctx);
  const rawTab = one(sp.tab);
  const tab: Tab = all && (rawTab === "departments" || rawTab === "digest") ? rawTab : "managers";
  const kind = one(sp.kind) === "weekly" ? "weekly" : "daily";
  // MD opens on the managers reporting to them; HR / Auditor (no team of their own) on every manager.
  const allParam = one(sp.all);
  const allManagers = all && (allParam === "1" || (allParam !== "0" && !ctx.roles.includes("MD")));

  const periodRec = Object.fromEntries(Object.entries(queryRecord(q)).filter(([k]) => k === "period" || k === "from" || k === "to"));
  const custom = q.period === "custom" ? { from: q.from!, to: q.to! } : undefined;
  const base: Record<string, string> = { ...periodRec, ...(tab !== "managers" ? { tab } : {}), ...(allParam ? { all: allParam } : {}) };
  const drill = (id: string) => buildHref("/tasks/report", periodRec, { manager: id });

  const [nav, data, depts, digest, history] = await Promise.all([
    reportNav(ctx),
    tab !== "digest" ? loadRollup(ctx, { period: q.period, custom, all: allManagers }, now) : Promise.resolve(null),
    tab === "departments" ? loadDepartments(ctx, { period: q.period, custom }, now) : Promise.resolve([]),
    tab === "digest" ? loadDigest(ctx, kind, now) : Promise.resolve(null),
    tab === "digest" ? summaryHistory(ctx, 14) : Promise.resolve([]),
  ]);
  const digestHistory = history.filter((h) => h.kind === (kind === "weekly" ? "MD_WEEKLY" : "MD_DAILY")).map(snapshotView);

  const tabs: { key: Tab; label: string }[] = [
    { key: "managers", label: "By supervisor" },
    ...(all ? ([{ key: "departments", label: "By department" }, { key: "digest", label: "Morning digest" }] as const) : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Roll-up"
        description={
          tab === "digest"
            ? `What the ${kind === "weekly" ? "Monday 8:30 am weekly" : "8:30 am daily"} digest says · ${periodDescription(digest!.period)}`
            : `${all ? "Company" : "Your teams"} · ${periodDescription(data!.period)} · read-only`
        }
      />
      <ReportNav active="rollup" items={nav} />

      {tab !== "digest" && <PeriodPicker path={PATH} query={base} today={today} />}

      {data && <KpiStrip items={kpis(data.kpis.current, data.kpis.previous, data.kpis.presentPct, all ? "Present today" : "Team present")} />}

      {tabs.length > 1 && (
        <nav aria-label="Roll-up views" className="-mx-4 flex gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          {tabs.map((t) => {
            const href = buildHref(PATH, { ...periodRec, ...(allParam ? { all: allParam } : {}) }, { tab: t.key === "managers" ? null : t.key });
            const active = t.key === tab;
            return (
              <Link
                key={t.key}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap",
                  active ? "border-fg bg-fg text-surface" : "border-border bg-surface text-fg-muted hover:text-fg",
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
      )}

      {tab === "managers" && data && (
        <section className="flex flex-col gap-3" aria-label="By supervisor">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-fg-muted">Worst first: most overdue, then most pending. Tap a supervisor to see their board.</p>
            {all && (
              <Segmented
                label="Which supervisors"
                value={allManagers ? "all" : "mine"}
                items={[
                  { key: "mine", label: "Reporting to me", href: buildHref(PATH, base, { all: "0" }) },
                  { key: "all", label: "All managers", href: buildHref(PATH, base, { all: "1" }) },
                ]}
              />
            )}
          </div>
          <RollupTable rows={data.rows} href={drill} empty={allManagers ? "No managers with teams yet." : "No managers report to you. Switch to All managers."} />
        </section>
      )}

      {tab === "departments" && (
        <section className="flex flex-col gap-3" aria-label="By department">
          <p className="text-sm text-fg-muted">Each department includes its sub-departments. Tasks count where the person sat when the task was assigned.</p>
          <DepartmentTable rows={depts} />
        </section>
      )}

      {tab === "digest" && digest && (
        <section className="flex flex-col gap-4" aria-label="Morning digest">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              label="Digest"
              value={kind}
              items={[
                { key: "daily", label: "Daily", href: buildHref(PATH, { tab: "digest" }) },
                { key: "weekly", label: "Weekly", href: buildHref(PATH, { tab: "digest", kind: "weekly" }) },
              ]}
            />
            <span className="text-xs text-fg-muted">{kind === "weekly" ? "Covers last Monday to Sunday" : "Covers the previous day, after supervisors had the evening to act"}</span>
          </div>

          <Card>
            <div className="p-4 lg:p-5">
              <p className="text-[17px] leading-6 font-semibold lg:text-lg">{digest.headline}.</p>
              <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
                <DigestFigure label="Completion" value={digest.company.completionPct} prev={digest.previous.completionPct} pct />
                <DigestFigure label="On time" value={digest.company.onTimePct} prev={digest.previous.onTimePct} pct />
                <DigestFigure label="Pending" value={digest.company.pending} prev={digest.previous.pending} lowerIsBetter />
                <DigestFigure label="Overdue" value={digest.company.overdue} prev={digest.previous.overdue} lowerIsBetter />
              </div>
            </div>
          </Card>

          <div className="flex flex-col gap-2">
            <h2 className="text-[15px] font-semibold">Needs attention</h2>
            <DigestAttention oldest={digest.oldest} blocked={digest.blocked} noAction={digest.noAction} drillHref={(id) => buildHref("/tasks/report/summary", { manager: id, date: yesterday })} taskLinks={canAny(ctx.roles, ["tasks.self", "tasks.assign", "tasks.viewAll"])} />
          </div>

          {digest.rows.length > 0 && (
            <div className="flex flex-col gap-2">
              <h2 className="text-[15px] font-semibold">Supervisors reporting to you</h2>
              <RollupTable rows={digest.rows} href={(id) => buildHref("/tasks/report", { period: kind === "weekly" ? "last_week" : "yesterday" }, { manager: id })} empty="" />
            </div>
          )}

          <Card>
            <CardHeader title="Past digests" description="What each digest said when it was sent" />
            {digestHistory.length === 0 ? (
              <EmptyState icon={Newspaper} title={`Digests you receive are saved here. The next one arrives ${kind === "weekly" ? "on Monday" : "tomorrow"} at 8:30 am.`} className="py-8" />
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {digestHistory.map((h) => (
                  <li key={h.id} className="flex items-start gap-3 px-4 py-3">
                    <span className="w-[88px] shrink-0 text-sm font-medium">{weekdayDate(h.dateKey)}</span>
                    <p className="min-w-0 flex-1 text-sm text-fg-muted">{h.headline}</p>
                    {h.sent && (
                      <StatusPill tone="success" className="shrink-0 text-xs">
                        Sent
                      </StatusPill>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      )}
    </div>
  );
}

function DigestFigure({ label, value, prev, pct, lowerIsBetter }: { label: string; value: number | null; prev: number | null; pct?: boolean; lowerIsBetter?: boolean }) {
  return (
    <div>
      <div className="text-xs text-fg-muted">{label}</div>
      <div className="tnum text-lg font-semibold">{value === null ? "—" : pct ? `${value}%` : value.toLocaleString("en-IN")}</div>
      <div className="text-xs">
        <Delta current={value} previous={prev} unit={pct ? " pts" : ""} goodWhenUp={!lowerIsBetter} />
      </div>
    </div>
  );
}
