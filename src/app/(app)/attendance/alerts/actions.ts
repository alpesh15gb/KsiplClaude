"use server";

import { resolveAlert } from "@/lib/services/attendance/alerts";
import { runOrgAction } from "@/lib/services/org-action";

export async function resolveAlertAction(id: string, note: string) {
  return runOrgAction(["attendance.manage", "devices.manage"], (ctx) => resolveAlert(ctx, { id: String(id ?? ""), resolution: String(note ?? "") }), ["/attendance/alerts"]);
}
