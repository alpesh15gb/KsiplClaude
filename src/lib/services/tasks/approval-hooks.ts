// What the tasks module does when one of its approval requests is decided in
// the core Approvals inbox. Registered in src/lib/approvals/hooks.ts.
//  - TIMESHEET: approve locks the week; reject returns it with the comment.
//  - TASK_PROPOSAL: approve makes the proposed task a normal assigned task;
//    reject cancels it with the comment as the reason.
import "server-only";
import type { ApprovalHooks } from "@/lib/approvals/hooks";
import { applyDecision } from "./timesheets";

export const tasksApprovalHooks: ApprovalHooks = {
  async onDecided(tx, req) {
    const now = new Date();
    if (req.requestType === "TIMESHEET" && req.entityType === "Timesheet") {
      const s = await tx.timesheet.findFirst({ where: { id: req.entityId, tenantId: req.tenantId } });
      if (!s || s.status !== "SUBMITTED") return;
      const step = await tx.approvalStep.findFirst({ where: { requestId: req.id, actedByUserId: req.decidedByUserId }, select: { approverEmployeeId: true } });
      await applyDecision(tx, s, req.status === "APPROVED" ? "approve" : "return", req.comment ?? null, step?.approverEmployeeId ?? null, req.decidedByUserId, now);
      return;
    }
    if (req.requestType === "TASK_PROPOSAL" && req.entityType === "Task") {
      const t = await tx.task.findFirst({ where: { id: req.entityId, tenantId: req.tenantId } });
      if (!t || t.proposalStatus !== "PENDING") return;
      if (req.status === "APPROVED") {
        await tx.task.update({ where: { id: t.id }, data: { proposalStatus: "APPROVED" } });
        await tx.taskStatusHistory.create({ data: { tenantId: t.tenantId, taskId: t.id, event: "PROPOSAL_APPROVED", fromStatus: t.status, toStatus: t.status, reason: req.comment ?? null } });
      } else {
        await tx.task.update({ where: { id: t.id }, data: { proposalStatus: "REJECTED", status: "CANCELLED", cancelledAt: now, cancelReason: "OTHER", cancelNote: req.comment ?? "Proposal not approved" } });
        await tx.taskStatusHistory.create({ data: { tenantId: t.tenantId, taskId: t.id, event: "PROPOSAL_REJECTED", fromStatus: t.status, toStatus: "CANCELLED", reason: req.comment ?? null } });
      }
    }
  },
  message(requestType, status) {
    if (requestType === "TIMESHEET") return status === "APPROVED" ? "Timesheet approved and locked." : status === "REJECTED" ? "Timesheet sent back with your comment." : undefined;
    if (requestType === "TASK_PROPOSAL") return status === "APPROVED" ? "Task approved. It's now on their list." : status === "REJECTED" ? "Proposal declined." : undefined;
    return undefined;
  },
};
