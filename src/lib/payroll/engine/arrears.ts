// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { buildCatalog } from './components';
import { monthEnd, monthStart } from './dates';
import { roundHalfUp } from './money';
import { resolveContext } from './monthly';
import { earnedComponents, periodDays } from './proration';
import { pickVersion } from './rates/resolve';
import { computeEsi } from './statutory/esi';
import { computePf } from './statutory/pf';
import type { ComponentRates, EmployeeProfile, EngineContext, SalarySegment } from './types';
import { labourCodeWages } from './wages';

export interface ArrearsMonthInput {
  month: string;
  lopDays?: number;
  employedDays?: number;
  /** Rates actually paid in that month, if different from `oldRates`. */
  oldRates?: ComponentRates;
  /** Revised rates for that month, if different from `newRates`. */
  newRates?: ComponentRates;
}

export interface ArrearsInput {
  employee: EmployeeProfile;
  oldRates: ComponentRates;
  newRates: ComponentRates;
  months: ArrearsMonthInput[];
  /**
   * Effective date of the revision. In the month that contains it the new rates apply from that day
   * (the month is split into segments, as in spec 9.4); months wholly before it carry no arrears.
   * Omit when the revision starts with the first listed month.
   */
  effectiveFrom?: string;
  /** Month in which arrears are paid (for the arrear ECR); informational. */
  paidInMonth?: string;
}

export interface ArrearsMonthResult {
  month: string;
  componentArrears: Record<string, number>;
  arrearEpfWages: number;
  arrearEpsWages: number;
  arrearEdliWages: number;
  eeShare: number;
  epsShare: number;
  erEpfShare: number;
  esiEe: number;
  esiEr: number;
}

export interface ArrearsResult {
  months: ArrearsMonthResult[];
  totalByComponent: Record<string, number>;
  totalArrears: number;
  pfEeOnArrears: number;
  pfEpsOnArrears: number;
  pfErEpfOnArrears: number;
  esiEeOnArrears: number;
  esiErOnArrears: number;
  paidInMonth?: string;
}

/**
 * Back-dated revision arrears (rules Chapter 1, section 3; spec 9.4): recompute each closed month
 * with the new rates and the original attendance; pay the difference per component. PF on arrears is
 * recomputed per original month (with that month's ceiling) and reported in the arrear ECR.
 * ESI differences are computed on the same basis (ESIC treatment of arrears is unconfirmed: rules Part D 5).
 */
export function computeArrears(input: ArrearsInput, ctx?: EngineContext): ArrearsResult {
  const { rates, settings } = resolveContext(ctx);
  const catalog = buildCatalog(rates, settings);
  const rows: ArrearsMonthResult[] = [];
  const tot: Record<string, number> = {};
  let ee = 0, eps = 0, er = 0, esiEe = 0, esiEr = 0;
  for (const mo of input.months) {
    const pd = periodDays(mo.month, input.employee, { lopDays: mo.lopDays ?? 0, employedDays: mo.employedDays }, settings);
    const capPct = pickVersion(rates.wageDefinition, monthEnd(mo.month), 'wage definition').exclusionCapPct;
    const oldR = mo.oldRates ?? input.oldRates;
    const newR = mo.newRates ?? input.newRates;
    const earn = (r: ComponentRates | SalarySegment[]) => earnedComponents(mo.month, r, pd, catalog).earned;
    const eff = input.effectiveFrom;
    const newSalary: ComponentRates | SalarySegment[] =
      !eff || eff <= monthStart(mo.month) ? newR : eff > monthEnd(mo.month) ? oldR : [{ rates: oldR }, { from: eff, rates: newR }];
    const eNew = earn(newSalary);
    const eOld = earn(oldR);
    const diff: Record<string, number> = {};
    for (const c of new Set([...Object.keys(newR), ...Object.keys(oldR)])) {
      diff[c] = (eNew[c] ?? 0) - (eOld[c] ?? 0);
      tot[c] = (tot[c] ?? 0) + diff[c];
    }
    const lcNew = labourCodeWages(eNew, catalog, settings, capPct);
    const lcOld = labourCodeWages(eOld, catalog, settings, capPct);
    const pfArgs = { month: mo.month, employee: input.employee, lopDays: pd.lopDays, paidDays: pd.paidDays };
    const pn = computePf(rates, settings, { ...pfArgs, lcWages: lcNew.wages });
    const po = computePf(rates, settings, { ...pfArgs, lcWages: lcOld.wages });
    const fullNew = labourCodeWages(newR, catalog, settings, capPct).wages;
    const fullOld = labourCodeWages(oldR, catalog, settings, capPct).wages;
    // ESI coverage stays as it was in the original month (decided by the old wages / period).
    const coveredBefore = computeEsi(rates, { month: mo.month, employee: input.employee, baseEarned: lcOld.wages, coverageWages: fullOld }).covered;
    const empForEsi = { ...input.employee, esiCovered: input.employee.esiCovered ?? coveredBefore };
    const base = (lc: number, gross: Record<string, number>) => (settings.esiWageBasis === 'gross' ? Object.values(gross).reduce((a, b) => a + b, 0) : lc);
    const en = computeEsi(rates, { month: mo.month, employee: empForEsi, baseEarned: base(lcNew.wages, eNew), coverageWages: fullNew });
    const eo = computeEsi(rates, { month: mo.month, employee: empForEsi, baseEarned: base(lcOld.wages, eOld), coverageWages: fullOld });
    const row: ArrearsMonthResult = {
      month: mo.month,
      componentArrears: diff,
      arrearEpfWages: pn.pfWages - po.pfWages,
      arrearEpsWages: pn.epsWages - po.epsWages,
      arrearEdliWages: pn.edliWages - po.edliWages,
      eeShare: pn.ee - po.ee,
      epsShare: pn.erEps - po.erEps,
      erEpfShare: pn.erEpf - po.erEpf,
      esiEe: en.ee - eo.ee,
      esiEr: en.er - eo.er,
    };
    ee += row.eeShare; eps += row.epsShare; er += row.erEpfShare; esiEe += row.esiEe; esiEr += row.esiEr;
    rows.push(row);
  }
  return {
    months: rows,
    totalByComponent: tot,
    totalArrears: roundHalfUp(Object.values(tot).reduce((a, b) => a + b, 0)),
    pfEeOnArrears: ee,
    pfEpsOnArrears: eps,
    pfErEpfOnArrears: er,
    esiEeOnArrears: esiEe,
    esiErOnArrears: esiEr,
    paidInMonth: input.paidInMonth,
  };
}
