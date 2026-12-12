// What the attendance module does when one of its approval requests is decided.
// Owned by the attendance module thread (see MODULES.md). Registered in src/lib/approvals/hooks.ts.
// Phone punches (MOBILE_PUNCH_OUTSIDE): the day is queued for recompute here (and the day before, for a night
// shift's morning punch); the engine reads the approval status when it assembles punches. The inline copy of this in
// decideApproval can be removed. Regularisations: status, punch rows and recompute happen here.
import "server-only";
import type { ApprovalHooks } from "@/lib/approvals/hooks";
import { onRegularisationDecided } from "./regularisation";

export const attendanceApprovalHooks: ApprovalHooks = {
  onDecided: async (tx, req) => {
    if (req.entityType === "RawPunch" && (req.status === "APPROVED" || req.status === "REJECTED")) {
      const raw = await tx.rawPunch.findFirst({ where: { id: req.entityId, tenantId: req.tenantId }, select: { punchLocal: true, employeeId: true } });
      if (raw) {
        const employeeId = raw.employeeId ?? req.requesterEmployeeId;
        const day = new Date(Date.UTC(raw.punchLocal.getUTCFullYear(), raw.punchLocal.getUTCMonth(), raw.punchLocal.getUTCDate()));
        const reason = `approval.${req.status.toLowerCase()}`;
        for (const attendanceDate of [day, new Date(day.getTime() - 86400_000)]) {
          await tx.attendanceRecomputeJob.upsert({
            where: { tenantId_employeeId_attendanceDate: { tenantId: req.tenantId, employeeId, attendanceDate } },
            create: { tenantId: req.tenantId, employeeId, attendanceDate, reason, notBefore: new Date() },
            update: { reason, notBefore: new Date() },
          });
        }
      }
    }
    if (req.requestType === "REGULARISATION" && req.entityType === "AttendanceRegularisation" && (req.status === "APPROVED" || req.status === "REJECTED")) {
      await onRegularisationDecided(tx, req.entityId, req.status, req.decidedByUserId, req.comment);
    }
  },
  message: (type, status) => {
    if (type === "REGULARISATION") {
      if (status === "APPROVED") return "Approved. The day is updated in attendance.";
      if (status === "REJECTED") return "Rejected. They'll see your reason.";
      return "Your approval is recorded. It's waiting for the next approver.";
    }
    return status === "APPROVED" ? "Approved. The punch will count in attendance." : undefined;
  },
};
