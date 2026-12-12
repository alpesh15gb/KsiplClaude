// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { roundHalfUp } from './money';
import { pickVersion } from './rates/resolve';
import type { StatutoryRates } from './rates/types';

export interface BonusInput {
  /** Accounting year end date (for the rate version), e.g. 2027-03-31. */
  yearEnd?: string;
  /** Monthly bonus wages (Code wages). */
  monthlyBonusWages: number;
  minimumWageMonthly?: number;
  monthsWorked: number;
  daysWorked: number;
  /** 0.0833 to 0.20; default the company setting / statutory minimum. */
  bonusPct?: number;
  /** Exact monthly bonus wages, when wages changed during the year (overrides monthly x months). */
  monthlyWagesList?: number[];
}

export interface BonusResult {
  eligible: boolean;
  calcWage: number;
  pct: number;
  amount: number;
  reason?: string;
}

/** Statutory bonus (Code on Wages ch. IV): eligible if wages <= 21,000 and >= 30 days worked; on max(7,000, minimum wage); 8.33%-20%; min Rs 100. */
export function computeStatutoryBonus(rates: StatutoryRates, input: BonusInput): BonusResult {
  const b = pickVersion(rates.bonus, input.yearEnd ?? rates.bonus[rates.bonus.length - 1].effectiveFrom, 'bonus');
  const pct = Math.min(b.maxPct, Math.max(b.minPct, input.bonusPct ?? b.minPct));
  // With a month-wise list, eligibility is month-wise (rules Ch. 2, 3): months above the limit carry no bonus.
  const list = input.monthlyWagesList;
  const eligibleMonths = list ? list.filter((w) => w <= b.eligibilityWageMax) : null;
  const aboveLimit = eligibleMonths ? eligibleMonths.length === 0 : input.monthlyBonusWages > b.eligibilityWageMax;
  if (aboveLimit) return { eligible: false, calcWage: 0, pct, amount: 0, reason: `wages above ${b.eligibilityWageMax}` };
  if (input.daysWorked < b.minDaysWorked) return { eligible: false, calcWage: 0, pct, amount: 0, reason: `fewer than ${b.minDaysWorked} days worked` };
  const ceiling = Math.max(b.calcWageCeiling, input.minimumWageMonthly ?? 0);
  const calcWage = Math.min(input.monthlyBonusWages, ceiling);
  const base = eligibleMonths ? eligibleMonths.reduce((a, w) => a + Math.min(w, ceiling), 0) : calcWage * input.monthsWorked;
  return { eligible: true, calcWage, pct, amount: Math.max(roundHalfUp(base * pct), b.minAmount) };
}
