"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission } from "@/lib/auth/session";
import { approveMany, decideApproval, saveOutsidePunchRule, type DecideInput } from "@/lib/services/approvals";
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
