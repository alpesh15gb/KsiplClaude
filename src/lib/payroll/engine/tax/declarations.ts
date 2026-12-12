// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Employee tax view helpers (spec 9.10; rules Chapter 7, 4.2 STEP 6 and "Payroll practice").
 *
 * - Form 124 declarations and proofs: declared amounts count until the proof cut-off, then only
 *   approved amounts (unproved items drop out and TDS is recomputed for the remaining months).
 * - A month-by-month TDS schedule for the rest of the tax year at the current salary.
 * - Regime change: recompute the remaining months under the other regime.
 *
 * Pure functions. Amounts are annual rupees unless the name says monthly.
 */
import { addMonths, fyMonthIndex, monthEnd } from '../dates';
import type { StatutoryRates } from '../rates/types';
import type { TaxInputs, TaxRegime, TdsResult } from '../types';
import { computeTds } from './tds';

/** Form 124 item codes, with the TaxInputs field each one feeds. */
export type DeclarationCode =
  /** Rent paid (HRA exemption, old regime). */
  | 'rent'
  /** s.123 (old 80C/80CCC/80CCD(1)): life insurance, PPF, ELSS, tuition, principal, employee PF, etc. */
  | 's123'
  /** s.124(3) (old 80CCD(1B)) own NPS. */
  | 's124_3'
  /** s.126 (old 80D) medical insurance, already limited per the s.126 caps. */
  | 's126'
  /** s.22 (old 24(b)) self-occupied home loan interest. */
  | 'home_loan_interest'
  /** s.129 (old 80E) education loan interest. */
  | 'education_loan'
  /** Any other Chapter VIII deduction, already limited. */
  | 'other';

export type ProofStatus = 'declared' | 'submitted' | 'approved' | 'partly_approved' | 'rejected';

export interface DeclarationItem {
  code: DeclarationCode;
  /** Amount declared at the start of the year (or on joining). */
  declared: number;
  /** Amount HR approved on proof. Used only when status is approved or partly_approved. */
  approved?: number;
  status?: ProofStatus;
}

export type DeclarationBasis = 'declared' | 'approved';

/** Amount of one item on a basis. Approved without an approved amount means the declared amount was approved in full. */
export function itemAmount(item: DeclarationItem, basis: DeclarationBasis): number {
  if (basis === 'declared') return Math.max(0, item.declared);
  if (item.status === 'approved') return Math.max(0, item.approved ?? item.declared);
  if (item.status === 'partly_approved') return Math.max(0, item.approved ?? 0);
  return 0;
}

/**
 * Basis in force for a payroll month: declared amounts until the proof cut-off, approved amounts
 * for any month that ends after it (spec 9.10: after the window closes, unproved items drop out).
 */
export function basisForMonth(month: string, proofCutoff?: string): DeclarationBasis {
  return proofCutoff && monthEnd(month) > proofCutoff ? 'approved' : 'declared';
}

/** TaxInputs with the declaration items applied on a basis. Items replace the matching fields of `base`. */
export function applyDeclarations(base: TaxInputs, items: DeclarationItem[] | undefined, basis: DeclarationBasis): TaxInputs {
  if (!items?.length) return { ...base };
  const sum = (codes: DeclarationCode[]) => items.filter((i) => codes.includes(i.code)).reduce((a, i) => a + itemAmount(i, basis), 0);
  const has = (codes: DeclarationCode[]) => items.some((i) => codes.includes(i.code));
  const out: TaxInputs = { ...base };
  if (has(['rent'])) out.annualRentPaid = sum(['rent']);
  if (has(['s123'])) out.sec123_80c = sum(['s123']);
  if (has(['s124_3'])) out.sec124_3_nps = sum(['s124_3']);
  if (has(['s126'])) out.sec126_80d = sum(['s126']);
  if (has(['home_loan_interest'])) out.homeLoanInterestSelfOccupied = sum(['home_loan_interest']);
  if (has(['education_loan', 'other'])) out.otherDeductions = sum(['education_loan', 'other']);
  return out;
}

export interface TaxProjectionInput {
  /** First month to project (the next payroll month). */
  fromMonth: string;
  dob: string;
  regime: TaxRegime;
  hasPan?: boolean;
  /** Current recurring monthly taxable salary (gross of taxable components). */
  monthlyTaxable: number;
  /** Taxable salary already paid this tax year by this employer before `fromMonth`. */
  ytdTaxableGross?: number;
  /** TDS already deducted by this employer before `fromMonth`. */
  tdsDeductedToDate?: number;
  /**
   * Fixed tax inputs: previous employer (Form 122), annual basic + DA, annual HRA, metro, PT,
   * employer NPS, other income. Fields covered by `declarations` are replaced by them.
   */
  base?: TaxInputs;
  declarations?: DeclarationItem[];
  /** Last day of the proof window (ISO date). Without it, declared amounts are used throughout. */
  proofCutoff?: string;
  /** Force one basis for every month (the Declared / Approved toggle of the tax view). */
  basis?: DeclarationBasis;
  /** One-time taxable pay scheduled by month (YYYY-MM to amount), taxed in the month paid. */
  oneOffs?: Record<string, number>;
  /** Last payroll month (default March of the tax year; the last working month for a leaver). */
  lastMonth?: string;
}

export interface TaxProjectionMonth {
  month: string;
  basis: DeclarationBasis;
  regular: number;
  oneOff: number;
  tds: number;
  annualTax: number;
  annualTaxableIncome: number;
}

export interface TaxProjection {
  regime: TaxRegime;
  months: TaxProjectionMonth[];
  /** The first month's full computation (projected income, exemptions, deductions, breakup). */
  current: TdsResult;
  /** Annual tax as computed in the last projected month (the year-end figure). */
  annualTax: number;
  annualTaxableIncome: number;
  tdsDeductedToDate: number;
  /** Sum of projected TDS over the remaining months. */
  tdsRemaining: number;
  /** Annual tax not covered by TDS here and at the previous employer (negative: over-deducted, held as credit). */
  shortfall: number;
}

/** Months from `from` to `to` inclusive, within one tax year. */
function monthRange(from: string, to: string): string[] {
  const out: string[] = [];
  let m = from;
  for (let i = 0; i < 12; i++) {
    out.push(m);
    if (m === to) break;
    m = addMonths(m, 1);
  }
  return out;
}

function marchOf(month: string): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return `${m >= 4 ? y + 1 : y}-03`;
}

/**
 * Month-by-month TDS for the rest of the tax year, simulating each payroll run in turn with
 * computeTds: YTD and TDS-to-date carry forward, scheduled one-offs are taxed in their month,
 * and the declaration basis switches to approved amounts after the proof cut-off.
 */
export function buildTaxProjection(rates: StatutoryRates, input: TaxProjectionInput): TaxProjection {
  const last = input.lastMonth ?? marchOf(input.fromMonth);
  if (marchOf(last) !== marchOf(input.fromMonth) || fyMonthIndex(last) < fyMonthIndex(input.fromMonth)) {
    throw new RangeError(`lastMonth ${last} is not in the tax year of ${input.fromMonth} or is before it`);
  }
  const months = monthRange(input.fromMonth, last);
  const oneOffs = input.oneOffs ?? {};
  let ytd = input.ytdTaxableGross ?? 0;
  let deducted = input.tdsDeductedToDate ?? 0;
  const rows: TaxProjectionMonth[] = [];
  let first: TdsResult | undefined;
  let lastResult: TdsResult | undefined;
  months.forEach((month, i) => {
    const basis = input.basis ?? basisForMonth(month, input.proofCutoff);
    const later = months.slice(i + 1);
    const tax: TaxInputs = {
      ...applyDeclarations(input.base ?? {}, input.declarations, basis),
      ytdTaxableGross: ytd,
      tdsDeductedToDate: deducted,
      futureMonths: later.length,
      projectedOneOffs: later.reduce((a, m) => a + (oneOffs[m] ?? 0), 0),
    };
    const oneOff = oneOffs[month] ?? 0;
    const r = computeTds(rates, {
      month,
      dob: input.dob,
      regime: input.regime,
      hasPan: input.hasPan,
      regularThisMonth: input.monthlyTaxable,
      recurringMonthly: input.monthlyTaxable,
      oneOffsThisMonth: oneOff,
      tax,
      futureMonths: later.length,
    });
    first ??= r;
    lastResult = r;
    rows.push({ month, basis, regular: input.monthlyTaxable, oneOff, tds: r.monthlyTds, annualTax: r.annualTax, annualTaxableIncome: r.annualTaxableIncome });
    ytd += input.monthlyTaxable + oneOff;
    deducted += r.monthlyTds;
  });
  const tdsRemaining = rows.reduce((a, r) => a + r.tds, 0);
  const annual = lastResult!.annualTax;
  const prevTds = input.base?.prevEmployerTds ?? 0;
  return {
    regime: input.regime,
    months: rows,
    current: first!,
    annualTax: annual,
    annualTaxableIncome: lastResult!.annualTaxableIncome,
    tdsDeductedToDate: input.tdsDeductedToDate ?? 0,
    tdsRemaining,
    shortfall: annual - (input.tdsDeductedToDate ?? 0) - prevTds - tdsRemaining,
  };
}

export interface RegimeChangeResult {
  allowed: boolean;
  /** Why the change is refused (after the lock date). */
  reason?: string;
  current: TaxProjection;
  proposed: TaxProjection;
  /** Annual tax saved by switching (negative: switching costs more). */
  annualSaving: number;
  /** Change in TDS over the remaining months. */
  remainingTdsChange: number;
}

/**
 * Regime change from the tax view (spec 9.5: allowed until a cut-off, default the last day of the
 * proof window; the change recomputes TDS for the remaining months). TDS already deducted under
 * the earlier regime stays as a credit in the recomputation.
 */
export function projectRegimeChange(
  rates: StatutoryRates,
  input: TaxProjectionInput,
  newRegime: TaxRegime,
  opts: { changeDate: string; lockDate?: string },
): RegimeChangeResult {
  const current = buildTaxProjection(rates, input);
  const proposed = buildTaxProjection(rates, { ...input, regime: newRegime });
  const lock = opts.lockDate ?? input.proofCutoff;
  const allowed = newRegime !== input.regime && (!lock || opts.changeDate <= lock);
  return {
    allowed,
    reason: newRegime === input.regime ? 'Same regime' : allowed ? undefined : `Regime is locked for the year after ${lock}`,
    current,
    proposed,
    annualSaving: current.annualTax - proposed.annualTax,
    remainingTdsChange: proposed.tdsRemaining - current.tdsRemaining,
  };
}
