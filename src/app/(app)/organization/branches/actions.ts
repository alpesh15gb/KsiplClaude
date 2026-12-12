"use server";

import * as org from "@/lib/services/org";
import { runOrgAction } from "@/lib/services/org-action";
import { deleteGeofence, saveGeofence } from "@/lib/attendance/geofences";

const PATHS = ["/organization/branches", "/organization", "/setup"];
type Input = Record<string, unknown>;

export async function saveBranchAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => (input.id ? org.updateBranch(ctx, input) : org.createBranch(ctx, input)), PATHS);
}

export async function setBranchActiveAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.setBranchActive(ctx, input), PATHS);
}

export async function deleteBranchAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => org.deleteBranch(ctx, input), PATHS);
}

// Punch locations (geofences) of a branch
export async function saveBranchGeofenceAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => saveGeofence(ctx, { ...input, projectId: null }), [...PATHS, "/people"]);
}

export async function deleteBranchGeofenceAction(input: Input) {
  return runOrgAction("org.manage", (ctx) => deleteGeofence(ctx, input), [...PATHS, "/people"]);
}
