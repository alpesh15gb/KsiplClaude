"use server";

import * as org from "@/lib/services/org";
import { runOrgAction } from "@/lib/services/org-action";

const PATHS = ["/organization/departments", "/organization", "/setup"];
type Input = Record<string, unknown>;

export async function saveDepartmentAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => (input.id ? org.updateDepartment(ctx, input) : org.createDepartment(ctx, input)), PATHS);
}

export async function setDepartmentActiveAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.setDepartmentActive(ctx, input), PATHS);
}

export async function deleteDepartmentAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.deleteDepartment(ctx, input), PATHS);
}
