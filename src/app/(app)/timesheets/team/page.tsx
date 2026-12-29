import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { run } from "@/lib/services/tasks/result";
import { istDateKey } from "@/lib/services/tasks/core";
import { seesAllTasks } from "@/lib/services/tasks/people";
import { teamTimesheets, weekView } from "@/lib/services/tasks/timesheets";
import { storedFlags, teamEntryLookups, teamEntryRoster, timesheetExtras } from "@/lib/services/tasks/admin";
import { TeamTimesheets } from "@/components/tasks/timesheet-team";
import { TimesheetReview } from "@/components/tasks/timesheet-review";
import { TimesheetEmpty, TimesheetWeek } from "@/components/tasks/timesheet-week";
import { TimesheetExportMenu } from "@/components/tasks/timesheet-export";
import { TimesheetScopeSwitch } from "@/components/tasks/timesheet-scope-switch";
import { can } from "@/lib/rbac";

export const metadata = { title: "Team timesheets" };

type Search = { week?: string; scope?: string; employee?: string };

const KEY = /^\d{4}-\d{2}-\d{2}$/;
const validKey = (v: string | undefined) => (v && KEY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : undefined);

function Back({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mb-1 inline-flex min-h-8 items-center gap-1 text-sm text-fg-muted hover:text-primary">
      <ChevronLeft className="size-4" aria-hidden /> {label}
    </Link>
  );
}

export default async function TeamTimesheetsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await requirePermission("timesheet.team");
  const sp = await searchParams;
  const week = validKey(sp.week);
  const everyone = seesAllTasks(ctx) || ctx.roles.includes("HR_ADMIN");
  const selfSwitch = ctx.employee && can(ctx.roles, "timesheet.self") ? <TimesheetScopeSwitch value="team" week={week} /> : null;

  // ── One person's week, read-only, with Approve / Return / Unlock ──
  const employeeId = sp.employee?.slice(0, 40);
  if (employeeId) {
    const listHref = `/timesheets/team${week ? `?week=${week}` : ""}`;
    const r = await run(() => weekView(ctx, { employeeId, dateKey: week }));
    if (!r.ok) {
      return (
        <div>
          <PageHeader back={<Back href={listHref} label="Team timesheets" />} title="Timesheet" />
          <TimesheetEmpty title={r.error} />
        </div>
      );
    }
    const view = r.data;
    const extras = view.sheet ? await timesheetExtras(ctx, view.sheet.id) : null;
    const backHref = `/timesheets/team?week=${view.range.fromKey}`;
    return (
      <div>
        <PageHeader back={<Back href={backHref} label="Team timesheets" />} title={`${view.person.name}'s timesheet`} description={view.role.canApprove ? "See what they worked on, check the hours against the device, then approve or reject with a reason." : "Read-only view of this person's hours."} />
        <TimesheetReview view={view} backHref={backHref} history={extras?.history ?? []} />
        <TimesheetWeek view={view} tasks={[]} extras={extras} navBase={`/timesheets/team?employee=${employeeId}&`} readOnly />
      </div>
    );
  }

  // ── Team list ──
  const hasDirect = (ctx.actor.directIds?.size ?? 0) > 0;
  const showScope = everyone || ctx.actor.teamIds.size > (ctx.actor.directIds?.size ?? 0);
  const scope: "direct" | "all" = sp.scope === "all" || sp.scope === "direct" ? sp.scope : everyone && !hasDirect ? "all" : "direct";
  const r = await run(() => teamTimesheets(ctx, { dateKey: week, scope }));
  if (!r.ok) {
    return (
      <div>
        <PageHeader title="Team timesheets" />
        <TimesheetEmpty title={r.error} />
      </div>
    );
  }
  const data = r.data;
  const today = istDateKey(new Date());
  const sheetIds = data.rows.filter((x) => x.sheetId && (x.status === "SUBMITTED" || x.status === "APPROVED")).map((x) => x.sheetId!);
  const [flags, roster, lookups] = await Promise.all([storedFlags(ctx, sheetIds), teamEntryRoster(ctx, data.range, today), teamEntryLookups(ctx)]);

  return (
    <div>
      <PageHeader
        title="Team timesheets"
        description={data.counts.waiting ? `${data.counts.waiting} waiting for approval this week.` : "Who has submitted, who hasn't, and how logged hours compare with the device."}
        actions={
          <>
            {selfSwitch}
            <TimesheetExportMenu from={data.range.fromKey} to={data.range.toKey} scopes={everyone ? ["team", "all"] : ["team"]} />
          </>
        }
      />
      <TeamTimesheets data={data} flags={flags} scope={scope} showScope={showScope} allLabel={everyone ? "Everyone" : "Whole team"} today={today} roster={roster} lookups={lookups} />
    </div>
  );
}
