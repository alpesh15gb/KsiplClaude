import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { decideProposal, pendingProposals } from "@/lib/services/tasks/tasks";
import { call, listItems, loadListItem } from "@/app/api/v1/tasks/_lib/api";
import { TaskProposalDecisionRequestSchema, type TaskListItem, type TaskMutationResponse } from "@/shared/tasks";

// GET /api/v1/tasks/proposals: tasks my team proposed, waiting for my decision (oldest first).
export const GET = authed("tasks.assign", async (_req, { ctx }) => {
  const r = await call(() => pendingProposals(ctx));
  return ok<TaskListItem[]>(await listItems(ctx.tenant.id, r.rows, new Date(), { people: r.people }));
});

// POST /api/v1/tasks/proposals {taskId, decision: approve|reject, reason?, dueAt?, priority?}
// Approve turns it into an assigned task (optionally with a new due / priority);
// reject needs a reason. 409 when it was already decided.
export const POST = authed("tasks.assign", async (req, { ctx }) => {
  const body = await readBody(req, TaskProposalDecisionRequestSchema);
  await call(() => decideProposal(ctx, body.taskId, body.decision, { reason: body.reason ?? null, dueAt: body.dueAt ?? null, priority: body.priority }));
  const data: TaskMutationResponse = { task: await loadListItem(ctx, body.taskId), message: body.decision === "approve" ? "Approved. It's now on their list." : "Proposal declined." };
  return ok(data);
});
