import { ApiError, notFound, ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { loadEmployeeDetail } from "@/lib/api/people";
import { updateOwnProfile } from "@/lib/api/profile";
import { ProfilePatchSchema } from "@/shared/schemas";
import type { AppContext } from "@/lib/auth/session";

function ownEmployeeId(ctx: AppContext): string {
  if (!ctx.user.employeeId) throw new ApiError(404, "no_employee", "Your account isn't linked to an employee profile.");
  return ctx.user.employeeId;
}

// GET /api/v1/me/profile: my full profile (sensitive fields per field-access rules).
export const GET = authed(null, async (_req, { ctx }) => {
  const detail = await loadEmployeeDetail(ctx, ownEmployeeId(ctx));
  if (!detail) throw notFound("Your profile");
  return ok(detail);
});

// PATCH /api/v1/me/profile: only the fields I edit directly (preferred name,
// personal email, current address, blood group, emergency contacts).
export const PATCH = authed(null, async (req, { ctx }) => {
  const id = ownEmployeeId(ctx);
  const patch = await readBody(req, ProfilePatchSchema);
  await updateOwnProfile(ctx, id, patch);
  const detail = await loadEmployeeDetail(ctx, id);
  if (!detail) throw notFound("Your profile");
  return ok(detail);
});
