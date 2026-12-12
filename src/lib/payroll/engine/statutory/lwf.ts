// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { monthEnd, parseMonth } from '../dates';
import { roundHalfUp } from '../money';
import { normaliseState, tryPickVersion } from '../rates/resolve';
import type { LwfShare, StatutoryRates } from '../rates/types';
import type { EmployeeProfile, LwfResult } from '../types';
import { findSlab } from './pt';

function share(s: LwfShare, gross: number, ee: number): number {
  switch (s.type) {
    case 'fixed':
      return s.amount;
    case 'percent':
      return Math.min(roundHalfUp(s.rate * gross, 2), s.cap);
    case 'multiple_of_employee':
      return Math.min(ee * s.multiplier, s.cap);
    case 'slab':
      return findSlab(s.slabs, gross)?.amount ?? 0;
    default:
      return 0;
  }
}

/** Labour Welfare Fund for one employee-month: only in the state's deduction months (rules Chapter 6). */
export function computeLwf(
  rates: StatutoryRates,
  input: { month: string; employee: EmployeeProfile; state: string; gross: number },
): LwfResult {
  const state = normaliseState(rates, input.state);
  const { m } = parseMonth(input.month);
  const st = tryPickVersion(rates.lwf[state], monthEnd(input.month));
  if (!st || input.employee.lwfExempt || !st.deductionMonths.includes(m)) return { state, ee: 0, er: 0, unconfirmed: !!st?.unconfirmed };
  if (st.maxMonthlyWage != null && input.gross > st.maxMonthlyWage) return { state, ee: 0, er: 0, unconfirmed: !!st.unconfirmed };
  const ee = share(st.employee, input.gross, 0);
  const er = share(st.employer, input.gross, ee);
  return { state, ee, er, unconfirmed: !!st.unconfirmed };
}
