"use server";

import { runOrgAction } from "@/lib/services/org-action";
import { getDayDetail } from "@/lib/services/attendance/views";
import { createRegularisation } from "@/lib/services/attendance/regularisation";

const PERMS: ["attendance.team", "attendance.all"] = [
  "attendance.team",
  "attendance.all",
];
const PATHS = ["/team/attendance", "/attendance"];
type Input = Record<string, unknown>;

/** One person's day for the Day sheet (punches, status, requests, whether you can mark it). */
export async function teamDayDetailAction(input: {
  employeeId: string;
  date: string;
}) {
  return runOrgAction(PERMS, (ctx) =>
    getDayDetail(ctx, {
      employeeId: String(input?.employeeId ?? ""),
      date: String(input?.date ?? ""),
    }),
  );
}

/**
 * Mark a team member's day on their behalf (missing punch times, a status, on duty or WFH). A supervisor marking
 * their own team, or HR, is applied at once by the service; anyone else is refused there.
 */
export async function markTeamAttendanceAction(input: Input) {
  const employeeId =
    typeof input?.employeeId === "string" ? input.employeeId : "";
  if (!employeeId)
    return {
      ok: false as const,
      status: 400 as const,
      error: "Pick the person to mark.",
    };
  return runOrgAction(
    PERMS,
    (ctx) => createRegularisation(ctx, { ...input, employeeId }),
    PATHS,
  );
}
