import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { approvalsInbox } from "@/lib/services/leave/api";
import { LEAVE_ANY } from "../_perm";

// GET /api/v1/leave/approvals → leave and comp-off requests waiting for my decision
export const GET = authed(LEAVE_ANY, async (_req, { ctx }) => {
  const items = await approvalsInbox(ctx);
  return ok(items, { count: items.length });
});
