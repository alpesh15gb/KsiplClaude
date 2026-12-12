import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { teamTimesheets } from "@/lib/services/tasks/timesheets";
import { call, iso, person } from "@/app/api/v1/tasks/_lib/api";
import { TimesheetTeamQuerySchema, type TimesheetTeamResponse } from "@/shared/tasks";

// GET /api/v1/tasks/timesheets/team?date=&scope=direct|all: who submitted, who
// is missing, returned and approved for the week, with logged vs device hours.
export const GET = authed("timesheet.team", async (req, { ctx }) => {
  const q = readQuery(req, TimesheetTeamQuerySchema);
  const t = await call(() => teamTimesheets(ctx, { dateKey: q.date, scope: q.scope }));
  const data: TimesheetTeamResponse = {
    range: { from: t.range.fromKey, to: t.range.toKey, days: t.range.days },
    rows: t.rows.map((r) => ({ person: person(r.person)!, sheetId: r.sheetId, status: r.status, logged: r.logged, device: r.device, flag: r.flag, submittedAt: iso(r.submittedAt), canApprove: r.canApprove })),
    counts: t.counts,
    canSeeAll: t.canSeeAll,
  };
  return ok(data);
});
