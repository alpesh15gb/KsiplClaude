import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { z } from "zod";
import { unwrap } from "@/lib/services/leave/api";
import { withdrawLeave } from "@/lib/services/leave/requests";
import { LEAVE_ANY } from "../../../_perm";

// POST /api/v1/leave/requests/:id/withdraw {reason?} → withdraws a request still waiting for approval
export const POST = authed<{ id: string }>(LEAVE_ANY, async (req, { ctx, params }) => {
  const body = await readBody(req, z.object({ reason: z.string().max(500).optional() }).catch({}));
  const r = unwrap(await withdrawLeave(ctx, params.id, body.reason));
  return ok({ ...r.data, message: r.message });
});
