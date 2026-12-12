"use server";

import { revalidatePath } from "next/cache";
import { assertPermission, AuthError } from "@/lib/auth/session";
import {
  cancelScheduledChange,
  changeManager,
  getLineHistory,
  moveTeam,
  type ChangeManagerInput,
  type HierarchyResult,
  type MoveTeamInput,
} from "@/lib/services/hierarchy-service";

async function run<T>(fn: (ctx: Awaited<ReturnType<typeof assertPermission>>) => Promise<HierarchyResult<T>>, mutates = true): Promise<HierarchyResult<T>> {
  try {
    const ctx = await assertPermission("hierarchy.manage");
    const res = await fn(ctx);
    if (res.ok && mutates) {
      revalidatePath("/hierarchy");
      revalidatePath("/org-chart");
    }
    return res;
  } catch (e) {
    if (e instanceof AuthError) return { ok: false, status: 403, error: e.message };
    console.error("hierarchy action failed", e);
    return { ok: false, status: 400, error: "Couldn't save the change. Please try again; if it keeps failing, tell your HR Admin." };
  }
}

export async function changeManagerAction(input: ChangeManagerInput) {
  return run((ctx) => changeManager(ctx, input));
}

export async function moveTeamAction(input: MoveTeamInput) {
  return run((ctx) => moveTeam(ctx, input));
}

export async function cancelScheduledChangeAction(id: string) {
  return run((ctx) => cancelScheduledChange(ctx, { id }));
}

export async function lineHistoryAction(employeeId: string) {
  return run((ctx) => getLineHistory(ctx, { employeeId }), false);
}
