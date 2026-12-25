import { z } from "zod";
import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/api/result";
import { passApproval } from "@/lib/services/approval-flow";

const Body = z.object({ toEmployeeId: z.string().trim().min(1).max(40), reason: z.string().trim().min(3).max(500), stepId: z.string().trim().max(40).optional() });

// POST /api/v1/approvals/:id/pass { toEmployeeId, reason, stepId? }
// Passes the waiting step to someone else: your own step, or (HR Admin / MD) anyone's.
export const POST = authed<{ id: string }>("approvals.inbox", async (req, { ctx, params }) => {
  const body = await readBody(req, Body);
  const r = await passApproval(ctx, { requestId: params.id, ...body });
  return ok({ ...unwrap(r), message: r.ok ? (r.message ?? "Passed on.") : "" });
});
