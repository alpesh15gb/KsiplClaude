"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import { clearCaConfirmation, confirmByCa, savePayrollSettings } from "@/lib/services/payroll-settings";
import type { Result } from "@/lib/services/org-common";

async function run<T>(fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission(["payroll.run", "settings.manage"]);
    const res = await fn(ctx);
    if (res.ok) revalidatePath("/organization/payroll");
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("payroll settings action failed", e);
    return { ok: false, status: 400, error: "Couldn't save the settings. Please try again." };
  }
}

export async function savePayrollSettingsAction(input: Record<string, unknown>) {
  return run((ctx) => savePayrollSettings(ctx, input));
}

export async function confirmByCaAction() {
  return run((ctx) => confirmByCa(ctx));
}

export async function clearCaConfirmationAction() {
  return run((ctx) => clearCaConfirmation(ctx));
}
