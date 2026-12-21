"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import * as E from "@/lib/services/expenses";

async function run<T>(fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission();
    const res = await fn(ctx);
    if (res.ok) {
      revalidatePath("/expenses", "layout");
      revalidatePath("/payroll", "layout");
    }
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("expenses action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again; if it keeps failing, tell your HR Admin." };
  }
}

// Each service checks who may do it and validates its input (form values arrive as strings).
export async function decideClaimAction(id: string, approve: boolean, reason?: string) {
  return run((ctx) => E.decideClaim(ctx, id, { approve, reason }));
}
export async function withdrawClaimAction(id: string) {
  return run((ctx) => E.withdrawClaim(ctx, id));
}
export async function claimsToPayrollAction(month: string, claimIds?: string[]) {
  return run((ctx) => E.addClaimsToPayroll(ctx, { month, claimIds }));
}
export async function removeFromPayrollAction(id: string) {
  return run((ctx) => E.removeClaimFromPayroll(ctx, id));
}
export async function claimPaidOutsideAction(id: string, ref: string) {
  return run((ctx) => E.markClaimPaidOutside(ctx, id, { ref }));
}
export async function requestAdvanceAction(input: Record<string, unknown>) {
  return run((ctx) => E.requestAdvance(ctx, input));
}
export async function decideAdvanceAction(id: string, approve: boolean, reason?: string) {
  return run((ctx) => E.decideAdvance(ctx, id, { approve, reason }));
}
export async function payAdvanceAction(id: string, input: { paidOn?: string; ref?: string }) {
  return run((ctx) => E.payAdvance(ctx, id, input));
}
export async function closeSiteCashAction(id: string, input: Record<string, unknown>) {
  return run((ctx) => E.closeSiteCash(ctx, id, input));
}
