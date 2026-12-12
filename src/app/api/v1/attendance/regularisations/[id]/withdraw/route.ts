import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { withdrawRegularisation } from "@/lib/services/attendance/regularisation";
import { unwrap } from "../../../_lib/map";

// POST /api/v1/attendance/regularisations/:id/withdraw: withdraw my pending request (HR can reverse an approved one).
// 409 when it is already approved (ask HR) or the month is locked.
export const POST = authed<{ id: string }>(["attendance.self", "attendance.manage"], async (_req, { ctx, params }) => {
  const r = await withdrawRegularisation(ctx, { id: params.id });
  const data = unwrap(r);
  return ok({ id: data.id, message: (r.ok && r.message) || "Withdrawn." });
});
