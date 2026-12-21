"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import * as S from "@/lib/services/payroll/structures";
import * as P from "@/lib/services/payroll/salary";
import * as R from "@/lib/services/payroll/run";
import * as O from "@/lib/services/payroll/outputs";
import * as F from "@/lib/services/payroll/settlement";
import * as MW from "@/lib/services/payroll/minimum-wage";

type Ctx = Awaited<ReturnType<typeof assertPermission>>;
type Perm = Parameters<typeof assertPermission>[0];

async function run<T>(perm: Perm, fn: (ctx: Ctx) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission(perm);
    const res = await fn(ctx);
    if (res.ok) revalidatePath("/payroll", "layout");
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("payroll action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again; if it keeps failing, tell your payroll admin." };
  }
}

/** Same as run() but for reads and previews: nothing to refresh. */
async function look<T>(perm: Perm, fn: (ctx: Ctx) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await fn(await assertPermission(perm));
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("payroll preview failed", e);
    return { ok: false, status: 400, error: "Couldn't work that out just now. Please try again." };
  }
}

// Structures and components
export const saveComponentAction = async (input: unknown) => run("payroll.run", (c) => S.saveComponent(c, input));
export const saveTemplateAction = async (input: unknown) => run("payroll.run", (c) => S.saveTemplate(c, input));
export const previewSplitAction = async (input: unknown) => look(["payroll.view", "payroll.approve", "reports.payroll"], (c) => S.previewSplit(c, input));

// Salaries and loans
export const saveSalaryAction = async (input: unknown) => run(["payroll.run", "payroll.view"], (c) => P.saveSalary(c, input));
export const previewSalaryAction = async (input: unknown) => look(["payroll.run", "payroll.view", "payroll.approve"], (c) => P.saveSalary(c, { ...(input as object), previewOnly: true }));
export const withdrawRevisionAction = async (id: string) => run("payroll.run", (c) => P.withdrawRevision(c, id));
export const createLoanAction = async (input: unknown) => run("payroll.run", (c) => P.createLoan(c, input));
export const closeLoanAction = async (id: string) => run("payroll.run", (c) => P.closeLoan(c, id));

// Runs
export const createRunAction = async (input: unknown) => run("payroll.run", (c) => R.createRun(c, input));
export const refreshAttendanceAction = async (runId: string) => run("payroll.run", (c) => R.refreshAttendance(c, runId));
export const saveAttendanceAction = async (input: unknown) => run("payroll.run", (c) => R.saveAttendance(c, input));
export const importAttendanceAction = async (input: { runId: string; csv: string }) => run("payroll.run", (c) => R.importAttendance(c, input));
export const lockAttendanceAction = async (runId: string) => run("payroll.run", (c) => R.lockAttendance(c, runId));
export const unlockAttendanceAction = async (runId: string) => run("payroll.run", (c) => R.unlockAttendance(c, runId));
export const addInputAction = async (input: unknown) => run("payroll.run", (c) => R.addInput(c, input));
export const deleteInputAction = async (id: string) => run("payroll.run", (c) => R.deleteInput(c, id));
export const importInputsAction = async (input: { runId: string; csv: string }) => run("payroll.run", (c) => R.importInputs(c, input));
export const computeRunAction = async (runId: string) => run("payroll.run", (c) => R.computeRun(c, runId));
export const setPayActionAction = async (input: unknown) => run("payroll.run", (c) => R.setPayAction(c, input));
export const dismissFlagAction = async (input: { resultId: string; flag: string; dismiss: boolean }) => run("payroll.run", (c) => R.dismissFlag(c, input));
export const submitRunAction = async (runId: string) => run("payroll.run", (c) => R.submitRun(c, runId));
export const withdrawRunAction = async (runId: string) => run("payroll.run", (c) => R.withdrawRun(c, runId));
export const publishRunAction = async (runId: string) => run("payroll.run", (c) => R.publishRun(c, runId));
export const markPaidAction = async (input: { runId: string; paymentRef?: string | null }) => run("payroll.run", (c) => R.markPaid(c, input));
export const lockRunAction = async (runId: string) => run("payroll.run", (c) => R.lockRun(c, runId));
export const reopenRunAction = async (input: { runId: string; reason?: string | null }) => run("payroll.run", (c) => R.reopenRun(c, input));
export const setPayDateAction = async (input: { runId: string; payDate: string }) => run("payroll.run", (c) => R.setPayDate(c, input));
export const importParallelAction = async (input: { runId: string; csv: string }) => run("payroll.run", (c) => R.importParallel(c, input));
export const importOpeningYtdAction = async (input: { fiscalYear: string; csv: string }) => run("payroll.run", (c) => R.importOpeningYtd(c, input));
export const markFiledAction = async (input: unknown) => run("payroll.run", (c) => O.markFiled(c, input));

// Employee self-service
export const saveDeclarationAction = async (input: unknown) => run("payroll.self", (c) => O.saveDeclaration(c, input));

// Full and final settlement
export const saveSettlementAction = async (input: unknown) => run("payroll.run", (c) => F.saveSettlement(c, input));
export const approveSettlementAction = async (id: string) => run("payroll.approve", (c) => F.approveSettlement(c, id));
export const paySettlementAction = async (input: unknown) => run("payroll.run", (c) => F.markSettlementPaid(c, input));
export const cancelSettlementAction = async (id: string) => run("payroll.run", (c) => F.cancelSettlement(c, { settlementId: id }));

// Minimum wage
export const saveMinWageRateAction = async (input: Record<string, unknown>) => run("payroll.run", (c) => MW.saveRate(c, input));
export const deleteMinWageRateAction = async (id: string) => run("payroll.run", (c) => MW.deleteRate(c, id));
export const saveDesignationSkillsAction = async (input: Record<string, unknown>) => run("payroll.run", (c) => MW.saveDesignationSkills(c, input));
export const saveBranchZonesAction = async (input: Record<string, unknown>) => run("payroll.run", (c) => MW.saveBranchZones(c, input));
export const saveEmployeeSkillAction = async (input: { employeeId: string; skill: string }) => run("payroll.run", (c) => MW.saveEmployeeSkill(c, input.employeeId, input.skill));
