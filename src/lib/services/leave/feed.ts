// Plain tenant-scoped feeds for other modules (attendance engine, payroll).
// No AppContext: callers are jobs and engines that already know the tenant.
import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { fromISO, toISO, type ISODate } from "./engine/dates";

type Db = PrismaClient | Prisma.TransactionClient;

export type LeaveDayFeed = {
  employeeId: string;
  date: ISODate;
  portion: "FULL" | "FIRST" | "SECOND";
  typeCode: string;
  paid: boolean;
  leaveRequestId: string;
};

/** Approved, active leave days (counted days only; weekly offs inside a range are left out unless sandwiched). */
export async function leaveDaysFor(tenantId: string, employeeIds: string[], from: ISODate, to: ISODate, db: Db = prisma): Promise<LeaveDayFeed[]> {
  if (!employeeIds.length) return [];
  const rows = await db.leaveRequestDay.findMany({
    where: {
      tenantId,
      employeeId: { in: employeeIds },
      date: { gte: fromISO(from), lte: fromISO(to) },
      status: "ACTIVE",
      approved: true,
      countedDays: { gt: 0 },
    },
    select: { employeeId: true, date: true, portion: true, leaveRequestId: true, leaveTypeId: true },
    orderBy: [{ employeeId: "asc" }, { date: "asc" }],
  });
  if (!rows.length) return [];
  const types = await db.leaveType.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.leaveTypeId))] } }, select: { id: true, code: true, isPaid: true } });
  const typeBy = new Map(types.map((t) => [t.id, t]));
  return rows.map((r) => ({
    employeeId: r.employeeId,
    date: toISO(r.date),
    portion: r.portion === "FIRST_HALF" ? "FIRST" : r.portion === "SECOND_HALF" ? "SECOND" : "FULL",
    typeCode: typeBy.get(r.leaveTypeId)?.code ?? "LV",
    paid: typeBy.get(r.leaveTypeId)?.isPaid ?? true,
    leaveRequestId: r.leaveRequestId,
  }));
}

export type HolidayFeed = { id: string; date: ISODate; name: string; stateCodes: string[] | null; optional: boolean; branchIds: string[] };

/**
 * Holidays from PUBLISHED calendars. stateCodes is the calendar's state; branchIds are the
 * branches linked to that calendar (a branch follows its linked calendar, else its state's).
 * Optional (restricted) holidays are off only for people who picked them; a pick is an approved
 * leave day with typeCode "OH", so it already arrives through leaveDaysFor.
 */
export async function holidaysFor(tenantId: string, from: ISODate, to: ISODate, db: Db = prisma): Promise<HolidayFeed[]> {
  const rows = await db.holiday.findMany({
    where: { tenantId, date: { gte: fromISO(from), lte: fromISO(to) }, dateToConfirm: false, calendar: { status: "PUBLISHED" } },
    select: { id: true, date: true, name: true, type: true, calendar: { select: { stateCode: true, branches: { select: { branchId: true } } } } },
    orderBy: { date: "asc" },
  });
  return rows.map((h) => ({
    id: h.id,
    date: toISO(h.date),
    name: h.name,
    stateCodes: h.calendar.stateCode === "ALL" ? null : [h.calendar.stateCode],
    optional: h.type === "OPTIONAL",
    branchIds: h.calendar.branches.map((b) => b.branchId),
  }));
}
