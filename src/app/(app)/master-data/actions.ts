"use server";

import * as org from "@/lib/services/org";
import { runOrgAction } from "@/lib/services/org-action";
import { deleteGeofence, saveGeofence } from "@/lib/attendance/geofences";
import type { AppContext } from "@/lib/auth/session";

const PATHS = ["/master-data", "/setup", "/organization/departments", "/organization/designations"];
type Input = Record<string, unknown>;
const run = <T,>(fn: (ctx: AppContext) => Promise<org.Result<T>>) => runOrgAction("org.manage", fn, PATHS);

// Grades
export async function saveGradeAction(i: Input) {
  return run((ctx) => (i.id ? org.updateGrade(ctx, i) : org.createGrade(ctx, i)));
}
export async function setGradeActiveAction(i: Input) {
  return run((ctx) => org.setGradeActive(ctx, i));
}
export async function deleteGradeAction(i: Input) {
  return run((ctx) => org.deleteGrade(ctx, i));
}

// Cost centres
export async function saveCostCentreAction(i: Input) {
  return run((ctx) => (i.id ? org.updateCostCentre(ctx, i) : org.createCostCentre(ctx, i)));
}
export async function setCostCentreActiveAction(i: Input) {
  return run((ctx) => org.setCostCentreActive(ctx, i));
}
export async function deleteCostCentreAction(i: Input) {
  return run((ctx) => org.deleteCostCentre(ctx, i));
}

// Employment types
export async function saveEmploymentTypeAction(i: Input) {
  return run((ctx) => (i.id ? org.updateEmploymentType(ctx, i) : org.createEmploymentType(ctx, i)));
}
export async function setEmploymentTypeActiveAction(i: Input) {
  return run((ctx) => org.setEmploymentTypeActive(ctx, i));
}
export async function deleteEmploymentTypeAction(i: Input) {
  return run((ctx) => org.deleteEmploymentType(ctx, i));
}

// Exit reasons
export async function saveExitReasonAction(i: Input) {
  return run((ctx) => (i.id ? org.updateExitReason(ctx, i) : org.createExitReason(ctx, i)));
}
export async function setExitReasonActiveAction(i: Input) {
  return run((ctx) => org.setExitReasonActive(ctx, i));
}
export async function deleteExitReasonAction(i: Input) {
  return run((ctx) => org.deleteExitReason(ctx, i));
}

// Projects
export async function saveProjectAction(i: Input) {
  return run((ctx) => (i.id ? org.updateProject(ctx, i) : org.createProject(ctx, i)));
}
export async function setProjectClosedAction(i: Input) {
  return run((ctx) => org.setProjectClosed(ctx, i));
}
export async function deleteProjectAction(i: Input) {
  return run((ctx) => org.deleteProject(ctx, i));
}
export async function addProjectMemberAction(i: Input) {
  return run((ctx) => org.addProjectMember(ctx, i));
}
export async function endProjectMemberAction(i: Input) {
  return run((ctx) => org.endProjectMember(ctx, i));
}
export async function removeProjectMemberAction(i: Input) {
  return run((ctx) => org.removeProjectMember(ctx, i));
}

// Project site punch locations (geofences)
export async function saveProjectGeofenceAction(i: Input) {
  return run((ctx) => saveGeofence(ctx, { ...i, branchId: null }));
}
export async function deleteProjectGeofenceAction(i: Input) {
  return run((ctx) => deleteGeofence(ctx, i));
}
