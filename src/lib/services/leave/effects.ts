// Side effects of a leave decision. Called from the core approval hook (same transaction)
// and from HR's direct decisions, so both paths behave the same.
import "server-only";
import { enqueueRecompute } from "@/lib/attendance/recompute";
import { allocateCompOff } from "./engine/compoff";
import { toISO, type ISODate } from "./engine/dates";
import type { Category } from "./engine/types";
import { num, type Db } from "./common";
import { postLedger, rebuildFor } from "./balances";

type Final = "APPROVED" | "REJECTED";

/** Types whose days are charged to the ledger (per-event, unpaid and optional-holiday types are not). */
const PER_EVENT: Category[] = ["MATERNITY", "PATERNITY", "BEREAVEMENT", "MARRIAGE"];
export function chargesLedger(cat: Category): boolean {
  return cat !== "LOP" && cat !== "OPTIONAL_HOLIDAY" && !PER_EVENT.includes(cat);
}

async function cancelParentDays(tx: Db, tenantId: string, parentId: string, dates: ISODate[], byUserId: string, reason: string) {
  const parent = await tx.leaveRequest.findFirst({ where: { tenantId, id: parentId }, include: { leaveType: true, dayRows: true } });
  if (!parent) return [];
  const want = new Set(dates);
  const hit = parent.dayRows.filter((d) => d.status === "ACTIVE" && want.has(toISO(d.date)));
  if (!hit.length) return [];
  await tx.leaveRequestDay.updateMany({ where: { id: { in: hit.map((d) => d.id) } }, data: { status: "CANCELLED" } });
  // Refund what was charged, per leave year.
  const byYear = new Map<number, number>();
  for (const d of hit) if (d.approved) byYear.set(d.leaveYear, (byYear.get(d.leaveYear) ?? 0) + num(d.countedDays));
  for (const [year, days] of byYear) {
    if (days > 0 && chargesLedger(parent.leaveType.category)) {
      await postLedger(tx, {
        tenantId, employeeId: parent.employeeId, leaveTypeId: parent.leaveTypeId, leaveYear: year, entryType: "REVERSAL", days,
        effectiveDate: toISO(hit[0].date), sourceType: "LEAVE_CANCEL", sourceId: parent.id, reason, createdById: byUserId,
      });
    }
  }
  if (parent.leaveType.category === "COMP_OFF") {
    // Give the comp-off days back to the latest-expiring credits first.
    let give = [...byYear.values()].reduce((a, b) => a + b, 0);
    const used = await tx.compOffCredit.findMany({ where: { tenantId, employeeId: parent.employeeId, usedDays: { gt: 0 } }, orderBy: { expiresOn: "desc" } });
    for (const c of used) {
      if (give <= 0) break;
      const back = Math.min(give, num(c.usedDays));
      const left = num(c.usedDays) - back;
      await tx.compOffCredit.update({ where: { id: c.id }, data: { usedDays: left, status: left === 0 ? "CREDITED" : "PARTLY_USED" } });
      give -= back;
    }
  }
  if (parent.holidayId) await tx.optionalHolidayChoice.updateMany({ where: { tenantId, employeeId: parent.employeeId, holidayId: parent.holidayId }, data: { status: "CANCELLED" } });
  const remaining = parent.dayRows.filter((d) => d.status === "ACTIVE" && !want.has(toISO(d.date)) && num(d.countedDays) > 0).length;
  await tx.leaveRequest.update({ where: { id: parent.id }, data: { status: remaining ? "PARTIALLY_CANCELLED" : "CANCELLED" } });
  await rebuildFor(tx, tenantId, parent.employeeId, hit.map((d) => ({ leaveTypeId: d.leaveTypeId, leaveYear: d.leaveYear })));
  await enqueueRecompute(tenantId, parent.employeeId, hit.map((d) => toISO(d.date)), "LEAVE", tx);
  return hit.map((d) => toISO(d.date));
}

/** Apply a final decision on a leave request (APPLY or CANCEL kind). */
export async function applyLeaveDecision(tx: Db, tenantId: string, requestId: string, status: Final, byUserId: string, comment?: string | null) {
  const req = await tx.leaveRequest.findFirst({ where: { tenantId, id: requestId }, include: { leaveType: true, dayRows: true, children: false } });
  if (!req || req.status !== "PENDING") return;
  const now = new Date();
  await tx.leaveRequest.update({ where: { id: req.id }, data: { status, decidedAt: now, decisionComment: comment ?? null } });
  const active = req.dayRows.filter((d) => d.status === "ACTIVE");

  if (req.kind === "CANCEL") {
    await tx.leaveRequestDay.updateMany({ where: { leaveRequestId: req.id }, data: { status: status === "APPROVED" ? "ACTIVE" : "CANCELLED" } });
    if (status === "APPROVED" && req.parentRequestId) {
      await cancelParentDays(tx, tenantId, req.parentRequestId, active.map((d) => toISO(d.date)), byUserId, comment || "Cancellation approved");
    }
    return;
  }

  if (status === "REJECTED") {
    await tx.leaveRequestDay.updateMany({ where: { leaveRequestId: req.id }, data: { status: "CANCELLED" } });
    if (req.holidayId) await tx.optionalHolidayChoice.updateMany({ where: { tenantId, employeeId: req.employeeId, holidayId: req.holidayId }, data: { status: "CANCELLED" } });
    await rebuildFor(tx, tenantId, req.employeeId, active.map((d) => ({ leaveTypeId: d.leaveTypeId, leaveYear: d.leaveYear })));
    return;
  }

  // Approved: days now drive attendance; charge the balance.
  await tx.leaveRequestDay.updateMany({ where: { leaveRequestId: req.id, status: "ACTIVE" }, data: { approved: true } });
  const cat = req.leaveType.category;
  const byYear = new Map<number, { days: number; first: ISODate }>();
  for (const d of active) {
    const c = num(d.countedDays);
    if (c <= 0) continue;
    const cur = byYear.get(d.leaveYear) ?? { days: 0, first: toISO(d.date) };
    cur.days += c;
    byYear.set(d.leaveYear, cur);
  }
  if (cat === "COMP_OFF") {
    const total = [...byYear.values()].reduce((a, b) => a + b.days, 0);
    const credits = await tx.compOffCredit.findMany({ where: { tenantId, employeeId: req.employeeId, status: { in: ["CREDITED", "PARTLY_USED"] } } });
    const plan = allocateCompOff(credits.map((c) => ({ id: c.id, days: num(c.days), usedDays: num(c.usedDays), expiresOn: toISO(c.expiresOn) })), total, toISO(req.fromDate));
    if (!plan) throw new Error("Not enough comp-off left to approve this request. Ask them to change the dates or the leave type.");
    for (const p of plan) {
      const c = credits.find((x) => x.id === p.id)!;
      const used = num(c.usedDays) + p.take;
      await tx.compOffCredit.update({ where: { id: c.id }, data: { usedDays: used, status: used >= num(c.days) ? "USED" : "PARTLY_USED" } });
    }
  }
  if (chargesLedger(cat)) {
    for (const [year, v] of byYear) {
      await postLedger(tx, {
        tenantId, employeeId: req.employeeId, leaveTypeId: req.leaveTypeId, leaveYear: year, entryType: "DEBIT", days: -v.days,
        effectiveDate: v.first, sourceType: "LEAVE_REQUEST", sourceId: req.id, reason: req.reason, dedupeKey: `DEBIT:${req.id}:${year}`, createdById: byUserId,
      });
    }
  }
  await rebuildFor(tx, tenantId, req.employeeId, active.map((d) => ({ leaveTypeId: d.leaveTypeId, leaveYear: d.leaveYear })));
  await enqueueRecompute(tenantId, req.employeeId, active.map((d) => toISO(d.date)), "LEAVE", tx);
}

/** Immediate cancel of approved days (no approval needed). */
export async function cancelApprovedDays(tx: Db, tenantId: string, requestId: string, dates: ISODate[], byUserId: string, reason: string) {
  return cancelParentDays(tx, tenantId, requestId, dates, byUserId, reason);
}

export async function applyCompOffDecision(tx: Db, tenantId: string, creditId: string, status: Final, byUserId: string, comment?: string | null) {
  const c = await tx.compOffCredit.findFirst({ where: { tenantId, id: creditId } });
  if (!c || c.status !== "PENDING") return;
  await tx.compOffCredit.update({ where: { id: c.id }, data: { status: status === "APPROVED" ? "CREDITED" : "REJECTED", decidedAt: new Date(), decidedByUserId: byUserId, note: comment ?? c.note } });
  if (status === "APPROVED") {
    const type = await tx.leaveType.findFirst({ where: { tenantId, category: "COMP_OFF", deletedAt: null } });
    if (type) {
      const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { leaveYearStartMonth: true } });
      const d = toISO(c.workedDate);
      const m = Number(d.slice(5, 7));
      const y = Number(d.slice(0, 4));
      const start = t?.leaveYearStartMonth ?? 1;
      const year = m >= start ? y : y - 1;
      await postLedger(tx, {
        tenantId, employeeId: c.employeeId, leaveTypeId: type.id, leaveYear: year, entryType: "COMP_OFF_CREDIT", days: num(c.days),
        effectiveDate: d, sourceType: "COMP_OFF", sourceId: c.id, reason: `Worked on ${d}`, dedupeKey: `CO:${c.id}`, createdById: byUserId,
      });
    }
  }
}
