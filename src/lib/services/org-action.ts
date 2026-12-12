// Glue for server actions that call the org services: resolves the signed-in
// context, turns auth errors into a Result and revalidates the given paths.
import "server-only";
import { revalidatePath } from "next/cache";
import { AuthError, assertPermission, type AppContext } from "@/lib/auth/session";
import type { Permission } from "@/lib/rbac";
import { fail, type Result } from "./org-common";

export async function runOrgAction<T>(
  permission: Permission | Permission[],
  fn: (ctx: AppContext) => Promise<Result<T>>,
  paths: string[] = [],
): Promise<Result<T>> {
  let ctx: AppContext;
  try {
    ctx = await assertPermission(permission);
  } catch (e) {
    if (e instanceof AuthError) return fail(403, e.message);
    throw e;
  }
  const r = await fn(ctx);
  if (r.ok) for (const p of paths) revalidatePath(p);
  return r;
}
