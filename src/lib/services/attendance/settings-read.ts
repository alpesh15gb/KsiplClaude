// Read side of the tenant attendance settings (no request context, so jobs and the seed can use it).
import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";

type Db = PrismaClient | Prisma.TransactionClient;

export type AttendanceSettingsView = {
  mockLocationAction: "REFUSE_AND_ALERT" | "RECORD_FOR_APPROVAL";
  regularisationWindowDays: number;
  regularisationMonthlyLimit: number;
  lateEveryN: number;
  hoursMode: "GROSS" | "EFFECTIVE";
  otEnabled: boolean;
  otRoundingMin: number;
  offDayWorkEarns: "COMP_OFF" | "OT" | "NONE";
  unresolvedMpAtLock: "A" | "HD" | "P";
  suspectPunchAction: "RECORD_FOR_APPROVAL" | "FLAG_ONLY";
  offlinePunchDays: number;
  updatedAt: Date | null;
};

export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettingsView = {
  mockLocationAction: "REFUSE_AND_ALERT",
  regularisationWindowDays: 7,
  regularisationMonthlyLimit: 3,
  lateEveryN: 3,
  hoursMode: "GROSS",
  otEnabled: true,
  otRoundingMin: 15,
  offDayWorkEarns: "COMP_OFF",
  unresolvedMpAtLock: "A",
  suspectPunchAction: "RECORD_FOR_APPROVAL",
  offlinePunchDays: 7,
  updatedAt: null,
};

export async function getAttendanceSettings(tenantId: string, db: Db = prisma): Promise<AttendanceSettingsView> {
  const row = await db.attendanceSettings.findUnique({ where: { tenantId } });
  if (!row) return { ...DEFAULT_ATTENDANCE_SETTINGS };
  return {
    mockLocationAction: row.mockLocationAction,
    regularisationWindowDays: row.regularisationWindowDays,
    regularisationMonthlyLimit: row.regularisationMonthlyLimit,
    lateEveryN: row.lateEveryN,
    hoursMode: row.hoursMode === "EFFECTIVE" ? "EFFECTIVE" : "GROSS",
    otEnabled: row.otEnabled,
    otRoundingMin: row.otRoundingMin,
    offDayWorkEarns: (["COMP_OFF", "OT", "NONE"].includes(row.offDayWorkEarns) ? row.offDayWorkEarns : "COMP_OFF") as AttendanceSettingsView["offDayWorkEarns"],
    unresolvedMpAtLock: (["A", "HD", "P"].includes(row.unresolvedMpAtLock) ? row.unresolvedMpAtLock : "A") as AttendanceSettingsView["unresolvedMpAtLock"],
    suspectPunchAction: row.suspectPunchAction === "FLAG_ONLY" ? "FLAG_ONLY" : "RECORD_FOR_APPROVAL",
    offlinePunchDays: Number.isInteger(row.offlinePunchDays) && row.offlinePunchDays >= 1 ? row.offlinePunchDays : 7,
    updatedAt: row.updatedAt,
  };
}

