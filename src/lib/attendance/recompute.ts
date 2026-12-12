// Queue attendance recomputes (AttendanceRecomputeJob is unique per
// employee-day, so queueing the same day twice just refreshes the job).
import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { dateOnly } from "./geo";

type Db = PrismaClient | Prisma.TransactionClient;

/** Debounce: the engine waits this long after the last change before computing a day. */
export const RECOMPUTE_DEBOUNCE_MS = 60_000;

export async function enqueueRecompute(tenantId: string, employeeId: string, dates: (string | Date)[], reason: string, db: Db = prisma) {
  const days = [...new Set(dates.map((d) => (typeof d === "string" ? d.slice(0, 10) : d.toISOString().slice(0, 10))))];
  if (!days.length) return 0;
  const notBefore = new Date(Date.now() + RECOMPUTE_DEBOUNCE_MS);
  const attendanceDates = days.map(dateOnly);
  await db.attendanceRecomputeJob.createMany({
    data: attendanceDates.map((attendanceDate) => ({ tenantId, employeeId, attendanceDate, reason, notBefore })),
    skipDuplicates: true,
  });
  await db.attendanceRecomputeJob.updateMany({
    where: { tenantId, employeeId, attendanceDate: { in: attendanceDates } },
    data: { reason, notBefore },
  });
  return days.length;
}
