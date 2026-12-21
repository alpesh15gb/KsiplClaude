// Tenant attendance settings (AttendanceSettings, one row per tenant; defaults when missing).
import "server-only";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { ok, denied, parse, type Result } from "@/lib/services/org-common";


import { getAttendanceSettings, type AttendanceSettingsView } from "./settings-read";
export { getAttendanceSettings, DEFAULT_ATTENDANCE_SETTINGS, type AttendanceSettingsView } from "./settings-read";

export const AttendanceSettingsInput = z.object({
  mockLocationAction: z.enum(["REFUSE_AND_ALERT", "RECORD_FOR_APPROVAL"]),
  regularisationWindowDays: z.coerce.number().int().min(1).max(60),
  regularisationMonthlyLimit: z.coerce.number().int().min(0).max(31),
  lateEveryN: z.coerce.number().int().min(0).max(31),
  hoursMode: z.enum(["GROSS", "EFFECTIVE"]),
  otEnabled: z.preprocess((v) => v === true || v === "true" || v === "on" || v === "1", z.boolean()),
  otRoundingMin: z.coerce.number().int().refine((v) => [0, 5, 10, 15, 30, 60].includes(v), "Pick 0, 5, 10, 15, 30 or 60 minutes"),
  offDayWorkEarns: z.enum(["COMP_OFF", "OT", "NONE"]),
  unresolvedMpAtLock: z.enum(["A", "HD", "P"]),
  suspectPunchAction: z.enum(["RECORD_FOR_APPROVAL", "FLAG_ONLY"]).default("RECORD_FOR_APPROVAL"),
  offlinePunchDays: z.coerce.number().int().min(1, "At least 1 day").max(7, "At most 7 days").default(7),
});

export async function updateAttendanceSettings(ctx: AppContext, input: unknown): Promise<Result<AttendanceSettingsView>> {
  const no = denied(ctx, "attendance.manage");
  if (no) return no;
  const parsed = parse(AttendanceSettingsInput, input);
  if (!parsed.ok) return parsed;
  const tenantId = ctx.tenant.id;
  const before = await getAttendanceSettings(tenantId);
  const data = { ...parsed.data, updatedById: ctx.user.id };
  await prisma.attendanceSettings.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
  const after = await getAttendanceSettings(tenantId);
  await audit(ctx, "attendance.settings.update", "AttendanceSettings", tenantId, { before, after });
  return ok(after);
}
