"use server";

import { updateAttendanceSettings } from "@/lib/services/attendance/settings";
import { runOrgAction } from "@/lib/services/org-action";

export async function saveAttendanceSettingsAction(input: Record<string, unknown>) {
  const r = await runOrgAction("attendance.manage", (ctx) => updateAttendanceSettings(ctx, input), ["/attendance/settings", "/attendance/payroll"]);
  return r.ok ? { ok: true as const, message: "Attendance settings saved." } : r;
}
