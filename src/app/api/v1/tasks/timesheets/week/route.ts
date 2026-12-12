import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { weekView } from "@/lib/services/tasks/timesheets";
import { call, iso, person } from "@/app/api/v1/tasks/_lib/api";
import { TimesheetWeekQuerySchema, type TimesheetWeekResponse } from "@/shared/tasks";

// GET /api/v1/tasks/timesheets/week?date=YYYY-MM-DD&employee=
// My week (or a team member's, read-only for the manager / HR): days with
// logged vs device hours and gap flags, entries, suggestions, projects, activities.
export const GET = authed(["timesheet.self", "timesheet.team"], async (req, { ctx }) => {
  const q = readQuery(req, TimesheetWeekQuerySchema);
  const v = await call(() => weekView(ctx, { employeeId: q.employee, dateKey: q.date }));
  const data: TimesheetWeekResponse = {
    person: person(v.person)!,
    range: { from: v.range.fromKey, to: v.range.toKey, days: v.range.days },
    policy: v.policy,
    sheet: v.sheet
      ? { id: v.sheet.id, status: v.sheet.status, totalMinutes: v.sheet.totalMinutes, submittedAt: iso(v.sheet.submittedAt), approvedAt: iso(v.sheet.approvedAt), approverComment: v.sheet.approverComment, employeeNote: v.sheet.employeeNote, round: v.sheet.round }
      : null,
    status: v.status,
    editable: v.editable,
    role: { self: v.role.self, manager: v.role.manager, hr: v.role.hr, canEdit: v.role.canEdit, canApprove: v.role.canApprove, canUnlock: v.role.canUnlock },
    days: v.days.map((d) => ({ date: d.key, loggedMinutes: d.loggedMinutes, deviceMinutes: d.deviceMinutes, firstIn: d.firstIn, lastOut: d.lastOut, incomplete: d.incomplete, weekOff: d.weekOff, future: d.future, flag: d.flag })),
    entries: v.entries,
    suggestions: v.suggestions.map((s) => ({ id: s.id, title: s.title, status: s.status, projectId: s.projectId, doneAt: iso(s.doneAt), startedAt: iso(s.startedAt) })),
    projects: v.projects,
    activities: v.activities,
    approver: person(v.approver),
    totals: v.totals,
    today: v.today,
  };
  return ok(data);
});
