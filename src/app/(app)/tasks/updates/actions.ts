"use server";

import { revalidatePath } from "next/cache";
import { AuthError, assertPermission } from "@/lib/auth/session";
import { markRead } from "@/lib/services/tasks/notify";

export async function markAllReadAction(): Promise<{ ok: boolean; error?: string }> {
  try {
    const ctx = await assertPermission("tasks.self");
    if (!ctx.employee) return { ok: false, error: "Your login isn't linked to an employee record yet." };
    await markRead(ctx.tenant.id, ctx.employee.id);
    revalidatePath("/tasks/updates");
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, error: e.message };
    throw e;
  }
}
