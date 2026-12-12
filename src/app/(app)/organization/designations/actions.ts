"use server";

import * as org from "@/lib/services/org";
import { runOrgAction } from "@/lib/services/org-action";

const PATHS = ["/organization/designations", "/organization", "/setup"];
type Input = Record<string, unknown>;

export async function saveDesignationAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => (input.id ? org.updateDesignation(ctx, input) : org.createDesignation(ctx, input)), PATHS);
}

export async function setDesignationActiveAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.setDesignationActive(ctx, input), PATHS);
}

export async function deleteDesignationAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.deleteDesignation(ctx, input), PATHS);
}
