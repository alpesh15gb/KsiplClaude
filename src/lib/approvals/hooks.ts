// What happens in a module when one of its approval requests is decided.
// decideApproval (src/lib/services/approvals.ts) calls the hook for
// request.module inside the same transaction, so a leave balance or a
// timesheet status changes together with the decision or not at all.
//
// Integrator-owned map. A module provides src/lib/services/<module>/approval-hooks.ts
// exporting `approvalHooks: ApprovalHooks`, and the integrator adds one line below.
import "server-only";
import type { Prisma, ApprovalStatus } from "@prisma/client";
import { attendanceApprovalHooks } from "@/lib/services/attendance/approval-hooks";
import { leaveApprovalHooks } from "@/lib/services/leave/approval-hooks";
import { payrollApprovalHooks } from "@/lib/services/payroll/approval-hooks";
import { assetsApprovalHooks } from "@/lib/services/assets/approval-hooks";
import { tasksApprovalHooks } from "@/lib/services/tasks/approval-hooks";

export type DecidedRequest = {
  id: string;
  tenantId: string;
  module: string;
  requestType: string;
  entityType: string;
  entityId: string;
  requesterEmployeeId: string;
  /** APPROVED or REJECTED (final); WITHDRAWN/CANCELLED come from the module itself. */
  status: ApprovalStatus;
  decidedByUserId: string;
  comment?: string;
};

export type ApprovalHooks = {
  /** Runs once, when the request reaches a final status. Throw to roll back. */
  onDecided?: (tx: Prisma.TransactionClient, req: DecidedRequest) => Promise<void>;
  /** Confirmation shown to the approver, by request type and final status. */
  message?: (requestType: string, status: "APPROVED" | "REJECTED" | "PENDING") => string | undefined;
};

export const APPROVAL_HOOKS: Record<string, ApprovalHooks> = {
  attendance: attendanceApprovalHooks,
  leave: leaveApprovalHooks,
  payroll: payrollApprovalHooks,
  assets: assetsApprovalHooks,
  tasks: tasksApprovalHooks,
};
