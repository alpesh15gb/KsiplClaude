"use server";

import { revalidatePath } from "next/cache";
import * as org from "@/lib/services/org";
import { runOrgAction } from "@/lib/services/org-action";

const PATHS = ["/organization", "/setup"];
type Input = Record<string, unknown>;

export async function saveCompanySettingsAction(input: Input) {
  const r = await runOrgAction("org.manage", (ctx) => org.updateCompanySettings(ctx, input), PATHS);
  if (r.ok) revalidatePath("/", "layout"); // company name shows in the app shell
  return r;
}

export async function saveLegalEntityAction(input: Input) {
  return input.id
    ? runOrgAction(["org.manage", "org.statutory.manage"], (ctx) => org.updateLegalEntity(ctx, input), PATHS)
    : runOrgAction("org.manage", (ctx) => org.createLegalEntity(ctx, input), PATHS);
}

export async function setLegalEntityActiveAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.setLegalEntityActive(ctx, input), PATHS);
}

export async function deleteLegalEntityAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.deleteLegalEntity(ctx, input), PATHS);
}

export async function saveStateRegistrationAction(input: Input) {
  return runOrgAction("org.statutory.manage", (ctx) => org.saveStateRegistration(ctx, input), PATHS);
}

export async function deleteStateRegistrationAction(input: Input) {
  return runOrgAction("org.statutory.manage", (ctx) => org.deleteStateRegistration(ctx, input), PATHS);
}

export async function searchEmployeesAction(q: string) {
  return runOrgAction(["org.manage", "org.statutory.manage"], (ctx) => org.searchEmployees(ctx, { q: String(q ?? "") }));
}
