"use server";

import * as shifts from "@/lib/services/shifts";
import * as plans from "@/lib/services/shifts-plans";
import { runOrgAction } from "@/lib/services/org-action";
import type { AppContext } from "@/lib/auth/session";
import type { Result } from "@/lib/services/org-common";

type Input = Record<string, unknown>;
const run = <T,>(fn: (ctx: AppContext) => Promise<Result<T>>) => runOrgAction("attendance.manage", fn, shifts.SHIFT_PATHS);
/** Reads only: no revalidation. */
const read = <T,>(fn: (ctx: AppContext) => Promise<Result<T>>) => runOrgAction("attendance.manage", fn);

// Shifts
export async function saveShiftAction(i: Input) {
  return run((ctx) => shifts.saveShift(ctx, i));
}
export async function setShiftActiveAction(i: Input) {
  return run((ctx) => shifts.setShiftActive(ctx, i));
}
export async function deleteShiftAction(i: Input) {
  return run((ctx) => shifts.deleteShift(ctx, i));
}

// Weekly offs
export async function saveWeeklyOffAction(i: Input) {
  return run((ctx) => shifts.saveWeeklyOffPattern(ctx, i));
}
export async function setWeeklyOffDefaultAction(i: Input) {
  return run((ctx) => shifts.setWeeklyOffDefault(ctx, i));
}
export async function setWeeklyOffActiveAction(i: Input) {
  return run((ctx) => shifts.setWeeklyOffActive(ctx, i));
}
export async function deleteWeeklyOffAction(i: Input) {
  return run((ctx) => shifts.deleteWeeklyOffPattern(ctx, i));
}

// Rotations
export async function saveRotationAction(i: Input) {
  return run((ctx) => shifts.saveRotation(ctx, i));
}
export async function setRotationActiveAction(i: Input) {
  return run((ctx) => shifts.setRotationActive(ctx, i));
}
export async function deleteRotationAction(i: Input) {
  return run((ctx) => shifts.deleteRotation(ctx, i));
}

// Assign
export async function searchShiftPeopleAction(q: string) {
  return read((ctx) => plans.searchPeopleForShifts(ctx, String(q ?? "")));
}
export async function previewAssignAction(i: Input) {
  return read((ctx) => plans.previewAssignTargets(ctx, i));
}
export async function assignPlanAction(i: Input) {
  return run((ctx) => plans.assignShiftPlan(ctx, i));
}

// Roster
export async function setRosterDayAction(i: Input) {
  return run((ctx) => plans.setRosterDay(ctx, i));
}
export async function resetRosterDayAction(i: Input) {
  return run((ctx) => plans.resetRosterDay(ctx, i));
}
