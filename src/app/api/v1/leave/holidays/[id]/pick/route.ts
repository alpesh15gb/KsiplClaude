import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/services/leave/api";
import { pickOptionalHoliday, unpickOptionalHoliday } from "@/lib/services/leave/holidays";
import { LEAVE_ANY } from "../../../_perm";

// POST /api/v1/leave/holidays/:id/pick   → pick an optional holiday
// DELETE /api/v1/leave/holidays/:id/pick → remove the pick (before the day)
export const POST = authed<{ id: string }>(LEAVE_ANY, async (_req, { ctx, params }) => {
  const r = unwrap(await pickOptionalHoliday(ctx, { holidayId: params.id }));
  return ok({ ...r.data, message: r.message }, undefined, { status: 201 });
});
export const DELETE = authed<{ id: string }>(LEAVE_ANY, async (_req, { ctx, params }) => {
  const r = unwrap(await unpickOptionalHoliday(ctx, { holidayId: params.id }));
  return ok({ ...(r.data as object), message: r.message });
});
