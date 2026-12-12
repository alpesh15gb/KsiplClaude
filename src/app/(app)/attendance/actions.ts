"use server";

import { runOrgAction } from "@/lib/services/org-action";
import { getDayDetail } from "@/lib/services/attendance/views";
import { createRegularisation, withdrawRegularisation } from "@/lib/services/attendance/regularisation";

const PATHS = ["/attendance"];

/** One day's detail for the day sheet (own day, or a team member's / anyone's when allowed by scope). */
export async function dayDetailAction(input: { employeeId?: string; date: string }) {
  return runOrgAction(["attendance.self", "attendance.team", "attendance.all"], (ctx) =>
    getDayDetail(ctx, { employeeId: input.employeeId || undefined, date: String(input.date ?? "") }),
  );
}

/** Raise a fix for your own day. This screen never raises on someone else's behalf, so employeeId is dropped. */
export async function createRegularisationAction(input: Record<string, unknown>) {
  const { employeeId: _ignored, ...rest } = input ?? {};
  void _ignored;
  return runOrgAction("attendance.self", (ctx) => createRegularisation(ctx, rest), PATHS);
}

/** Withdraw your own pending fix. */
export async function withdrawRegularisationAction(input: { id: string }) {
  return runOrgAction(["attendance.self", "attendance.manage"], (ctx) => withdrawRegularisation(ctx, { id: String(input?.id ?? "") }), PATHS);
}
