import { notFound, ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { loadEmployeeDetail } from "@/lib/api/people";

// GET /api/v1/employees/:id: one profile, with groups per profile access and
// sensitive fields per field access (masked like "XXXXXX234E").
export const GET = authed<{ id: string }>(["directory.view", "employee.view.all", "employee.view.team"], async (_req, { ctx, params }) => {
  if (!/^[a-z0-9]{10,40}$/i.test(params.id)) throw notFound("That employee");
  const detail = await loadEmployeeDetail(ctx, params.id);
  if (!detail) throw notFound("That employee");
  return ok(detail);
});
