"use server";

import { assertPermission } from "@/lib/auth/session";
import { revealEmployeeField, runServiceAction } from "@/lib/services/employees";

/** Decrypts PAN or the current bank account for an allowed viewer; always audited. */
export async function revealFieldAction(employeeId: string, input: { field: "pan" | "bank"; reason?: string }) {
  return runServiceAction(async () => {
    const ctx = await assertPermission();
    return revealEmployeeField(ctx, String(employeeId), input);
  });
}
