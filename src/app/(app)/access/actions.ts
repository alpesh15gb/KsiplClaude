"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { assertPermission, AuthError } from "@/lib/auth/session";
import {
  AccessError,
  createGrant,
  giveAppAccess,
  grantRole,
  resetPassword,
  revokeGrant,
  revokeRole,
  setCanSeeSalary,
  setUserActive,
  signOutEverywhere,
  unlockUser,
  type CreateGrantInput,
  type GiveAccessInput,
  type GrantRoleInput,
} from "@/lib/services/access";

export type ActionResult<T = undefined> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

async function run<T>(fn: (ctx: Awaited<ReturnType<typeof assertPermission>>) => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    const ctx = await assertPermission("access.manage");
    const data = await fn(ctx);
    revalidatePath("/access");
    return { ok: true, data, message };
  } catch (e) {
    if (e instanceof AccessError || e instanceof AuthError) return { ok: false, error: e.message };
    if (e instanceof ZodError) return { ok: false, error: "Some details are missing or not valid. Check the form and try again." };
    console.error("[access] action failed", e);
    return { ok: false, error: "Couldn't save the change. Try again in a moment." };
  }
}

export async function grantRoleAction(input: GrantRoleInput) {
  return run((ctx) => grantRole(ctx, input), "Role saved.");
}

export async function revokeRoleAction(userRoleId: string) {
  return run((ctx) => revokeRole(ctx, { userRoleId }), "Role removed.");
}

export async function setCanSeeSalaryAction(userRoleId: string, value: boolean) {
  return run((ctx) => setCanSeeSalary(ctx, { userRoleId, value }), value ? "They can now see salary and bank details." : "Salary and bank details are now hidden from them.");
}

export async function giveAppAccessAction(input: GiveAccessInput) {
  return run((ctx) => giveAppAccess(ctx, input));
}

export async function resetPasswordAction(userId: string, password?: string) {
  return run((ctx) => resetPassword(ctx, { userId, password }));
}

export async function setUserActiveAction(userId: string, active: boolean) {
  return run((ctx) => setUserActive(ctx, { userId, active }), active ? "Login switched on." : "Login switched off and signed out everywhere.");
}

export async function unlockUserAction(userId: string) {
  return run((ctx) => unlockUser(ctx, { userId }), "Login unlocked. They can sign in again now.");
}

export async function signOutEverywhereAction(userId: string) {
  return run((ctx) => signOutEverywhere(ctx, { userId }), "Signed out of all devices.");
}

export async function createGrantAction(input: CreateGrantInput) {
  return run((ctx) => createGrant(ctx, input), "Access added.");
}

export async function revokeGrantAction(grantId: string) {
  return run((ctx) => revokeGrant(ctx, { grantId }), "Access removed.");
}
