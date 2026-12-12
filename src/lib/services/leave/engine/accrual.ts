// Accrual maths (spec §6.2, §6.3). Pure: callers post the results as ACCRUAL ledger entries
// with a dedupe key so a re-run never double-credits.
import { addMonths, diffDays, floorHalf, leaveYearRange, type ISODate } from "./dates";
import type { PolicyRules } from "./types";

export type AccrualCredit = { date: ISODate; days: number; key: string; note: string };

/** Months of the leave year from the joining month; joining on or before the 15th counts that month. */
export function monthsRemaining(joinDate: ISODate, yearStart: ISODate, yearEnd: ISODate): number {
  if (joinDate <= yearStart) return 12;
  if (joinDate > yearEnd) return 0;
  const [sy, sm] = yearStart.split("-").map(Number);
  const [jy, jm, jd] = joinDate.split("-").map(Number);
  const monthIndex = (jy - sy) * 12 + (jm - sm); // 0-based month within the leave year
  return Math.max(0, 12 - monthIndex - (jd > 15 ? 1 : 0));
}

/** Upfront yearly credit, pro-rated for joiners and rounded down to 0.5. */
export function upfrontCredit(annualDays: number, joinDate: ISODate | null, year: number, startMonth: number, proRata: boolean): number {
  const { start, end } = leaveYearRange(year, startMonth);
  if (!joinDate || !proRata || joinDate <= start) return annualDays;
  return floorHalf((annualDays * monthsRemaining(joinDate, start, end)) / 12);
}

/**
 * Credits due by `asOf` for MONTHLY / QUARTERLY / YEARLY_UPFRONT items in a leave year.
 * PER_DAYS_WORKED is handled by elCredit() because it needs attendance.
 */
export function scheduledCredits(rules: PolicyRules, typeCode: string, joinDate: ISODate | null, year: number, startMonth: number, asOf: ISODate): AccrualCredit[] {
  const { start, end } = leaveYearRange(year, startMonth);
  const out: AccrualCredit[] = [];
  if (rules.accrualMethod === "YEARLY_UPFRONT") {
    const credit = upfrontCredit(rules.accrualDays, joinDate, year, startMonth, rules.proRataJoiners);
    const on = joinDate && joinDate > start ? joinDate : start;
    if (credit > 0 && on <= asOf && on <= end) out.push({ date: on, days: credit, key: `${typeCode}:${year}:Y`, note: joinDate && joinDate > start && rules.proRataJoiners ? "Yearly credit, pro-rated from joining" : "Yearly credit" });
  } else if (rules.accrualMethod === "MONTHLY" || rules.accrualMethod === "QUARTERLY") {
    const step = rules.accrualMethod === "MONTHLY" ? 1 : 3;
    for (let i = 0; i < 12; i += step) {
      const on = addMonths(start, i);
      if (on > asOf) break;
      const periodEnd = addMonths(on, step);
      if (joinDate && joinDate >= periodEnd) continue; // joined after this period
      out.push({ date: on, days: rules.accrualDays, key: `${typeCode}:${year}:M${i + 1}`, note: rules.accrualMethod === "MONTHLY" ? "Monthly credit" : "Quarterly credit" });
    }
  }
  return out;
}

/** The next scheduled credit after `asOf` (for "Accrues next 1 on 1 Jan"). */
export function nextScheduledCredit(rules: PolicyRules, joinDate: ISODate | null, year: number, startMonth: number, asOf: ISODate): { date: ISODate; days: number } | null {
  const { start } = leaveYearRange(year, startMonth);
  if (rules.accrualMethod === "YEARLY_UPFRONT") {
    const nextStart = leaveYearRange(year + 1, startMonth).start;
    return rules.accrualDays > 0 ? { date: nextStart, days: rules.accrualDays } : null;
  }
  if (rules.accrualMethod === "MONTHLY" || rules.accrualMethod === "QUARTERLY") {
    const step = rules.accrualMethod === "MONTHLY" ? 1 : 3;
    for (let i = 0; i <= 12; i += step) {
      const on = addMonths(start, i);
      if (on > asOf && (!joinDate || on >= joinDate)) return { date: on, days: rules.accrualDays };
    }
  }
  return null;
}

/**
 * Earned leave per days worked (OSH Code: 1 day per 20 days worked, once 180 days are worked
 * in the leave year). Returns the total credit earned so far this year, capped so the balance
 * never passes maxBalance.
 */
export function elCredit(daysWorked: number, rules: Pick<PolicyRules, "accrualDays" | "perDaysWorked" | "minDaysWorkedBeforeAccrual">): number {
  const per = rules.perDaysWorked ?? 20;
  const threshold = rules.minDaysWorkedBeforeAccrual ?? 0;
  if (daysWorked < threshold || per <= 0) return 0;
  return floorHalf(Math.floor(daysWorked / per) * (rules.accrualDays || 1));
}

/** Cap a new credit so the balance doesn't exceed maxBalance. */
export function capCredit(credit: number, currentBalance: number, maxBalance: number | null): number {
  if (maxBalance === null) return credit;
  return Math.max(0, Math.min(credit, maxBalance - currentBalance));
}

/** Days of service on a date (for minServiceDays). */
export function serviceDays(joinDate: ISODate | null, on: ISODate): number {
  return joinDate ? diffDays(joinDate, on) : 99_999;
}
