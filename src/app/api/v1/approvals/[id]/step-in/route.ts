import { z } from "zod";
import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/api/result";
import { decideAsAdmin } from "@/lib/services/approval-flow";

const Body = z.object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().min(3).max(500) });

// POST /api/v1/approvals/:id/step-in { decision, reason }
// HR Admin or MD decides a request that is waiting for someone else. The reason is
// required and shown on the request. HR can't step in on payroll or salary approvals.
export const POST = authed<{ id: string }>("approvals.inbox", async (req, { ctx, params }) => {
  const body = await readBody(req, Body);
  const r = await decideAsAdmin(ctx, { requestId: params.id, decision: body.decision === "approve" ? "APPROVE" : "REJECT", reason: body.reason });
  return ok({ ...unwrap(r), message: r.ok ? (r.message ?? "Saved.") : "" });
});
