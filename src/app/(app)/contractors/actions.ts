"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";
import * as C from "@/lib/services/contractors";
import { markSiteDay, type MarkSiteDayInput } from "@/lib/services/contractors/daily";

async function run<T>(fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission();
    const res = await fn(ctx);
    if (res.ok) revalidatePath("/contractors", "layout");
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("contractors action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again; if it keeps failing, tell your HR Admin." };
  }
}

// Each service checks the permission itself and validates its input (form values arrive as strings).
export async function saveContractorAction(id: string | null, input: Record<string, unknown>) {
  return run((ctx) => C.saveContractor(ctx, id, input as C.ContractorInput));
}
export async function saveWorkerAction(contractorId: string, id: string | null, input: Record<string, unknown>) {
  return run((ctx) => C.saveWorker(ctx, contractorId, id, input as C.WorkerInput));
}
export async function saveMusterAction(contractorId: string, month: string, input: C.MusterInput) {
  return run((ctx) => C.saveMuster(ctx, contractorId, month, input));
}
export async function saveSheetFactsAction(contractorId: string, month: string, input: C.SheetFactsInput) {
  return run((ctx) => C.saveSheetFacts(ctx, contractorId, month, input));
}
export async function verifySheetAction(contractorId: string, month: string) {
  return run((ctx) => C.verifySheet(ctx, contractorId, month));
}
export async function reopenSheetAction(contractorId: string, month: string) {
  return run((ctx) => C.reopenSheet(ctx, contractorId, month));
}
export async function markSiteDayAction(input: MarkSiteDayInput) {
  return run((ctx) => markSiteDay(ctx, input));
}
