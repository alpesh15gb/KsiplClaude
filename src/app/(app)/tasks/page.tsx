import Link from "next/link";
import { BarChart3, ListChecks, Plus, UserRoundX } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatChip } from "@/components/ui/badge";
import { formatWeekdayDate } from "@/lib/utils";
import { myTasks } from "@/lib/services/tasks/tasks";
import { getTaskSettings, getTimesheetPolicy } from "@/lib/services/tasks/settings";
import { hasManager, mayAssign } from "@/lib/services/tasks/ui-tasks";
import { istDateKey, istAt, addDaysKey } from "@/lib/services/tasks/core";
import { MyTasks, type MyTabKey } from "@/components/tasks/my-tasks";
import { AddMyTaskButton } from "@/components/tasks/my-add-task";
import { toRowVM } from "@/components/tasks/task-model";

export const metadata = { title: "My tasks" };

const TABS: MyTabKey[] = ["new", "today", "upcoming", "done"];

export default async function MyTasksPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requirePermission("tasks.self");
  const sp = await searchParams;
  const assigner = mayAssign(ctx);

  if (!ctx.employee) {
    return (
      <div>
        <PageHeader title="My tasks" />
        <Card>
          <EmptyState icon={UserRoundX} title="Tasks need an employee record. Ask HR Admin to link your account to your profile." />
        </Card>
      </div>
    );
  }

  const now = new Date();
  const [data, settings, policy, canPropose] = await Promise.all([
    myTasks(ctx, now),
    getTaskSettings(ctx.tenant.id),
    getTimesheetPolicy(ctx.tenant.id),
    hasManager(ctx),
  ]);
  const myId = ctx.employee.id;
  const vm = (rows: typeof data.today) => rows.map((t) => toRowVM(t, data.projects, data.people, myId));
  const lists = { new: vm(data.new), today: vm(data.today), upcoming: vm(data.upcoming), done: vm(data.done) };

  const todayKey = istDateKey(now);
  const endToday = istAt(addDaysKey(todayKey, 1), "00:00");
  const open = [...data.new, ...data.today, ...data.upcoming];
  const dueToday = open.filter((t) => t.dueAt && t.dueAt >= now && t.dueAt < endToday).length;
  const weekAgo = new Date(now.getTime() - 7 * 86400_000);
  const doneWeek = data.done.filter((t) => t.doneAt && t.doneAt >= weekAgo).length;

  const requested = TABS.includes(sp.tab as MyTabKey) ? (sp.tab as MyTabKey) : null;
  const initialTab: MyTabKey = requested ?? (lists.new.length ? "new" : "today");
  const addButton = <AddMyTaskButton variant={assigner ? "secondary" : "primary"} canPropose={canPropose} todayKey={todayKey} />;

  return (
    <div className="mx-auto w-full max-w-4xl">
      <PageHeader
        title="My tasks"
        description={
          <span className="tnum">
            {formatWeekdayDate(now)}
            {open.length ? ` · ${open.length} open` : " · All clear"}
          </span>
        }
        actions={
          <>
            {assigner && (
              <Button asChild>
                <Link href="/tasks/assign">
                  <Plus /> Assign task
                </Link>
              </Button>
            )}
            {addButton}
            {assigner && (
              <Button asChild variant="ghost">
                <Link href="/tasks/report">
                  <BarChart3 /> Work report
                </Link>
              </Button>
            )}
          </>
        }
      />

      {open.length + data.done.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2" aria-label="Summary">
          {data.overdue > 0 && <StatChip label="Overdue" value={data.overdue} tone="danger" />}
          <StatChip label="Due today" value={dueToday} tone="primary" />
          {data.blocked > 0 && <StatChip label="Blocked" value={data.blocked} tone="warning" />}
          <StatChip label="Done this week" value={doneWeek} tone="success" />
        </div>
      )}

      <MyTasks
        lists={lists}
        nowIso={now.toISOString()}
        initialTab={initialTab}
        timesheetsOn={policy.mode !== "OFF"}
        cameraOnly={settings.proofCameraOnly}
        onAddTask={addButton}
      />

      {open.length + data.done.length > 0 && (
        <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-xs text-fg-muted">
          <ListChecks className="size-3.5" aria-hidden />
          Overdue work is always at the top. Done shows the last 30 days.
        </p>
      )}
    </div>
  );
}
