"use server";

import { revalidatePath } from "next/cache";
import { assertPermission } from "@/lib/auth/session";
import { runServiceAction, updateMyDetails, updateMyEmergencyContacts } from "@/lib/services/employees";

export async function updateMyDetailsAction(input: unknown) {
  return runServiceAction(async () => {
    const ctx = await assertPermission();
    await updateMyDetails(ctx, input);
    revalidatePath("/me");
  }, "Your details are saved");
}

export async function updateMyEmergencyAction(input: unknown) {
  return runServiceAction(async () => {
    const ctx = await assertPermission();
    await updateMyEmergencyContacts(ctx, input);
    revalidatePath("/me");
  }, "Emergency contacts saved");
}
