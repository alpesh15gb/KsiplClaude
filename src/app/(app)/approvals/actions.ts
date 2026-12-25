"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission } from "@/lib/auth/session";
import { approveMany, decideApproval, saveApprovalTiming, saveOutsidePunchRule, type DecideInput } from "@/lib/services/approvals";
import { decideAsAdmin, passApproval, searchApprovers } from "@/lib/services/approval-flow";
import type { Result } from "@/lib/services/org-common";

async function run<T>(fn: (ctx: Awaited<ReturnType<typeof assertPermission>>) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission("approvals.inbox");
    const res = await fn(ctx);
    if (res.ok) revalidatePath("/approvals");
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("approvals action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again; if it keeps failing, tell your HR Admin." };
  }
}

export async function decideApprovalAction(input: DecideInput) {
  return run((ctx) => decideApproval(ctx, input));
}

export async function saveOutsidePunchRuleAction(input: { outsidePunchApproval: string }) {
  return run((ctx) => saveOutsidePunchRule(ctx, input));
}

export async function approveManyAction(input: { requestIds: string[] }) {
  return run((ctx) => approveMany(ctx, input));
}

export async function stepInAction(input: { requestId: string; decision: "APPROVE" | "REJECT"; reason: string }) {
  return run((ctx) => decideAsAdmin(ctx, input));
}

export async function passApprovalAction(input: { requestId: string; toEmployeeId: string; reason: string; stepId?: string }) {
  return run((ctx) => passApproval(ctx, input));
}

/** Read-only search for the "Pass on" picker (no page refresh). */
export async function searchApproversAction(q: string) {
  try {
    const ctx = await assertPermission("approvals.inbox");
    return await searchApprovers(ctx, q);
  } catch (e) {
    if (e instanceof AuthError) return { ok: false as const, status: 403 as const, error: e.message };
    throw e;
  }
}

export async function saveApprovalTimingAction(input: { approvalReminderHours: number | string; approvalEscalateHours: number | string }) {
  return run((ctx) => saveApprovalTiming(ctx, input));
}
