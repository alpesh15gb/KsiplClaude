"use server";

import { revalidatePath } from "next/cache";
import { assertPermission } from "@/lib/auth/session";
import { createEmployee, runServiceAction } from "@/lib/services/employees";
import type { CreateEmployeeInput } from "@/lib/services/employee-schemas";

export async function createEmployeeAction(input: CreateEmployeeInput) {
  return runServiceAction(async () => {
    const ctx = await assertPermission("employee.manage");
    const r = await createEmployee(ctx, input);
    revalidatePath("/people");
    return r;
  });
}
