import { ApiError, ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { decideApproval } from "@/lib/services/approvals";
import { ApprovalDecisionRequestSchema, type ApprovalDecisionResponse } from "@/shared/schemas";

// POST /api/v1/approvals/:id/decision {decision: "approve"|"reject", comment}
// Reject needs a comment. 409 when the request was already decided or isn't
// waiting for me any more; 403 for my own request.
export const POST = authed<{ id: string }>("approvals.inbox", async (req, { ctx, params }) => {
  const body = await readBody(req, ApprovalDecisionRequestSchema);
  const r = await decideApproval(ctx, { requestId: params.id, decision: body.decision === "approve" ? "APPROVE" : "REJECT", comment: body.comment });
  if (!r.ok) {
    const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v[0] ?? r.error])) : undefined;
    const map = { 400: "validation_failed", 403: "forbidden", 404: "not_found", 409: "conflict" } as const;
    throw new ApiError(r.status === 400 ? 422 : r.status, map[r.status], r.error, fields);
  }
  return ok<ApprovalDecisionResponse>({ ...r.data, message: r.message ?? "Saved." });
});
