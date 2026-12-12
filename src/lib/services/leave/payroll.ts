// Leave inputs for the payroll engine and full & final settlement.
// Tenant-scoped, no AppContext: the payroll engine calls these while it computes a run.
//
//   getPayrollLeaveInputs(tenantId, { from, to, employeeIds? })
//     -> per employee: lopDays (approved unpaid leave days in the period, half days count 0.5),
//        paidLeaveDays, byType { CL: 1, SL: 0.5, ... }, encashments posted for the period's year end.
//   getLeaveEncashOnExit(tenantId, employeeId, exitDate)
//     -> encashable days per type for F&F (types with "encash on exit", capped by the policy's limit).
import "server-only";
import { prisma } from "@/lib/db";
import { fromISO, leaveYearOf, toISO, type ISODate } from "./engine/dates";
import { employeeFacts, num, policyFor, type Db } from "./common";
import { rebuildBalance } from "./balances";

export type PayrollLeaveInput = {
  employeeId: string;
  lopDays: number;
  paidLeaveDays: number;
  byType: Record<string, number>;
  encashments: { id: string; leaveTypeCode: string; days: number; reason: string; leaveYear: number }[];
};

export async function getPayrollLeaveInputs(tenantId: string, input: { from: ISODate; to: ISODate; employeeIds?: string[] }, db: Db = prisma): Promise<PayrollLeaveInput[]> {
  const empFilter = input.employeeIds ? { employeeId: { in: input.employeeIds } } : {};
  const days = await db.leaveRequestDay.findMany({
    where: { tenantId, status: "ACTIVE", approved: true, countedDays: { gt: 0 }, date: { gte: fromISO(input.from), lte: fromISO(input.to) }, ...empFilter },
    select: { employeeId: true, countedDays: true, request: { select: { leaveType: { select: { code: true, isPaid: true } } } } },
  });
  const enc = await db.leaveEncashment.findMany({
    where: { tenantId, status: "POSTED", createdAt: { gte: fromISO(input.from), lte: new Date(fromISO(input.to).getTime() + 86_399_999) }, ...empFilter },
  });
  const types = await db.leaveType.findMany({ where: { tenantId }, select: { id: true, code: true } });
  const code = new Map(types.map((t) => [t.id, t.code]));
  const out = new Map<string, PayrollLeaveInput>();
  const get = (id: string) => {
    if (!out.has(id)) out.set(id, { employeeId: id, lopDays: 0, paidLeaveDays: 0, byType: {}, encashments: [] });
    return out.get(id)!;
  };
  for (const d of days) {
    const r = get(d.employeeId);
    const c = num(d.countedDays);
    const t = d.request.leaveType;
    r.byType[t.code] = (r.byType[t.code] ?? 0) + c;
    if (t.isPaid) r.paidLeaveDays += c;
    else r.lopDays += c;
  }
  for (const e of enc) get(e.employeeId).encashments.push({ id: e.id, leaveTypeCode: code.get(e.leaveTypeId) ?? "", days: num(e.days), reason: e.reason, leaveYear: e.leaveYear });
  return [...out.values()];
}

export async function getLeaveEncashOnExit(tenantId: string, employeeId: string, exitDate: ISODate, db: Db = prisma) {
  const emp = await employeeFacts(tenantId, employeeId, db);
  if (!emp) return [];
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { leaveYearStartMonth: true } });
  const year = leaveYearOf(exitDate, t?.leaveYearStartMonth ?? 1);
  const pol = await policyFor(tenantId, emp, exitDate, db);
  const out: { leaveTypeId: string; code: string; name: string; available: number; encashable: number }[] = [];
  for (const it of pol?.items ?? []) {
    if (!it.rules.encashOnExit) continue;
    const b = await rebuildBalance(db, tenantId, employeeId, it.type.id, year);
    const avail = Math.max(0, b.available + b.pending);
    out.push({ leaveTypeId: it.type.id, code: it.type.code, name: it.type.name, available: avail, encashable: it.rules.encashOnExitMax !== null ? Math.min(avail, it.rules.encashOnExitMax) : avail });
  }
  return out;
}

export { toISO };
