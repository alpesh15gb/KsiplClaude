import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { AnyBody, unwrap } from "@/lib/services/leave/api";
import { cancelLeave } from "@/lib/services/leave/requests";
import { LEAVE_ANY } from "../../../_perm";

// POST /api/v1/leave/requests/:id/cancel {dates?: ["YYYY-MM-DD"], reason?}
// Future days are cancelled at once; past days create a cancellation for the approver (needsApproval: true).
export const POST = authed<{ id: string }>(LEAVE_ANY, async (req, { ctx, params }) => {
  const body = await readBody(req, AnyBody);
  const r = unwrap(await cancelLeave(ctx, params.id, body as never));
  return ok({ ...r.data, message: r.message });
});
