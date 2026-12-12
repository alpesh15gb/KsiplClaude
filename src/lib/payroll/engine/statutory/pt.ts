// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { monthEnd, parseMonth, halfYearOf } from '../dates';
import { roundHalfUp } from '../money';
import { normaliseState, tryPickVersion } from '../rates/resolve';
import type { PtSlab, PtStateParams, StatutoryRates } from '../rates/types';
import type { CompanySettings } from '../settings';
import type { EmployeeProfile, PtInputs, PtResult } from '../types';

/**
 * Slab lookup. Slabs are ordered by `min`; the last slab whose min is at or below the amount
 * applies. This treats the 1-paisa gaps in the tables (24,999.99 / 25,000) safely.
 */
export function findSlab<T extends { min: number; max: number | null }>(slabs: T[], amount: number): T | undefined {
  let found: T | undefined;
  for (const s of [...slabs].sort((a, b) => a.min - b.min)) {
    if (amount >= s.min || (found === undefined && amount < s.min && s.min <= 0.01)) found = s;
  }
  if (found && found.max != null && amount > found.max) {
    // amount sits above the top of a capped table: no slab
    const higher = slabs.some((s) => s.min > found!.min);
    if (!higher) return undefined;
  }
  return found;
}

export interface PtInput {
  month: string;
  employee: EmployeeProfile;
  state: string;
  /** Gross earned in the month on PT-gross components (after LOP, incl. OT, arrears, one-offs). */
  gross: number;
  inputs?: PtInputs;
  /** Annual tax projected for the year (Punjab income-tax payee test), when known. */
  annualIncomeTax?: number;
}

function stateParams(rates: StatutoryRates, state: string, date: string): PtStateParams | undefined {
  return tryPickVersion(rates.professionalTax[state], date);
}

/** Professional tax for one employee-month (rules Chapter 5; B1 step 8). */
export function computePt(rates: StatutoryRates, settings: CompanySettings, input: PtInput): PtResult {
  const state = normaliseState(rates, input.state);
  const { m } = parseMonth(input.month);
  const none = (note: string, unconfirmed = false): PtResult => ({ state, amount: 0, period: 'none', basis: 0, unconfirmed, note });
  if (input.employee.ptExempt) return none('employee exempt');
  if (rates.noPtStates.includes(state)) return none('no PT on salaried employees in this state');
  const st = stateParams(rates, state, monthEnd(input.month));
  if (!st) return none('no PT table for this state');
  const inp = input.inputs ?? {};
  let slabs: PtSlab[] = st.slabs;
  if (input.employee.gender === 'F' && st.femaleSlabs) slabs = st.femaleSlabs;
  if (st.onlyIncomeTaxPayees) {
    const payee = inp.incomeTaxPayee ?? (input.annualIncomeTax == null ? true : input.annualIncomeTax > 0);
    if (!payee) return { ...none('not an income-tax payee'), period: st.period, unconfirmed: !!st.unconfirmed };
  }
  const months = settings.ptDeductionMonths[state] ?? st.deductionMonths;
  let amount = 0;
  let basis = input.gross;
  let note: string | undefined;
  if (st.period === 'monthly') {
    const s = findSlab(slabs, input.gross);
    amount = s ? (m === 2 && s.februaryAmount != null ? s.februaryAmount : s.amount) : 0;
  } else if (st.period === 'half_yearly') {
    basis = inp.halfYearGross ?? input.gross * 6;
    if (inp.halfYearGross == null) note = 'half-year gross estimated as 6 x this month';
    const s = findSlab(slabs, basis);
    const full = s ? s.amount : 0;
    const hy = halfYearOf(input.month);
    const lastMonth = Number(hy.end.slice(5, 7));
    if (settings.ptHalfYearlyMode === 'monthly_sixth') {
      const sixth = roundHalfUp(full / 6);
      amount = m === lastMonth && inp.ptDeductedYtd != null ? Math.max(0, full - (inp.ptDeductedYtd ?? 0)) : sixth;
      if (m === lastMonth && inp.ptDeductedYtd != null) note = 'true-up in the last month of the half-year (ptDeductedYtd read as deducted this half-year)';
    } else {
      amount = (months ?? [9, 3]).includes(m) ? full : 0;
    }
  } else if (st.period === 'annual') {
    basis = inp.annualGrossProjected ?? input.gross * 12;
    if (inp.annualGrossProjected == null) note = 'annual gross estimated as 12 x this month';
    const s = findSlab(slabs, basis);
    if (s) {
      if (months && months.length) amount = months.includes(m) ? roundHalfUp(s.amount / months.length) : 0;
      else if (m === 3 && s.lastMonthAmount != null) amount = s.lastMonthAmount;
      else if (m === 3 && inp.ptDeductedYtd != null) amount = Math.max(0, s.amount - inp.ptDeductedYtd);
      else {
        const instalment = s.monthlyInstalment ?? roundHalfUp(s.amount / 12);
        // March without YTD: balance after 11 instalments, so the year totals the annual amount (rules ch.5 s.3).
        amount = m === 3 ? Math.max(0, s.amount - 11 * instalment) : instalment;
      }
    }
  }
  if (st.annualCap != null && inp.ptDeductedYtd != null) amount = Math.max(0, Math.min(amount, st.annualCap - inp.ptDeductedYtd));
  return { state, amount, period: st.period, basis, unconfirmed: !!st.unconfirmed, note };
}

/** The PT tables available, with their status, for a settings/coverage screen. */
export function ptCoverage(rates: StatutoryRates, date: string): Array<{ state: string; name?: string; levied: boolean; period?: string; unconfirmed?: boolean }> {
  const out: Array<{ state: string; name?: string; levied: boolean; period?: string; unconfirmed?: boolean }> = [];
  for (const code of Object.keys(rates.professionalTax)) {
    const v = tryPickVersion(rates.professionalTax[code], date);
    if (v) out.push({ state: code, name: v.name, levied: true, period: v.period, unconfirmed: v.unconfirmed });
  }
  for (const code of rates.noPtStates) out.push({ state: code, levied: false });
  return out.sort((a, b) => a.state.localeCompare(b.state));
}
