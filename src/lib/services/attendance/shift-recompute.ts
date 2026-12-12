// Recalculate attendance after a shift, weekly-off, rotation, plan or roster change.
// A change counts from its own date (plans, roster days) or, for an edit to a shift's rules, a weekly-off pattern
// or a rotation, from the start of the open period. Locked months are never touched (the engine skips locked days,
// and we don't even queue them), and future days are computed when they arrive.
import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { addDays, dbDate } from "@/lib/services/shifts-core";
import { istToday, processRecomputeQueue } from "./compute";

type Db = PrismaClient | Prisma.TransactionClient;

/** Oldest day a rules edit reaches back to, even with no locked month (about one payroll cycle plus a month). */
export const MAX_BACK_DAYS = 62;
const CHUNK = 5000;

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** First day that is not locked and not older than MAX_BACK_DAYS. */
export async function openPeriodStart(tenantId: string, db: Db = prisma, today = istToday()): Promise<string> {
  const floor = addDays(today, -MAX_BACK_DAYS);
  const lock = await db.attendancePeriodLock.findFirst({ where: { tenantId, status: "LOCKED" }, orderBy: { periodEnd: "desc" }, select: { periodEnd: true } });
  const afterLock = lock ? addDays(ymd(lock.periodEnd), 1) : floor;
  return afterLock > floor ? afterLock : floor;
}

export type QueuedRecompute = { employees: number; days: number; from: string | null; to: string | null };

/**
 * Queues a recompute for each employee and day in [from, to], clamped to the open period and today.
 * Jobs are due at once (no debounce): the change is already saved.
 */
export async function queueRecomputeRange(
  tenantId: string,
  employeeIds: string[],
  range: { from: string; to?: string },
  reason: string,
  db: Db = prisma,
  today = istToday(),
): Promise<QueuedRecompute> {
  const ids = [...new Set(employeeIds)];
  const open = await openPeriodStart(tenantId, db, today);
  const from = range.from > open ? range.from : open;
  const to = range.to && range.to < today ? range.to : today;
  if (!ids.length || from > to) return { employees: 0, days: 0, from: null, to: null };
  const dates: Date[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) dates.push(dbDate(d));
  const notBefore = new Date();
  const perChunk = Math.max(1, Math.floor(CHUNK / dates.length));
  for (let i = 0; i < ids.length; i += perChunk) {
    const part = ids.slice(i, i + perChunk);
    await db.attendanceRecomputeJob.createMany({
      data: part.flatMap((employeeId) => dates.map((attendanceDate) => ({ tenantId, employeeId, attendanceDate, reason, notBefore }))),
      skipDuplicates: true,
    });
    // Days already queued (for example a punch still in its debounce) become due now too.
    await db.attendanceRecomputeJob.updateMany({
      where: { tenantId, employeeId: { in: part }, attendanceDate: { gte: dbDate(from), lte: dbDate(to) } },
      data: { reason, notBefore },
    });
  }
  return { employees: ids.length, days: ids.length * dates.length, from, to };
}

/** People whose plan (in force on or after `from`), roster or rotation uses this shift. */
export async function employeesUsingShift(tenantId: string, shiftId: string, from: string, db: Db = prisma): Promise<string[]> {
  const rotations = await db.shiftRotation.findMany({ where: { tenantId }, select: { id: true, steps: true } });
  const rotationIds = rotations.filter((r) => JSON.stringify(r.steps ?? []).includes(`"${shiftId}"`)).map((r) => r.id);
  const [plans, roster] = await Promise.all([
    db.employeeShiftPlan.findMany({
      where: {
        tenantId,
        OR: [{ validTo: null }, { validTo: { gte: dbDate(from) } }],
        AND: [{ OR: [{ shiftId }, ...(rotationIds.length ? [{ rotationId: { in: rotationIds } }] : [])] }],
      },
      select: { employeeId: true },
    }),
    db.shiftAssignment.findMany({ where: { tenantId, shiftId, date: { gte: dbDate(from) } }, select: { employeeId: true } }),
  ]);
  return [...new Set([...plans, ...roster].map((r) => r.employeeId))];
}

/** People whose plan in force on or after `from` uses this weekly-off pattern. */
export async function employeesUsingPattern(tenantId: string, patternId: string, from: string, db: Db = prisma): Promise<string[]> {
  const plans = await db.employeeShiftPlan.findMany({
    where: { tenantId, weeklyOffPatternId: patternId, OR: [{ validTo: null }, { validTo: { gte: dbDate(from) } }] },
    select: { employeeId: true },
  });
  return [...new Set(plans.map((p) => p.employeeId))];
}

/** People whose plan in force on or after `from` follows this rotation. */
export async function employeesUsingRotation(tenantId: string, rotationId: string, from: string, db: Db = prisma): Promise<string[]> {
  const plans = await db.employeeShiftPlan.findMany({
    where: { tenantId, rotationId, OR: [{ validTo: null }, { validTo: { gte: dbDate(from) } }] },
    select: { employeeId: true },
  });
  return [...new Set(plans.map((p) => p.employeeId))];
}

/** Queues everyone affected by an edit to a shift, pattern or rotation, from the open period start. */
export async function queueForRulesEdit(
  tenantId: string,
  what: { shiftId?: string; patternId?: string; rotationId?: string },
  reason: string,
  db: Db = prisma,
  today = istToday(),
): Promise<QueuedRecompute> {
  const from = await openPeriodStart(tenantId, db, today);
  const ids = what.shiftId
    ? await employeesUsingShift(tenantId, what.shiftId, from, db)
    : what.patternId
      ? await employeesUsingPattern(tenantId, what.patternId, from, db)
      : what.rotationId
        ? await employeesUsingRotation(tenantId, what.rotationId, from, db)
        : [];
  return queueRecomputeRange(tenantId, ids, { from }, reason, db, today);
}

/** "Attendance from 3 Nov is being recalculated." for a confirmation message, or "" when nothing was queued. */
export function recalculatingNote(q: QueuedRecompute): string {
  if (!q.days || !q.from) return "";
  const d = new Date(`${q.from}T00:00:00Z`);
  const when = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return ` Attendance from ${when} is being recalculated.`;
}

// ─── Running the queue soon after the change ───────────────────────────────

const g = globalThis as unknown as { __attRecomputeRunning?: Set<string> };
const running = (g.__attRecomputeRunning ??= new Set<string>());

/** Works through this tenant's due jobs, for at most `budgetMs`. One run per tenant at a time. */
export async function drainTenantQueue(tenantId: string, budgetMs = 120_000): Promise<number> {
  if (running.has(tenantId)) return 0;
  running.add(tenantId);
  const stop = Date.now() + budgetMs;
  let total = 0;
  try {
    while (Date.now() < stop) {
      const r = await processRecomputeQueue({ tenantId, limit: 2000 });
      total += r.jobs;
      if (r.jobs === 0) break;
    }
  } finally {
    running.delete(tenantId);
  }
  return total;
}

/**
 * After the response is sent, start working through the queue (Next.js `after`). Outside a request (tests, scripts)
 * this does nothing: the screens and the scheduled recompute job pick the jobs up anyway.
 */
export async function recomputeSoon(tenantId: string) {
  try {
    const { after } = await import("next/server");
    after(async () => {
      try {
        await drainTenantQueue(tenantId);
      } catch (e) {
        console.error("[attendance] background recompute failed", e);
      }
    });
  } catch {
    // Not inside a request.
  }
}
