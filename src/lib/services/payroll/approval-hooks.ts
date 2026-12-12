// What the payroll module does when one of its approval requests is decided.
// Owned by the payroll module thread (see MODULES.md). Registered in src/lib/approvals/hooks.ts.
//   PAYROLL_RUN      (PayrollRun)            approve -> run APPROVED; send back -> run back to review
//   SALARY_REVISION  (PayrollEmployeeSalary) approve -> salary ACTIVE (arrears follow in the next run)
import "server-only";
import type { ApprovalHooks } from "@/lib/approvals/hooks";
import { onRunDecided } from "./run";

export const payrollApprovalHooks: ApprovalHooks = {
  async onDecided(tx, req) {
    if (req.requestType === "PAYROLL_RUN" && req.entityType === "PayrollRun") {
      await onRunDecided(tx, req);
      return;
    }
    if (req.requestType === "SALARY_REVISION" && req.entityType === "PayrollEmployeeSalary") {
      const row = await tx.payrollEmployeeSalary.findFirst({ where: { id: req.entityId, tenantId: req.tenantId } });
      if (!row || row.status !== "PENDING_APPROVAL") return;
      if (req.status === "APPROVED") {
        await tx.payrollEmployeeSalary.update({ where: { id: row.id }, data: { status: "ACTIVE", approvedAt: new Date() } });
      } else {
        await tx.payrollEmployeeSalary.update({
          where: { id: row.id },
          data: { status: "REJECTED", reason: req.comment ? `${row.reason ? row.reason + " · " : ""}MD: ${req.comment}` : row.reason },
        });
      }
    }
  },
  message(requestType, status) {
    if (requestType === "PAYROLL_RUN") {
      if (status === "APPROVED") return "Payroll approved. Payroll can publish payslips and make the bank file now.";
      if (status === "REJECTED") return "Sent back to payroll with your note.";
    }
    if (requestType === "SALARY_REVISION") {
      if (status === "APPROVED") return "Revision approved. It applies from its start date; any arrears go into the next payroll.";
      if (status === "REJECTED") return "Revision turned down. The current salary stays.";
    }
    return undefined;
  },
};
