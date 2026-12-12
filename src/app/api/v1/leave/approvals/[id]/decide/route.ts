import { z } from "zod";
import { ApiError, ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { decideById, unwrap } from "@/lib/services/leave/api";
import { LEAVE_ANY } from "../../../_perm";

const Body = z.object({ decision: z.enum(["approve", "reject", "APPROVE", "REJECT"]), comment: z.string().trim().max(500).optional() });

// POST /api/v1/leave/approvals/:id/decide {decision: "approve"|"reject", comment?}
// :id is the leave request or comp-off claim id. Reject needs a comment.
export const POST = authed<{ id: string }>(LEAVE_ANY, async (req, { ctx, params }) => {
  const body = await readBody(req, Body);
  const decision = body.decision.toUpperCase() as "APPROVE" | "REJECT";
  if (decision === "REJECT" && !body.comment) throw new ApiError(422, "validation_failed", "Add a short reason so they know why.", { comment: "Add a reason." });
  const r = unwrap(await decideById(ctx, params.id, decision, body.comment));
  return ok({ ...r.data, message: r.message ?? "Saved." });
});
