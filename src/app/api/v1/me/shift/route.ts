import { ApiError, ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { getMyRoster } from "@/lib/services/shifts-plans";
import { MyRosterQuerySchema } from "@/shared/shifts";

// GET /api/v1/me/shift?from=YYYY-MM-DD&to=YYYY-MM-DD: my roster, one entry per day
// (shift, weekly off, start/end; a night shift ends the next day). Default: this week, Monday to Sunday.
export const GET = authed("attendance.self", async (req, { ctx }) => {
  if (!ctx.user.employeeId) throw new ApiError(404, "no_employee", "Your account isn't linked to an employee profile.");
  const q = readQuery(req, MyRosterQuerySchema);
  const r = await getMyRoster(ctx.tenant.id, ctx.user.employeeId, { from: q.from, to: q.to });
  if (!r.ok) throw new ApiError(422, "validation_failed", r.error);
  return ok(r.data);
});
