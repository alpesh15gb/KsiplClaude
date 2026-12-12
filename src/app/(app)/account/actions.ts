"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import { changePassword, revokeMySession, revokeOtherSessions, type ChangePasswordInput } from "@/lib/services/account";
import type { Result } from "@/lib/services/org-common";

async function run<T>(fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const ctx = await assertPermission();
    const res = await fn(ctx);
    if (res.ok) revalidatePath("/account");
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("account action failed", e);
    return { ok: false, status: 400, error: "Couldn't save that. Please try again." };
  }
}

export async function changePasswordAction(input: ChangePasswordInput) {
  return run((ctx) => changePassword(ctx, input));
}

/** First sign-in with a temporary password: on success clear the flag and go home. */
export async function forcedChangePasswordAction(input: ChangePasswordInput) {
  const res = await run((ctx) => changePassword(ctx, input));
  if (!res.ok) return res;
  revalidatePath("/", "layout");
  redirect("/");
}

export async function revokeSessionAction(id: string) {
  return run((ctx) => revokeMySession(ctx, { id }));
}

export async function revokeOtherSessionsAction() {
  return run((ctx) => revokeOtherSessions(ctx));
}
