import Link from "next/link";
import { Users } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/ui/misc";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { run } from "@/lib/services/tasks/result";
import { weekView } from "@/lib/services/tasks/timesheets";
import { timesheetExtras, timesheetTaskOptions } from "@/lib/services/tasks/admin";
import { TimesheetEmpty, TimesheetWeek } from "@/components/tasks/timesheet-week";
import { TimesheetHistory } from "@/components/tasks/timesheet-history";
import { TimesheetExportMenu } from "@/components/tasks/timesheet-export";
import { MODE_LABEL } from "@/components/tasks/timesheet-common";
import { Segmented } from "@/components/ui/segmented";
import { TimesheetScopeSwitch } from "@/components/tasks/timesheet-scope-switch";

export const metadata = { title: "My timesheet" };

const KEY = /^\d{4}-\d{2}-\d{2}$/;
const validKey = (v: string | undefined) => (v && KEY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined);

export default async function TimesheetsPage({ searchParams }: { searchParams: Promise<{ week?: string; view?: string }> }) {
  const ctx = await requirePermission(["timesheet.self", "timesheet.team"]);
  const sp = await searchParams;
  const canTeam = can(ctx.roles, "timesheet.team");
  const both = canTeam && !!ctx.employee && can(ctx.roles, "timesheet.self");
  const week = validKey(sp.week);
  const teamLink = both ? <TimesheetScopeSwitch value="self" week={week} /> : canTeam ? (
    <Link href="/timesheets/team" className={buttonVariants({ variant: "secondary" })}>
      <Users /> Team timesheets
    </Link>
  ) : null;

  if (!ctx.employee || !can(ctx.roles, "timesheet.self")) {
    return (
      <div>
        <PageHeader title="My timesheet" actions={teamLink} />
        <TimesheetEmpty title="Your login isn't linked to an employee record, so there's no timesheet to fill. Ask HR Admin to link it." action={teamLink} />
      </div>
    );
  }

  const r = await run(() => weekView(ctx, { dateKey: week }));
  if (!r.ok) {
    return (
      <div>
        <PageHeader title="My timesheet" actions={teamLink} />
        <TimesheetEmpty title={r.error} />
      </div>
    );
  }
  const view = r.data;
  const layout: "day" | "week" = sp.view === "week" ? "week" : "day";
  const [tasks, extras] = await Promise.all([timesheetTaskOptions(ctx, ctx.employee.id), view.sheet ? timesheetExtras(ctx, view.sheet.id) : Promise.resolve(null)]);

  if (view.policy.mode === "OFF" && view.entries.length === 0) {
    return (
      <div>
        <PageHeader title="My timesheet" actions={teamLink} />
        <TimesheetEmpty title="Timesheets are switched off for your department. There's nothing to fill in." action={teamLink} />
      </div>
    );
  }

  const description =
    view.policy.mode === "QS"
      ? "Log each piece of QS work: the bill, work order, measurement, program, report or meeting, with what you did and where it now stands."
      : view.policy.mode === "SITE"
      ? "Hours by site and activity, next to the hours your punches show."
      : view.policy.mode === "DAILY_SUMMARY"
        ? "A line and the hours for each day, next to the hours your punches show."
        : "Hours by task or project, next to the hours your punches show.";

  return (
    <div>
      <PageHeader
        title="My timesheet"
        description={
          <>
            {description}
            <span className="ml-1 hidden text-fg-muted sm:inline">({MODE_LABEL[view.policy.mode]}, {view.policy.period === "DAILY" ? "submitted daily" : "submitted weekly"})</span>
          </>
        }
        actions={
          <>
            {teamLink}
            <TimesheetExportMenu from={view.range.fromKey} to={view.range.toKey} scopes={["self"]} />
          </>
        }
      />
      {view.policy.mode === "OFF" && (
        <Card className="mb-4 border-dashed px-4 py-3 text-sm text-fg-muted">Timesheets are switched off for your department. You can still see the hours you logged earlier.</Card>
      )}
      <div className="mb-3">
        <Segmented
          label="How to show your time"
          value={layout}
          items={[
            { key: "day", label: "Day", href: `/timesheets?view=day&week=${view.range.fromKey}` },
            { key: "week", label: "Week grid", href: `/timesheets?view=week&week=${view.range.fromKey}` },
          ]}
        />
      </div>
      <TimesheetWeek view={view} tasks={tasks} extras={extras} navBase={`/timesheets?view=${layout}&`} readOnly={view.policy.mode === "OFF"} layout={layout} />
      {extras?.history && extras.history.length > 0 && <TimesheetHistory history={extras.history} className="mt-4" />}
    </div>
  );
}
