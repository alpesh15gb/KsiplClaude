// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { ageOn, fyMonthIndex, monthEnd, parseMonth } from '../dates';
import { roundHalfUp, roundToTen } from '../money';
import { pickVersion } from '../rates/resolve';
import type { IncomeTaxParams, StatutoryRates, TaxSlab } from '../rates/types';
import type { TaxBreakup, TaxInputs, TaxRegime, TdsResult } from '../types';

/** Art. 276(2) of the Constitution: professional tax cannot exceed 2,500 a year. */
const PT_CONSTITUTIONAL_CAP = 2500;

/**
 * Age for the old-regime slab bands. Senior status applies if the age is reached
 * "at any time during the tax year", so age is taken on the last day of the tax year (31 March).
 */
export function taxAge(dob: string, month: string): number {
  const { y, m } = parseMonth(month);
  const endYear = m >= 4 ? y + 1 : y;
  return ageOn(dob, `${endYear}-03-31`);
}

export function progressiveTax(slabs: TaxSlab[], income: number): number {
  let tax = 0;
  for (const s of slabs) {
    if (income > s.min) {
      const top = s.max == null ? income : Math.min(income, s.max);
      tax += (top - s.min) * s.rate;
    }
  }
  return tax;
}

function oldSlabs(it: IncomeTaxParams, age: number): TaxSlab[] {
  const b = it.oldRegime.slabsByAge;
  return age < 60 ? b.below60 : age < 80 ? b.age60to80 : b.age80plus;
}

function slabTax(it: IncomeTaxParams, regime: TaxRegime, ti: number, age: number): number {
  return progressiveTax(regime === 'new' ? it.newRegime.slabs : oldSlabs(it, age), ti);
}

/**
 * Annual tax on total income: slab tax, rebate (s.156, with new-regime marginal relief),
 * surcharge with marginal relief at each threshold, 4% cess, rounded to the nearest Rs 10 (s.516).
 */
export function annualTax(it: IncomeTaxParams, regime: TaxRegime, ti: number, age = 30): { tax: number; breakup: TaxBreakup } {
  const r = regime === 'new' ? it.newRegime : it.oldRegime;
  const before = slabTax(it, regime, ti, age);
  let tax = before;
  if (ti <= r.rebate.maxIncome) tax = Math.max(0, tax - Math.min(tax, r.rebate.maxRebate));
  else if (r.rebate.marginalRelief) tax = Math.min(tax, ti - r.rebate.maxIncome);
  const rebate = before - tax;
  let sc = 0;
  for (const s of r.surcharge) {
    if (ti > s.min && (s.max == null || ti <= s.max)) {
      sc = tax * s.rate;
      const baseAtT = slabTax(it, regime, s.min, age);
      const prevRate = r.surcharge.find((s2) => s2.max === s.min)?.rate ?? 0;
      const limit = baseAtT * (1 + prevRate) + (ti - s.min);
      if (tax + sc > limit) sc = Math.max(0, limit - tax);
    }
  }
  const cess = (tax + sc) * it.cess;
  return {
    tax: roundToTen(tax + sc + cess),
    breakup: {
      taxBeforeRebate: roundHalfUp(before, 2),
      rebate: roundHalfUp(rebate, 2),
      taxAfterRebate: roundHalfUp(tax, 2),
      surcharge: roundHalfUp(sc, 2),
      cess: roundHalfUp(cess, 2),
    },
  };
}

export function hraExemption(it: IncomeTaxParams, hra: number, basicDa: number, rent: number, metro: boolean): number {
  const pct = metro ? it.hra.metroPct : it.hra.nonMetroPct;
  return Math.max(0, Math.min(hra, Math.max(0, rent - it.hra.rentExcessPct * basicDa), pct * basicDa));
}

export function isMetroCity(it: IncomeTaxParams, city?: string): boolean {
  if (!city) return false;
  const c = city.trim().toLowerCase();
  const alias: Record<string, string> = { bangalore: 'bengaluru', bombay: 'mumbai', madras: 'chennai', calcutta: 'kolkata', 'new delhi': 'delhi', poona: 'pune' };
  const n = alias[c] ?? c;
  return it.hra.metroCities.some((m) => m.toLowerCase() === n);
}

export interface TaxableIncomeResult {
  grossSalary: number;
  taxableIncome: number;
  exemptions: Record<string, number>;
  deductions: Record<string, number>;
}

/** Annual taxable income from projected salary and declarations (rules Chapter 7, 4.2). */
export function taxableIncome(it: IncomeTaxParams, regime: TaxRegime, t: TaxInputs, projectedGross: number): TaxableIncomeResult {
  const gross = projectedGross + (t.prevEmployerTaxableSalary ?? 0) + (t.perquisites ?? 0);
  const other = t.otherIncome ?? 0;
  const exemptions: Record<string, number> = {};
  const deductions: Record<string, number> = {};
  if (regime === 'new') {
    deductions.standardDeduction = Math.min(it.newRegime.standardDeduction, gross);
    const nps = Math.min(t.employerNpsAnnual ?? 0, it.newRegime.employerNpsPctCap * (t.annualBasicDa ?? 0));
    if (nps) deductions.employerNps = nps;
    const ti = Math.max(0, gross + other - deductions.standardDeduction - nps);
    return { grossSalary: gross, taxableIncome: roundToTen(ti), exemptions, deductions };
  }
  const dl = it.deductionLimits;
  if (t.annualRentPaid) {
    exemptions.hra = hraExemption(it, t.annualHra ?? 0, t.annualBasicDa ?? 0, t.annualRentPaid, !!t.metro);
  }
  deductions.standardDeduction = Math.min(it.oldRegime.standardDeduction, gross);
  // PT paid here and at a previous employer (rules 4.2 STEP 4); Art. 276(2) caps PT at 2,500 a year.
  const ptPaid = (t.annualProfessionalTax ?? 0) + (t.prevEmployerPt ?? 0);
  if (ptPaid) deductions.professionalTax = Math.min(ptPaid, PT_CONSTITUTIONAL_CAP);
  if (t.homeLoanInterestSelfOccupied) deductions.homeLoanInterest = Math.min(t.homeLoanInterestSelfOccupied, dl.homeLoanInterestSelfOccupied);
  if (t.sec123_80c) deductions.s123 = Math.min(t.sec123_80c, dl.s123_80c);
  if (t.sec124_3_nps) deductions.s124_3 = Math.min(t.sec124_3_nps, dl.s124_3_80ccd1b);
  if (t.sec126_80d) deductions.s126 = t.sec126_80d;
  const nps = Math.min(t.employerNpsAnnual ?? 0, it.oldRegime.employerNpsPctCap * (t.annualBasicDa ?? 0));
  if (nps) deductions.employerNps = nps;
  if (t.otherDeductions) deductions.other = t.otherDeductions;
  const totalEx = Object.values(exemptions).reduce((a, b) => a + b, 0);
  const totalDed = Object.values(deductions).reduce((a, b) => a + b, 0);
  return { grossSalary: gross, taxableIncome: roundToTen(Math.max(0, gross + other - totalEx - totalDed)), exemptions, deductions };
}

export interface TdsInput {
  month: string;
  dob: string;
  regime: TaxRegime;
  hasPan?: boolean;
  /** Regular taxable pay of this month (gross minus one-offs and arrears). */
  regularThisMonth: number;
  /** Recurring monthly taxable pay expected for each future month. */
  recurringMonthly: number;
  /** One-time taxable pay this month (bonus, arrears, leave encashment taxable part). */
  oneOffsThisMonth: number;
  tax: TaxInputs;
  /** Months after this one in the tax year (default: to March). Pass 0 in an exit month. */
  futureMonths?: number;
}

/**
 * Monthly TDS by the average-rate method (s.392; rules Chapter 7, 4.2):
 * projected annual income = YTD + this month + future months at the current rate (+ previous employer);
 * one-offs are taxed fully in the month paid:
 *   monthly = (tax_without_oneoffs - TDS_already) / remaining_months_incl_this + (tax_with - tax_without)
 * No PAN: at least 20% of this month's taxable pay.
 */
export function computeTds(rates: StatutoryRates, input: TdsInput): TdsResult {
  const it = pickVersion(rates.incomeTax, monthEnd(input.month), 'income tax');
  const idx = fyMonthIndex(input.month);
  // An explicit futureMonths on the call (0 in an exit month) wins over the declared TaxInputs value.
  const remainingAfter = input.futureMonths ?? input.tax.futureMonths ?? 12 - idx;
  const t = input.tax;
  const projected =
    (t.ytdTaxableGross ?? 0) + input.regularThisMonth + input.recurringMonthly * remainingAfter + (t.projectedOneOffs ?? 0);
  const age = taxAge(input.dob, input.month);
  const withOne = taxableIncome(it, input.regime, t, projected + input.oneOffsThisMonth);
  const without = taxableIncome(it, input.regime, t, projected);
  const taxWith = annualTax(it, input.regime, withOne.taxableIncome, age);
  const taxWithout = annualTax(it, input.regime, without.taxableIncome, age);
  const deducted = (t.tdsDeductedToDate ?? 0) + (t.prevEmployerTds ?? 0);
  const monthly = (taxWithout.tax - deducted) / (remainingAfter + 1) + (taxWith.tax - taxWithout.tax);
  let tds = Math.max(0, roundHalfUp(monthly));
  if (input.hasPan === false) tds = Math.max(tds, roundHalfUp(it.noPanRate * (input.regularThisMonth + input.oneOffsThisMonth)));
  return {
    regime: input.regime,
    projectedAnnualGross: roundHalfUp(withOne.grossSalary, 2),
    annualTaxableIncome: withOne.taxableIncome,
    annualTax: taxWith.tax,
    annualTaxWithoutOneOffs: taxWithout.tax,
    taxBreakup: taxWith.breakup,
    monthlyTds: tds,
    remainingMonthsIncludingThis: remainingAfter + 1,
    exemptions: withOne.exemptions,
    deductions: withOne.deductions,
  };
}

export interface RegimeComparison {
  newRegime: { taxableIncome: number; tax: number };
  oldRegime: { taxableIncome: number; tax: number };
  better: TaxRegime;
  saving: number;
}

/** Old vs new for the employee tax view ("You save Rs X with New"). Ties favour the new (default) regime. */
export function compareRegimes(rates: StatutoryRates, month: string, dob: string, projectedAnnualGross: number, tax: TaxInputs): RegimeComparison {
  const it = pickVersion(rates.incomeTax, monthEnd(month), 'income tax');
  const age = taxAge(dob, month);
  const n = taxableIncome(it, 'new', tax, projectedAnnualGross);
  const o = taxableIncome(it, 'old', tax, projectedAnnualGross);
  const nt = annualTax(it, 'new', n.taxableIncome, age).tax;
  const ot = annualTax(it, 'old', o.taxableIncome, age).tax;
  return {
    newRegime: { taxableIncome: n.taxableIncome, tax: nt },
    oldRegime: { taxableIncome: o.taxableIncome, tax: ot },
    better: ot < nt ? 'old' : 'new',
    saving: Math.abs(nt - ot),
  };
}

/** Months left in the tax year after `month` (0 in March). */
export function monthsLeftInTaxYear(month: string): number {
  return 12 - fyMonthIndex(month);
}

/** Tax year start year of a month (April-March). */
export function taxYearStart(month: string): number {
  const { y, m } = parseMonth(month);
  return m >= 4 ? y : y - 1;
}
