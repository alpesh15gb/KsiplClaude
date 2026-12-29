import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { prisma } from "@/lib/db";
import { run } from "@/lib/services/tasks/result";
import { reportFilters } from "@/lib/services/tasks/qs";
import { planView } from "@/lib/services/tasks/qs-more";
import { addDaysKey, istDateKey, weekStartKey } from "@/lib/services/tasks/core";
import { FilterBar, FilterDate, FilterSelect, QsTabs } from "@/components/tasks/qs-views";
import { QsPlanBoard } from "@/components/tasks/qs-plan";
import { TimesheetEmpty } from "@/components/tasks/timesheet-week";
import { formatShortDate } from "@/components/tasks/shared";
import { qsItemLabel } from "@/shared/qs";

export const metadata = { title: "QS weekly plan" };

const KEY = /^\d{4}-\d{2}-\d{2}$/;

export default async function QsPlanPage({ searchParams }: { searchParams: Promise<{ week?: string; employee?: string }> }) {
  const ctx = await requirePermission(["timesheet.self", "timesheet.team"]);
  const sp = await searchParams;
  const today = istDateKey(new Date());
  const week = weekStartKey(sp.week && KEY.test(sp.week) ? sp.week : today);
  const employeeId = sp.employee?.slice(0, 40) || null;
  const [filters, r, items] = await Promise.all([
    reportFilters(ctx),
    run(() => planView(ctx, { weekKey: week, employeeId })),
    prisma.qsItem.findMany({ where: { tenantId: ctx.tenant.id, closedAt: null }, orderBy: [{ updatedAt: "desc" }], take: 600, select: { id: true, projectId: true, kind: true, refNo: true, title: true, stage: true } }),
  ]);
  const nav = (w: string) => `/timesheets/qs/plan?${new URLSearchParams({ week: w, ...(employeeId ? { employee: employeeId } : {}) })}`;

  return (
    <div>
      <PageHeader title="Weekly plan" description="What each person plans to finish this week, next to what their timesheet shows." />
      <QsTabs active="/timesheets/qs/plan" />
      <FilterBar action="/timesheets/qs/plan" reset={!!(employeeId || sp.week)}>
        <FilterDate label="Week of" name="week" value={week} />
        {filters.people.length > 1 && <FilterSelect label="Person" name="employee" value={employeeId ?? ""} options={[{ value: "", label: filters.seesAll ? "Everyone with a plan or QS time" : "Me and my team" }, ...filters.people.map((p) => ({ value: p.id, label: p.name }))]} />}
      </FilterBar>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <Link className="text-primary hover:underline" href={nav(addDaysKey(week, -7))}>
          Last week
        </Link>
        <span className="font-medium">
          {formatShortDate(week, true)} to {formatShortDate(addDaysKey(week, 6), true)}
        </span>
        <Link className="text-primary hover:underline" href={nav(addDaysKey(week, 7))}>
          Next week
        </Link>
        {week !== weekStartKey(today) && (
          <Link className="text-primary hover:underline" href={nav(weekStartKey(today))}>
            This week
          </Link>
        )}
      </div>
      {!r.ok ? (
        <TimesheetEmpty title={r.error} />
      ) : (
        <QsPlanBoard
          weekKey={r.data.weekKey}
          rows={r.data.rows}
          projects={filters.projects}
          items={items.map((i) => ({ id: i.id, projectId: i.projectId, kind: i.kind, stage: i.stage, label: qsItemLabel(i) }))}
          me={ctx.employee?.id ?? null}
        />
      )}
    </div>
  );
}
