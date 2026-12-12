"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import { fail, type Result } from "@/lib/services/org-common";
import * as admin from "@/lib/services/tasks/admin";

type Input = Record<string, unknown>;

/** Signed in (any role; each service checks HR Admin / MD or rule ownership), then revalidate the settings screen. */
async function act<T>(fn: (ctx: AppContext) => Promise<Result<T>>): Promise<Result<T>> {
  let ctx: AppContext;
  try {
    ctx = await assertPermission();
  } catch (e) {
    if (e instanceof AuthError) return fail(403, e.message);
    throw e;
  }
  const r = await fn(ctx);
  if (r.ok) revalidatePath("/tasks/settings");
  return r;
}

export async function saveTaskSettingsAction(i: Input) {
  return act((ctx) => admin.saveTaskSettings(ctx, i));
}
export async function saveTimesheetPolicyAction(i: Input) {
  return act((ctx) => admin.saveTimesheetPolicy(ctx, i));
}
export async function saveCategoryAction(i: Input) {
  return act((ctx) => admin.saveCategory(ctx, i));
}
export async function setCategoryActiveAction(id: string, active: boolean) {
  return act((ctx) => admin.setCategoryActive(ctx, { id, active }));
}
export async function saveTemplateAction(i: Input) {
  return act((ctx) => admin.saveTemplate(ctx, i));
}
export async function setTemplateActiveAction(id: string, active: boolean) {
  return act((ctx) => admin.setTemplateActive(ctx, { id, active }));
}
export async function setRecurringPausedAction(id: string, paused: boolean) {
  return act((ctx) => admin.setRecurringPaused(ctx, { id, paused }));
}
export async function saveActivityTypeAction(i: Input) {
  return act((ctx) => admin.saveActivityType(ctx, i));
}
export async function setActivityActiveAction(id: string, active: boolean) {
  return act((ctx) => admin.setActivityActive(ctx, { id, active }));
}
