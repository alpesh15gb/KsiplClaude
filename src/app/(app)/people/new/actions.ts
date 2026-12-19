"use server";

import { revalidatePath } from "next/cache";
import { assertPermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { createEmployee, runServiceAction } from "@/lib/services/employees";
import { checkNewEmployeeLogin, saveEmployeeLogin, type EmployeeLoginInput } from "@/lib/services/access";
import { loginActionError } from "@/lib/services/login-action";
import type { ActionResult, CreateEmployeeInput } from "@/lib/services/employee-schemas";

/**
 * Saves the employee and, when `login` is given, their login in the same step.
 * The login is checked first, so a bad email or password stops both.
 */
export async function createEmployeeAction(
  input: CreateEmployeeInput,
  login?: EmployeeLoginInput | null,
): Promise<ActionResult<{ id: string; code: string; loginMessage?: string; loginError?: string }>> {
  if (login) {
    try {
      const ctx = await assertPermission("employee.manage");
      if (!can(ctx.roles, "access.manage")) return { ok: false, error: "You can add the employee, but only HR Admin or the MD can give them a login." };
      await checkNewEmployeeLogin(ctx, { ...login, mobile: input.mobile });
    } catch (e) {
      return loginActionError(e);
    }
  }
  const r = await runServiceAction(async () => {
    const ctx = await assertPermission("employee.manage");
    const emp = await createEmployee(ctx, input);
    revalidatePath("/people");
    return { ctx, emp };
  });
  if (!r.ok) return r;
  const { ctx, emp } = r.data!;
  if (!login) return { ok: true, data: emp };
  try {
    const l = await saveEmployeeLogin(ctx, emp.id, login);
    revalidatePath("/access");
    return { ok: true, data: { ...emp, loginMessage: l.message } };
  } catch (e) {
    // The employee is saved; tell them the login still needs doing.
    const le = loginActionError(e);
    return { ok: true, data: { ...emp, loginError: le.ok ? undefined : le.error } };
  }
}
