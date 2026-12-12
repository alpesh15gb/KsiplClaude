// Team leave calendar: who is off on which day, with holidays and weekly offs.
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { fail, ok, type Result } from "@/lib/services/org-common";
import { eachDay, endOfMonth, fromISO, toISO, type ISODate } from "./engine/dates";
import { dayCalendar, employeesFacts, isHr, num } from "./common";

export type CalCell = { kind: "leave" | "holiday" | "off"; label: string; code?: string; colour?: string; portion?: string; pending?: boolean; requestId?: string } | null;
export type CalRow = { id: string; name: string; designation: string | null; photoUrl: string | null; cells: CalCell[]; leaveDays: number };
export type TeamCalendar = {
  month: string; days: ISODate[]; rows: CalRow[]; offCounts: number[]; holidays: { date: ISODate; name: string }[];
  total: number; page: number; pageSize: number; scope: "team" | "all"; canAll: boolean;
};

const PAGE = 40;

export async function teamCalendar(ctx: AppContext, input: { month?: string; scope?: "team" | "all"; branchId?: string; page?: number } = {}): Promise<Result<TeamCalendar>> {
  const T = ctx.tenant.id;
  const month = input.month && /^\d{4}-\d{2}$/.test(input.month) ? input.month : toISO(new Date()).slice(0, 7);
  const from = `${month}-01`;
  const to = endOfMonth(from);
  const days = eachDay(from, to);
  const canAll = can(ctx.roles, "leave.all") || isHr(ctx);
  const scope = input.scope === "all" && canAll ? "all" : canAll && !ctx.actor.teamIds.size ? "all" : "team";
  const page = Math.max(1, input.page ?? 1);

  let ids: string[];
  let total: number;
  if (scope === "team") {
    ids = [...ctx.actor.teamIds];
    if (ctx.actor.employeeId) ids.unshift(ctx.actor.employeeId);
    if (ids.length <= 1 && !can(ctx.roles, "leave.team")) return fail(403, "The team calendar is for people who manage a team.");
    total = ids.length;
    const names = await prisma.employee.findMany({ where: { tenantId: T, id: { in: ids } }, select: { id: true, fullName: true }, orderBy: { fullName: "asc" } });
    const me = ctx.actor.employeeId;
    ids = [...names.filter((n) => n.id === me), ...names.filter((n) => n.id !== me)].map((n) => n.id).slice((page - 1) * PAGE, page * PAGE);
  } else {
    const where = { tenantId: T, status: { in: ["ACTIVE" as const, "ON_NOTICE" as const] }, ...(input.branchId ? { branchId: input.branchId } : {}) };
    total = await prisma.employee.count({ where });
    ids = (await prisma.employee.findMany({ where, select: { id: true }, orderBy: { fullName: "asc" }, skip: (page - 1) * PAGE, take: PAGE })).map((e) => e.id);
  }
  const facts = await employeesFacts(T, ids);
  const leaveDays = await prisma.leaveRequestDay.findMany({
    where: { tenantId: T, employeeId: { in: ids }, status: "ACTIVE", countedDays: { gt: 0 }, date: { gte: fromISO(from), lte: fromISO(to) }, request: { kind: "APPLY", status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] } } },
    include: { request: { select: { id: true, status: true, leaveType: { select: { code: true, name: true, colour: true } } } } },
  });
  const byEmp = new Map<string, Map<ISODate, (typeof leaveDays)[number]>>();
  for (const d of leaveDays) {
    if (!byEmp.has(d.employeeId)) byEmp.set(d.employeeId, new Map());
    byEmp.get(d.employeeId)!.set(toISO(d.date), d);
  }
  const holidayNames = new Map<ISODate, string>();
  const rows: CalRow[] = [];
  // Calendars are per branch; employees at the same branch share one lookup.
  const calCache = new Map<string, Awaited<ReturnType<typeof dayCalendar>>>();
  for (const id of ids) {
    const e = facts.get(id);
    if (!e) continue;
    const key = `${e.branchId}|${id}`;
    let cal = calCache.get(key);
    if (!cal) {
      cal = await dayCalendar(T, e, from, to, ctx.tenant.leaveYearStartMonth);
      calCache.set(key, cal);
    }
    for (const [d, h] of cal.holidays) holidayNames.set(d, h.name);
    const mine = byEmp.get(id);
    let count = 0;
    const cells: CalCell[] = days.map((d) => {
      const l = mine?.get(d);
      if (l) {
        count += num(l.countedDays);
        return { kind: "leave", label: l.request.leaveType.name, code: l.request.leaveType.code, colour: l.request.leaveType.colour, portion: l.portion, pending: l.request.status === "PENDING", requestId: l.request.id };
      }
      const off = cal!.off(d);
      if (off) return { kind: off.kind === "HOLIDAY" ? "holiday" : "off", label: off.label };
      return null;
    });
    rows.push({ id, name: e.fullName, designation: e.designation, photoUrl: e.photoUrl, cells, leaveDays: count });
  }
  const offCounts = days.map((_, i) => rows.filter((r) => r.cells[i]?.kind === "leave").length);
  return ok({
    month, days, rows, offCounts, holidays: [...holidayNames.entries()].sort().map(([date, name]) => ({ date, name })),
    total, page, pageSize: PAGE, scope, canAll,
  });
}

/** People off on a date (approved or pending), for "Who's off today". */
export async function whoIsOff(ctx: AppContext, input: { date?: ISODate; scope?: "team" | "all" } = {}): Promise<Result<{ date: ISODate; people: { id: string; name: string; type: string; colour: string; portion: string; pending: boolean }[] }>> {
  const T = ctx.tenant.id;
  const date = input.date ?? toISO(new Date(Date.now() + 330 * 60000));
  const all = input.scope === "all" && (can(ctx.roles, "leave.all") || isHr(ctx));
  const where = all ? {} : { employeeId: { in: [...ctx.actor.teamIds] } };
  const rows = await prisma.leaveRequestDay.findMany({
    where: { tenantId: T, status: "ACTIVE", countedDays: { gt: 0 }, date: fromISO(date), request: { kind: "APPLY", status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] } }, ...where },
    include: { request: { select: { status: true, leaveType: { select: { name: true, colour: true } } } } }, take: 200,
  });
  const facts = await employeesFacts(T, rows.map((r) => r.employeeId));
  return ok({ date, people: rows.map((r) => ({ id: r.employeeId, name: facts.get(r.employeeId)?.fullName ?? "Employee", type: r.request.leaveType.name, colour: r.request.leaveType.colour, portion: r.portion, pending: r.request.status === "PENDING" })) });
}
