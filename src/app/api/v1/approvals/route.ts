import { ApiError, ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { countWaiting, listApprovals } from "@/lib/services/approvals";
import { ApprovalListQuerySchema, type ApprovalCard, type ApprovalListMeta } from "@/shared/schemas";

// GET /api/v1/approvals?tab=waiting|done|all&page=
// waiting: requests waiting for my decision (oldest first); done: ones I
// decided (newest first); all: every open request (HR Admin / MD only).
export const GET = authed("approvals.inbox", async (req, { ctx }) => {
  const q = readQuery(req, ApprovalListQuerySchema);
  const [r, waitingCount] = await Promise.all([listApprovals(ctx, q), countWaiting(ctx)]);
  if (!r.ok) throw new ApiError(r.status === 403 ? 403 : 400, r.status === 403 ? "forbidden" : "bad_request", r.error);
  const meta: ApprovalListMeta = { tab: r.data.tab, page: r.data.page, pageSize: r.data.pageSize, total: r.data.total, hasMore: r.data.hasMore, waitingCount };
  return ok<ApprovalCard[]>(r.data.items, meta);
});
