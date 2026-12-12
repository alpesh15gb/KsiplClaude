// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { serviceYmd } from './dates';
import { roundHalfUp } from './money';
import { pickVersion, tryPickVersion } from './rates/resolve';
import type { StatutoryRates } from './rates/types';

export interface GratuityInput {
  doj: string;
  lwd: string;
  /** Last drawn Labour Code wages, monthly rate (not prorated). */
  lastDrawnLcWages: number;
  fixedTerm?: boolean;
  reason?: 'resignation' | 'termination' | 'retirement' | 'superannuation' | 'death' | 'disablement' | 'retrenchment' | 'end_of_contract' | string;
  /** Manual override of eligibility (e.g. a court's 4 years 240 days view). */
  eligibleOverride?: boolean;
}

export interface GratuityResult {
  service: { years: number; months: number; days: number };
  completedYearsCounted: number;
  eligible: boolean;
  amount: number;
  taxExempt: number;
  taxable: number;
  formula: string;
}

/** Gratuity (SS Code ch. V): 15/26 x last LC wages x completed years (part year over 6 months = 1), capped at Rs 20 lakh. */
export function computeGratuity(rates: StatutoryRates, input: GratuityInput): GratuityResult {
  const g = pickVersion(rates.gratuity, input.lwd, 'gratuity');
  const it = tryPickVersion(rates.incomeTax, input.lwd) ?? rates.incomeTax[rates.incomeTax.length - 1];
  const s = serviceYmd(input.doj, input.lwd);
  const minYears = input.fixedTerm ? g.minYearsFixedTerm : g.minYears;
  const eligible = input.eligibleOverride ?? (s.years >= minYears || (input.reason != null && g.noMinimumFor.includes(input.reason)));
  const counted = s.years + (s.months > g.roundingMonths || (s.months === g.roundingMonths && s.days > 0) ? 1 : 0);
  if (!eligible) return { service: s, completedYearsCounted: counted, eligible: false, amount: 0, taxExempt: 0, taxable: 0, formula: `service ${s.years}y ${s.months}m below ${minYears} years` };
  const amount = Math.min(roundHalfUp((g.daysPerYear / g.divisor) * input.lastDrawnLcWages * counted), g.ceiling);
  const exempt = Math.min(amount, it?.exemptions.gratuityMax ?? g.ceiling);
  return {
    service: s,
    completedYearsCounted: counted,
    eligible: true,
    amount,
    taxExempt: exempt,
    taxable: amount - exempt,
    formula: `${g.daysPerYear}/${g.divisor} x ${input.lastDrawnLcWages} x ${counted} years (cap ${g.ceiling})`,
  };
}
