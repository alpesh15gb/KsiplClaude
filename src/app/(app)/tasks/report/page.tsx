import { canAny } from "@/lib/rbac";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { ClipboardList, Eye, Plus, Users } from "lucide-react";
import { requireContext } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { hasDeeperTeam, seesAllTasks } from "@/lib/services/tasks/people";
import { formatDelay, istDateKey } from "@/lib/services/tasks/core";
import {
  STATUS_FILTER_LABEL,
  canAssignTasks,
  canOpenReport,
  canOpenRollup,
  filterOptions,
  loadBoard,
  parseReportQuery,
  periodDescription,
  queryRecord,
  reportNav,
  type StatusFilter,
} from "@/lib/services/tasks/ui-report";
import { Breadcrumb, KpiStrip, ReportNav, buildHref, plural, type Kpi } from "@/components/tasks/report-shared";
import { PeriodPicker, ReportFilters } from "@/components/tasks/report-filters";
import { ReportBoard } from "@/components/tasks/report-board";
import { ReportExport } from "@/components/tasks/report-export";

export const metadata = { title: "Work report" };

const PATH = "/tasks/report";

export default async function WorkReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireContext();
  if (!canOpenReport(ctx)) forbidden();
  const now = new Date();
  const today = istDateKey(now);
  const q = parseReportQuery(await searchParams, now);

  let view;
  try {
    view = await loadBoard(ctx, q, now);
  } catch (e) {
    if (e instanceof Error && e.message === "forbidden") forbidden();
    throw e;
  }
  const [options, nav, rollupAllowed] = await Promise.all([filterOptions(ctx, view.allPeople), reportNav(ctx), canOpenRollup(ctx)]);

  const query = queryRecord(q);
  const t = view.total;
  const drill = view.manager && q.manager !== ctx.employee?.id ? view.manager : null;
  const canAssign = canAssignTasks(ctx);
  const filtersActive = !!(q.project || q.category || q.priority || q.person || q.mine);
  const periodQuery = Object.fromEntries(Object.entries(query).filter(([k]) => k === "period" || k === "from" || k === "to"));
  const drillHref = buildHref(PATH, periodQuery, { manager: "__ID__" }).replace("__ID__", "{id}");

  const oldestOverdueDays = view.tasks.reduce((max, x) => {
    if (!x.overdue || !x.dueAt) return max;
    return Math.max(max, Math.floor((now.getTime() - Date.parse(x.originalDueAt ?? x.dueAt)) / 86400_000));
  }, 0);
  // The tile that lights up for the current status filter (On time / Completion only filter, never light up).
  const activeKey = q.status ?? "assigned";
  const kpi = (key: string, label: string, value: string, tone: Kpi["tone"], status: StatusFilter | null, extra: Partial<Kpi> = {}): Kpi => ({
    key,
    label,
    value,
    tone,
    href: buildHref(PATH, query, { status }),
    active: key === activeKey,
    ...extra,
  });
  const kpis: Kpi[] = [
    kpi("assigned", "Assigned", String(t.assigned), "primary", null, { hint: t.upcoming ? `${t.upcoming} upcoming` : "Due in this period", ariaLabel: "Show all tasks" }),
    kpi("done", "Done", String(t.done), "success", "done", { hint: t.alsoCompleted ? `+${t.alsoCompleted} due at other times` : undefined, ariaLabel: "Show done tasks" }),
    kpi("pending", "Pending", String(t.pending), "neutral", "pending", { hint: t.olderOverdue ? `${t.olderOverdue} from earlier` : undefined, ariaLabel: "Show pending tasks" }),
    kpi("overdue", "Overdue", String(t.overdue), "danger", "overdue", { emphasise: t.overdue > 0, hint: oldestOverdueDays > 0 ? `Oldest ${plural(oldestOverdueDays, "day")}` : undefined, ariaLabel: "Show overdue tasks" }),
    kpi("blocked", "Blocked", String(t.blocked), "warning", "blocked", { emphasise: t.blocked > 0, ariaLabel: "Show blocked tasks" }),
    kpi("ontime", "On time", t.onTimePct === null ? "—" : `${t.onTimePct}%`, "success", "done", { hint: t.done ? `${t.doneOnTime} of ${t.done} done` : "Nothing done yet", ariaLabel: "Show done tasks to see which were late" }),
    kpi("completion", "Completion", t.completionPct === null ? "—" : `${t.completionPct}%`, "info", "pending", { hint: t.assigned ? `${t.done} of ${t.assigned}` : "Nothing due", ariaLabel: "Show what's left to complete" }),
  ];
  if (view.awaitingCount > 0) kpis.splice(5, 0, kpi("awaiting", "To check", String(view.awaitingCount), "info", "awaiting", { hint: "Done, waiting for a check", ariaLabel: "Show tasks waiting for a check" }));

  const header = (
    <PageHeader
      title={drill ? `${drill.name}'s team` : "Work report"}
      description={
        <>
          {periodDescription(view.period)}
          {view.scopeSize > 0 && <span className="text-fg-muted"> · {plural(view.scopeSize, "person", "people")}</span>}
        </>
      }
      back={
        drill ? (
          <Breadcrumb
            items={[
              seesAllTasks(ctx) || rollupAllowed ? { label: "Roll-up", href: buildHref("/tasks/report/rollup", periodQuery) } : { label: "Work report", href: PATH },
              { label: `${drill.name}'s team` },
            ]}
          />
        ) : undefined
      }
      actions={
        <>
          {view.scopeSize > 0 && <ReportExport query={query} />}
          {canAssign && (
            <Button asChild>
              <Link href="/tasks/assign">
                <Plus /> Assign task
              </Link>
            </Button>
          )}
        </>
      }
    />
  );

  if (view.scopeSize === 0) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        <ReportNav active="board" items={nav} />
        <Card>
          {drill ? (
            <EmptyState icon={Users} title={`No one reports to ${drill.name} right now.`} />
          ) : rollupAllowed ? (
            <EmptyState
              icon={Users}
              title="No one reports to you directly. See every supervisor's done and pending work in the roll-up."
              action={
                <Button asChild variant="secondary">
                  <Link href="/tasks/report/rollup">Open roll-up</Link>
                </Button>
              }
            />
          ) : (
            <EmptyState icon={Users} title="No one reports to you yet. Ask HR Admin to set reporting lines." />
          )}
        </Card>
      </div>
    );
  }

  const nothingAtAll = view.allTaskCount === 0 && t.assigned === 0 && t.pending === 0;

  return (
    <div className="flex flex-col gap-4">
      {header}
      <ReportNav active="board" items={nav} />

      {view.readOnly && (
        <div className="flex items-start gap-2.5 rounded-[10px] border border-info/30 bg-info-soft px-4 py-3 text-sm text-fg">
          <Eye className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          <p>
            Read-only view. You can open any task to see its details, proof and history, but changes stay with {drill ? drill.name : "the supervisor"}.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <PeriodPicker path={PATH} query={query} today={today} />
        <ReportFilters
          path={PATH}
          query={query}
          options={options}
          showScope={drill ? view.hasSubManagers || q.scope === "all" : hasDeeperTeam(ctx)}
          showMine={canAssign && !drill}
        />
      </div>

      <KpiStrip items={kpis} />
      {(t.avgDelayHours !== null || t.alsoCompleted > 0) && (
        <p className="-mt-1 text-xs text-fg-muted">
          {t.avgDelayHours !== null && (
            <>
              Late tasks finished on average <span className="tnum font-medium text-fg">{formatDelay(t.avgDelayHours)}</span> after their due time.{" "}
            </>
          )}
          {t.alsoCompleted > 0 && <>{plural(t.alsoCompleted, "task")} due at other times also got done in this period.</>}
        </p>
      )}

      {nothingAtAll ? (
        <Card>
          {filtersActive ? (
            <EmptyState
              icon={ClipboardList}
              title="No records for these filters."
              action={
                <Button asChild variant="secondary">
                  <Link href={buildHref(PATH, query, { project: null, category: null, priority: null, person: null, mine: null, status: null })}>Clear filters</Link>
                </Button>
              }
            />
          ) : q.period === "today" && canAssign && !view.readOnly ? (
            <EmptyState
              icon={ClipboardList}
              title={drill ? `Nothing is due today in ${drill.name}'s team.` : "You haven't assigned any work for today yet."}
              action={
                <Button asChild>
                  <Link href="/tasks/assign">
                    <Plus /> Assign task
                  </Link>
                </Button>
              }
            />
          ) : (
            <EmptyState icon={ClipboardList} title="Nothing was due in this period and nothing is pending." />
          )}
        </Card>
      ) : (
        <ReportBoard
          path={PATH}
          query={query}
          view={q.view ?? "auto"}
          people={view.people}
          tasks={view.tasks}
          statusFilter={q.status}
          statusLabel={q.status ? STATUS_FILTER_LABEL[q.status] : undefined}
          readOnly={view.readOnly}
          taskLinks={canAny(ctx.roles, ["tasks.self", "tasks.assign", "tasks.viewAll"])}
          canAssign={canAssign}
          assignHref={canAssign ? "/tasks/assign" : null}
          drillHref={drillHref}
          nowIso={now.toISOString()}
          today={today}
        />
      )}
    </div>
  );
}
