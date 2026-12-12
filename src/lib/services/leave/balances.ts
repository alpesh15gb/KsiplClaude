// Leave balances: accrual posting (idempotent), cache rebuild and the balance view.
// The ledger is append-only; LeaveBalance is a cache rebuilt from it plus pending days.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, type Result } from "@/lib/services/org-common";
import { aggregateLedger, type BalanceNumbers, type LedgerKind } from "./engine/balance";
import { elCredit, nextScheduledCredit, scheduledCredits, serviceDays } from "./engine/accrual";
import { compOffAvailable } from "./engine/compoff";
import { addDays, eachDay, fromISO, leaveYearOf, leaveYearRange, maxDate, minDate, startOfMonth, toISO, type ISODate } from "./engine/dates";
import { tracksBalance } from "./engine/defaults";
import type { PolicyRules } from "./engine/types";
import {
  canViewLeaveOf, currentLeaveYear, dayCalendar, employeeFacts, num, policyFor, today,
  type Db, type EmployeeFacts, type ResolvedPolicy,
} from "./common";

export type LedgerInput = {
  tenantId: string; employeeId: string; leaveTypeId: string; leaveYear: number; entryType: LedgerKind; days: number;
  effectiveDate: ISODate; sourceType: string; sourceId?: string | null; reason?: string | null; dedupeKey?: string | null; createdById?: string | null;
};

export async function postLedger(db: Db, e: LedgerInput) {
  if (e.days === 0) return;
  const data = {
    tenantId: e.tenantId, employeeId: e.employeeId, leaveTypeId: e.leaveTypeId, leaveYear: e.leaveYear, entryType: e.entryType,
    days: e.days, effectiveDate: fromISO(e.effectiveDate), sourceType: e.sourceType, sourceId: e.sourceId ?? null,
    reason: e.reason ?? null, dedupeKey: e.dedupeKey ?? null, createdById: e.createdById ?? null,
  };
  if (e.dedupeKey) await db.leaveLedgerEntry.createMany({ data: [data], skipDuplicates: true });
  else await db.leaveLedgerEntry.create({ data });
}

/** Working days actually available to work in [from, to] (weekly offs and holidays removed, unpaid leave removed). */
async function workedDaysEstimate(tenantId: string, emp: EmployeeFacts, from: ISODate, to: ISODate, startMonth: number, db: Db): Promise<number> {
  if (to < from) return 0;
  const cal = await dayCalendar(tenantId, emp, from, to, startMonth, db);
  let working = 0;
  for (const d of eachDay(from, to)) if (!cal.off(d)) working++;
  const unpaid = await db.leaveRequestDay.aggregate({
    where: { tenantId, employeeId: emp.id, status: "ACTIVE", approved: true, date: { gte: fromISO(from), lte: fromISO(to) }, request: { leaveType: { isPaid: false } } },
    _sum: { countedDays: true },
  });
  return Math.max(0, working - num(unpaid._sum.countedDays));
}

/**
 * Post any accrual credits that are due for this employee and year. Safe to call often:
 * every credit carries a dedupe key, so re-runs never double-post.
 */
export async function ensureAccruals(tenantId: string, emp: EmployeeFacts, year: number, startMonth: number, policy: ResolvedPolicy, db: Db = prisma, asOf: ISODate = today()) {
  const { start, end } = leaveYearRange(year, startMonth);
  if (emp.dateOfJoining && emp.dateOfJoining > end) return;
  const cutoff = minDate(asOf, end);
  for (const { item, rules, type } of policy.items) {
    if (!tracksBalance(type.category, rules)) continue;
    if (rules.accrualMethod === "YEARLY_UPFRONT" || rules.accrualMethod === "MONTHLY" || rules.accrualMethod === "QUARTERLY") {
      const credits = scheduledCredits(rules, type.code, emp.dateOfJoining, year, startMonth, cutoff);
      for (const c of credits) {
        await postLedger(db, {
          tenantId, employeeId: emp.id, leaveTypeId: type.id, leaveYear: year, entryType: "ACCRUAL", days: c.days,
          effectiveDate: c.date, sourceType: "ACCRUAL", sourceId: item.id, reason: c.note, dedupeKey: `ACC:${emp.id}:${c.key}`,
        });
      }
    } else if (rules.accrualMethod === "PER_DAYS_WORKED") {
      // Earned leave: credit at each month end for days worked so far this year, once the service threshold is met.
      const monthEnd = addDays(startOfMonth(cutoff), -1);
      const periodEnd = minDate(monthEnd, end);
      const from = maxDate(start, emp.dateOfJoining ?? start);
      if (periodEnd < from) continue;
      // Threshold uses working days since joining, estimated from calendar service days (6 working days in 7, less holidays).
      const estWorkedSinceJoin = Math.floor(serviceDays(emp.dateOfJoining, periodEnd) * 0.82);
      if (rules.minDaysWorkedBeforeAccrual && estWorkedSinceJoin < rules.minDaysWorkedBeforeAccrual) continue;
      const worked = await workedDaysEstimate(tenantId, emp, from, periodEnd, startMonth, db);
      const target = elCredit(worked, { ...rules, minDaysWorkedBeforeAccrual: 0 });
      const posted = await db.leaveLedgerEntry.aggregate({
        where: { tenantId, employeeId: emp.id, leaveTypeId: type.id, leaveYear: year, entryType: "ACCRUAL" }, _sum: { days: true },
      });
      const delta = Math.round((target - num(posted._sum.days)) * 2) / 2;
      if (delta > 0) {
        await postLedger(db, {
          tenantId, employeeId: emp.id, leaveTypeId: type.id, leaveYear: year, entryType: "ACCRUAL", days: delta,
          effectiveDate: periodEnd, sourceType: "ACCRUAL", sourceId: item.id,
          reason: `Earned for ${worked} days worked up to ${periodEnd}`, dedupeKey: `ACC:${emp.id}:${type.code}:${year}:${periodEnd}`,
        });
      }
    }
  }
}

/** Pending (not yet approved) counted days of a type in a leave year. */
async function pendingDays(db: Db, tenantId: string, employeeId: string, leaveTypeId: string, year: number) {
  const s = await db.leaveRequestDay.aggregate({
    where: { tenantId, employeeId, leaveTypeId, leaveYear: year, status: "ACTIVE", approved: false, request: { status: "PENDING", kind: "APPLY" } },
    _sum: { countedDays: true },
  });
  return num(s._sum.countedDays);
}

/** Comp-off credits usable on a date, minus pending comp-off days. */
export async function compOffNumbers(db: Db, tenantId: string, employeeId: string, leaveTypeId: string, onDate: ISODate) {
  const credits = await db.compOffCredit.findMany({
    where: { tenantId, employeeId, status: { in: ["CREDITED", "PARTLY_USED"] } }, select: { id: true, days: true, usedDays: true, expiresOn: true },
  });
  const lite = credits.map((c) => ({ id: c.id, days: num(c.days), usedDays: num(c.usedDays), expiresOn: toISO(c.expiresOn) }));
  const pend = await db.leaveRequestDay.aggregate({
    where: { tenantId, employeeId, leaveTypeId, status: "ACTIVE", approved: false, request: { status: "PENDING", kind: "APPLY" } }, _sum: { countedDays: true },
  });
  const nextExpiry = lite.filter((c) => c.expiresOn >= onDate && c.days > c.usedDays).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))[0];
  return { credits: lite, available: compOffAvailable(lite, onDate) - num(pend._sum.countedDays), pending: num(pend._sum.countedDays), nextExpiry: nextExpiry ? { date: nextExpiry.expiresOn, days: nextExpiry.days - nextExpiry.usedDays } : null };
}

/** Optional-holiday picks this year (pending + approved). */
export async function optionalPicks(db: Db, tenantId: string, employeeId: string, leaveTypeId: string, year: number) {
  return db.leaveRequestDay.count({ where: { tenantId, employeeId, leaveTypeId, leaveYear: year, status: "ACTIVE", request: { status: { in: ["PENDING", "APPROVED", "PARTIALLY_CANCELLED"] } } } });
}

/** Recompute and store the cached balance row for one employee, type and year. */
export async function rebuildBalance(db: Db, tenantId: string, employeeId: string, leaveTypeId: string, year: number): Promise<BalanceNumbers> {
  const [entries, pending] = await Promise.all([
    db.leaveLedgerEntry.findMany({ where: { tenantId, employeeId, leaveTypeId, leaveYear: year }, select: { entryType: true, days: true } }),
    pendingDays(db, tenantId, employeeId, leaveTypeId, year),
  ]);
  const b = aggregateLedger(entries.map((e) => ({ entryType: e.entryType as LedgerKind, days: num(e.days) })), pending);
  const data = { opening: b.opening, accrued: b.accrued, used: b.used, pending: b.pending, lapsed: b.lapsed, encashed: b.encashed, carriedOut: b.carriedOut, adjusted: b.adjusted, available: b.available };
  await db.leaveBalance.upsert({
    where: { tenantId_employeeId_leaveTypeId_leaveYear: { tenantId, employeeId, leaveTypeId, leaveYear: year } },
    create: { tenantId, employeeId, leaveTypeId, leaveYear: year, ...data },
    update: data,
  });
  return b;
}

export type BalanceCard = {
  leaveTypeId: string; code: string; name: string; colour: string; category: string; isPaid: boolean;
  tracksBalance: boolean; kind: "balance" | "compoff" | "optional" | "per-event" | "unpaid";
  numbers: BalanceNumbers | null;
  available: number | null; pending: number; used: number;
  /** For per-event types (maternity etc.) */
  perEventDays: number | null;
  next: { date: ISODate; days: number } | null;
  nextExpiry: { date: ISODate; days: number } | null;
  quota: number | null;
  rules: PolicyRules;
  eligible: boolean;
  ineligibleReason: string | null;
};

function eligibility(emp: EmployeeFacts, rules: PolicyRules, on: ISODate): string | null {
  if (rules.genders.length && (!emp.gender || !rules.genders.includes(emp.gender))) return "Not available for your profile.";
  if (rules.employmentTypeIds.length && (!emp.employmentTypeId || !rules.employmentTypeIds.includes(emp.employmentTypeId))) return "Not available for your employment type.";
  if (rules.branchIds.length && (!emp.branchId || !rules.branchIds.includes(emp.branchId))) return "Not available at your branch.";
  if (emp.inProbation && !rules.allowedInProbation) return "Available after you're confirmed.";
  if (rules.minServiceDays && serviceDays(emp.dateOfJoining, on) < rules.minServiceDays) return `Available after ${rules.minServiceDays} days of service.`;
  return null;
}

/** Balances for every type in the employee's policy. Posts due accruals first. */
export async function balancesFor(tenantId: string, emp: EmployeeFacts, year: number, startMonth: number, db: Db = prisma): Promise<{ policy: ResolvedPolicy | null; cards: BalanceCard[] }> {
  const on = today();
  const policy = await policyFor(tenantId, emp, on, db);
  if (!policy) return { policy: null, cards: [] };
  await ensureAccruals(tenantId, emp, year, startMonth, policy, db, on);
  const cards: BalanceCard[] = [];
  for (const { rules, type } of policy.items) {
    const reason = eligibility(emp, rules, on);
    const base = { leaveTypeId: type.id, code: type.code, name: type.name, colour: type.colour, category: type.category, isPaid: type.isPaid, rules, eligible: !reason, ineligibleReason: reason, perEventDays: rules.perEventDays, nextExpiry: null, quota: null, next: null };
    if (type.category === "COMP_OFF") {
      const co = await compOffNumbers(db, tenantId, emp.id, type.id, on);
      cards.push({ ...base, tracksBalance: true, kind: "compoff", numbers: null, available: co.available, pending: co.pending, used: 0, nextExpiry: co.nextExpiry });
    } else if (type.category === "OPTIONAL_HOLIDAY") {
      const picks = await optionalPicks(db, tenantId, emp.id, type.id, year);
      const quota = rules.optionalQuota ?? 2;
      cards.push({ ...base, tracksBalance: true, kind: "optional", numbers: null, available: Math.max(0, quota - picks), pending: 0, used: picks, quota });
    } else if (!tracksBalance(type.category, rules)) {
      const used = await db.leaveRequestDay.aggregate({ where: { tenantId, employeeId: emp.id, leaveTypeId: type.id, leaveYear: year, status: "ACTIVE", approved: true }, _sum: { countedDays: true } });
      const pend = await pendingDays(db, tenantId, emp.id, type.id, year);
      cards.push({ ...base, tracksBalance: false, kind: type.isPaid ? "per-event" : "unpaid", numbers: null, available: null, pending: pend, used: num(used._sum.countedDays) });
    } else {
      const b = await rebuildBalance(db, tenantId, emp.id, type.id, year);
      const next = rules.accrualMethod === "PER_DAYS_WORKED"
        ? (b.accrued > 0 || (emp.dateOfJoining && serviceDays(emp.dateOfJoining, on) * 0.82 >= (rules.minDaysWorkedBeforeAccrual ?? 0)) ? { date: addDays(startOfMonth(addDays(startOfMonth(on), 32)), -1), days: Math.round(((rules.accrualDays || 1) * 22 / (rules.perDaysWorked || 20)) * 2) / 2 } : null)
        : nextScheduledCredit(rules, emp.dateOfJoining, year, startMonth, on);
      if (next) await db.leaveBalance.update({ where: { tenantId_employeeId_leaveTypeId_leaveYear: { tenantId, employeeId: emp.id, leaveTypeId: type.id, leaveYear: year } }, data: { nextAccrualDate: fromISO(next.date), nextAccrualDays: next.days } });
      cards.push({ ...base, tracksBalance: true, kind: "balance", numbers: b, available: b.available, pending: b.pending, used: b.used, next });
    }
  }
  return { policy, cards };
}

/** The balance a request is checked against, by type. null = not tracked. */
export async function availableFor(tenantId: string, emp: EmployeeFacts, typeId: string, year: number, startMonth: number, db: Db = prisma) {
  const { cards, policy } = await balancesFor(tenantId, emp, year, startMonth, db);
  return { card: cards.find((c) => c.leaveTypeId === typeId) ?? null, policy };
}

// ─── Service API ────────────────────────────────────────────────────────────

export async function getBalances(ctx: AppContext, input: { employeeId?: string; year?: number } = {}): Promise<Result<{ employee: { id: string; name: string; code: string }; year: number; policyName: string | null; cards: BalanceCard[] }>> {
  const employeeId = input.employeeId ?? ctx.actor.employeeId;
  if (!employeeId) return fail(403, "Your login isn't linked to an employee record, so there's no leave balance to show.");
  if (!canViewLeaveOf(ctx, employeeId)) return fail(403, "You can only see leave for yourself and your team.");
  const emp = await employeeFacts(ctx.tenant.id, employeeId);
  if (!emp) return fail(404, "We couldn't find that employee.");
  const year = input.year ?? currentLeaveYear(ctx);
  const { policy, cards } = await balancesFor(ctx.tenant.id, emp, year, ctx.tenant.leaveYearStartMonth);
  return ok({ employee: { id: emp.id, name: emp.fullName, code: emp.code }, year, policyName: policy?.policyName ?? null, cards });
}

export type LedgerRow = { id: string; date: ISODate; type: string; typeName: string; entryType: string; days: number; reason: string | null; sourceType: string; sourceId: string | null; createdAt: string };

export async function getLedger(ctx: AppContext, input: { employeeId?: string; year?: number; leaveTypeId?: string } = {}): Promise<Result<{ rows: LedgerRow[] }>> {
  const employeeId = input.employeeId ?? ctx.actor.employeeId;
  if (!employeeId) return fail(403, "Your login isn't linked to an employee record.");
  if (!canViewLeaveOf(ctx, employeeId)) return fail(403, "You can only see leave for yourself and your team.");
  const year = input.year ?? currentLeaveYear(ctx);
  const rows = await prisma.leaveLedgerEntry.findMany({
    where: { tenantId: ctx.tenant.id, employeeId, leaveYear: year, ...(input.leaveTypeId ? { leaveTypeId: input.leaveTypeId } : {}) },
    include: { leaveType: { select: { code: true, name: true } } }, orderBy: [{ effectiveDate: "desc" }, { createdAt: "desc" }],
  });
  return ok({ rows: rows.map((r) => ({ id: r.id, date: toISO(r.effectiveDate), type: r.leaveType.code, typeName: r.leaveType.name, entryType: r.entryType, days: num(r.days), reason: r.reason, sourceType: r.sourceType, sourceId: r.sourceId, createdAt: r.createdAt.toISOString() })) });
}

/** Rebuild every cached balance touched by a set of request days. */
export async function rebuildFor(db: Db, tenantId: string, employeeId: string, pairs: { leaveTypeId: string; leaveYear: number }[]) {
  const seen = new Set<string>();
  for (const p of pairs) {
    const k = `${p.leaveTypeId}:${p.leaveYear}`;
    if (seen.has(k)) continue;
    seen.add(k);
    await rebuildBalance(db, tenantId, employeeId, p.leaveTypeId, p.leaveYear);
  }
}

export function yearOf(ctx: { tenant: { leaveYearStartMonth: number } }, d: ISODate) {
  return leaveYearOf(d, ctx.tenant.leaveYearStartMonth);
}

export type { Prisma };
