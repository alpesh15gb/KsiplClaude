// Core approvals call this in the same transaction when a leave or comp-off request is decided.
import "server-only";
import type { ApprovalHooks } from "@/lib/approvals/hooks";
import { applyCompOffDecision, applyLeaveDecision } from "./effects";

export const LEAVE_REQUEST_TYPES = {
  LEAVE: "LEAVE",
  LEAVE_CANCEL: "LEAVE_CANCEL",
  COMP_OFF: "COMP_OFF",
} as const;

export const leaveApprovalHooks: ApprovalHooks = {
  async onDecided(tx, req) {
    if (req.status !== "APPROVED" && req.status !== "REJECTED") return;
    if (req.entityType === "LeaveRequest") await applyLeaveDecision(tx, req.tenantId, req.entityId, req.status, req.decidedByUserId, req.comment);
    else if (req.entityType === "CompOffCredit") await applyCompOffDecision(tx, req.tenantId, req.entityId, req.status, req.decidedByUserId, req.comment);
  },
  message(requestType, status) {
    if (requestType === "LEAVE") {
      if (status === "APPROVED") return "Leave approved. Their balance and attendance are updated.";
      if (status === "REJECTED") return "Leave rejected. They'll see your reason.";
      return "Your approval is recorded. It now goes to the next approver.";
    }
    if (requestType === "LEAVE_CANCEL") {
      if (status === "APPROVED") return "Cancellation approved. The days are back in their balance.";
      if (status === "REJECTED") return "Cancellation rejected. The leave stays as approved.";
    }
    if (requestType === "COMP_OFF") {
      if (status === "APPROVED") return "Comp-off credited to their balance.";
      if (status === "REJECTED") return "Comp-off claim rejected. They'll see your reason.";
    }
    return undefined;
  },
};
