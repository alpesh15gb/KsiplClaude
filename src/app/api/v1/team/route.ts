import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { loadTeam } from "@/lib/api/people";
import { TeamQuerySchema } from "@/shared/schemas";

// GET /api/v1/team?scope=direct|all&departmentId=&page=
// Opens on my direct reports. scope=all is everyone below me when the company
// allows it and I have managers under me (MD/HR: everyone, optionally one
// department). 50 people per page, plus dotted-line reports on page 1.
export const GET = authed(["employee.view.team", "tasks.viewAll"], async (req, { ctx }) => {
  const q = readQuery(req, TeamQuerySchema);
  return ok(await loadTeam(ctx, { scope: q.scope, departmentId: q.departmentId ?? null, page: q.page }));
});
