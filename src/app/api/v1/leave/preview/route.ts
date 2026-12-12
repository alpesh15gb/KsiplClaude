import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { AnyBody, unwrap } from "@/lib/services/leave/api";
import { previewLeave } from "@/lib/services/leave/requests";
import { LEAVE_ANY } from "../_perm";

// POST /api/v1/leave/preview {leaveTypeId, from, to, fromPortion?, toPortion?, reason?}
// → days counted, balance before/after, warnings, approver route. Saves nothing.
export const POST = authed(LEAVE_ANY, async (req, { ctx }) => {
  const body = await readBody(req, AnyBody);
  return ok(unwrap(await previewLeave(ctx, body as never)).data);
});
