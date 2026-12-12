"use server";

import { lockPeriod, recalculateMonth, reopenPeriod } from "@/lib/services/attendance/periods";
import { runOrgAction } from "@/lib/services/org-action";

const PATHS = ["/attendance/payroll", "/attendance", "/attendance/reports"];

export async function recalculateMonthAction(month: string) {
  return runOrgAction("attendance.manage", (ctx) => recalculateMonth(ctx, String(month ?? "")), PATHS);
}
export async function lockPeriodAction(month: string) {
  return runOrgAction("attendance.manage", (ctx) => lockPeriod(ctx, { month: String(month ?? "") }), PATHS);
}
export async function reopenPeriodAction(month: string, reason: string) {
  return runOrgAction("attendance.manage", (ctx) => reopenPeriod(ctx, { month: String(month ?? ""), reason: String(reason ?? "") }), PATHS);
}
