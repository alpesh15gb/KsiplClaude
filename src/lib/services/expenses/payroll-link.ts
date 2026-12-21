// How expense claims and site cash settlements ride on a payroll run. Lines that this module
// adds to a run carry sourceRef "exp:claim:<id>" or "exp:adv:<id>": the run computes them like
// any other input, HR can't delete them from the run screen, and locking the run marks them paid.
import { Prisma } from "@prisma/client";

export const CLAIM_REF = (id: string) => `exp:claim:${id}`;
export const ADVANCE_REF = (id: string) => `exp:adv:${id}`;

/**
 * Called inside lockRun's transaction. People whose pay was processed get their claims marked
 * paid; for anyone held back from processing, the claims and site cash settlement go back to
 * waiting so they can go into a later month.
 */
export async function settleExpensesForRun(tx: Prisma.TransactionClient, runId: string, processed: Set<string>) {
  const lines = await tx.payrollInput.findMany({ where: { runId, sourceRef: { startsWith: "exp:" } }, select: { id: true, employeeId: true, sourceRef: true } });
  for (const l of lines) {
    const [, kind, id] = (l.sourceRef ?? "").split(":");
    const paid = processed.has(l.employeeId);
    if (kind === "claim") {
      if (paid) await tx.expenseClaim.updateMany({ where: { id, payrollInputId: l.id }, data: { status: "PAID" } });
      else await tx.expenseClaim.updateMany({ where: { id, payrollInputId: l.id }, data: { status: "APPROVED", paidVia: null, paidMonth: null, payrollInputId: null } });
    } else if (kind === "adv" && !paid) {
      await tx.employeeAdvance.updateMany({ where: { id, payrollInputId: l.id }, data: { status: "PAID", closedAt: null, settlement: Prisma.DbNull, payrollInputId: null } });
    }
  }
}
