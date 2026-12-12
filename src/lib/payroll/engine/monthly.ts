// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { buildCatalog, type ComponentCatalog } from './components';
import { fyMonthIndex, monthEnd, parseMonth } from './dates';
import { roundHalfUp, roundUpTo, sumRecord } from './money';
import { currentRates, earnedComponents, periodDays, stateForMonth } from './proration';
import { defaultRates } from './rates/default';
import { pickVersion } from './rates/resolve';
import type { StatutoryRates } from './rates/types';
import { resolveSettings, type CompanySettings } from './settings';
import { computeEsi, isEsiPeriodStart } from './statutory/esi';
import { computeLwf } from './statutory/lwf';
import { computePf } from './statutory/pf';
import { computePt } from './statutory/pt';
import { computeTds } from './tax/tds';
import type {
  EngineContext,
  MonthlyPayInput,
  MonthlyPayResult,
  OtherDeduction,
  PayLine,
  TdsResult,
  TraceEntry,
} from './types';
import { labourCodeWages } from './wages';
import { applyDeductionCap } from './deductions';

export interface ResolvedContext {
  rates: StatutoryRates;
  settings: CompanySettings;
}

export function resolveContext(ctx?: EngineContext): ResolvedContext {
  return { rates: ctx?.rates ?? defaultRates(), settings: resolveSettings(ctx?.settings) };
}

function normaliseDeductions(d: MonthlyPayInput['otherDeductions']): OtherDeduction[] {
  if (!d) return [];
  if (Array.isArray(d)) return d;
  return Object.entries(d).map(([code, amount]) => ({ code, amount }));
}

/** Overtime hourly rate = multiplier x Code wages (full month) / daily divisor / hours per day. */
export function overtimeRate(rates: StatutoryRates, settings: CompanySettings, month: string, lcWagesFullMonth: number): number {
  const ot = pickVersion(rates.overtime, monthEnd(month), 'overtime');
  return (ot.multiplier * lcWagesFullMonth) / settings.dailyRateDivisor / ot.hoursPerDay;
}

/**
 * Gross-to-net for one employee and one month (rules Part B1).
 * Pure: everything it needs is in the input and the context.
 */
export function computeMonthlyPay(input: MonthlyPayInput, ctx?: EngineContext): MonthlyPayResult {
  const { rates, settings } = resolveContext(ctx);
  const catalog = buildCatalog(rates, settings, input.componentOverrides as never);
  return computeMonthlyPayWith(input, rates, settings, catalog);
}

export function computeMonthlyPayWith(
  input: MonthlyPayInput,
  rates: StatutoryRates,
  settings: CompanySettings,
  catalog: ComponentCatalog,
): MonthlyPayResult {
  const { month, employee: emp } = input;
  parseMonth(month);
  const trace: TraceEntry[] = [];
  const flags: string[] = [];
  const capPct = pickVersion(rates.wageDefinition, monthEnd(month), 'wage definition').exclusionCapPct;

  // 1-3. Attendance and earned fixed components
  const pd = periodDays(month, emp, input.attendance, settings);
  const rateNow = currentRates(month, input.salary);
  const { earned, segments } = earnedComponents(month, input.salary, pd, catalog);
  if (segments.length > 1) trace.push({ item: 'revision', amount: 0, formula: 'mid-month revision: components prorated per segment', inputs: { segments } });

  // Variable inputs
  const v = input.variable ?? {};
  const otHours = v.overtimeHours ?? input.attendance?.overtimeHours ?? 0;
  const lcFull = labourCodeWages(rateNow, catalog, settings, capPct);
  if (otHours) {
    const rate = overtimeRate(rates, settings, month, lcFull.wages);
    earned.OT = (earned.OT ?? 0) + roundHalfUp(rate * otHours);
    trace.push({ item: 'OT', amount: earned.OT, formula: `2 x Code wages ${lcFull.wages} / ${settings.dailyRateDivisor} / 8 x ${otHours} h`, inputs: { rate } });
  }
  // LOP reversal: earlier months' LOP paid back, valued at the current rates and period divisor
  // (the input carries no original month). Credited under each prorated component's own code so the
  // 50% test sees the right class; like arrears, it stays out of this month's PF wages.
  const lopReversal: Record<string, number> = {};
  const revDays = input.attendance?.lopReversalDays ?? 0;
  if (revDays > 0) {
    for (const [code, amt] of Object.entries(rateNow)) {
      if (!catalog.prorates(code)) continue;
      const x = roundHalfUp((amt * revDays) / pd.periodDays);
      if (x) {
        lopReversal[code] = x;
        earned[code] = (earned[code] ?? 0) + x;
      }
    }
    trace.push({ item: 'LOP_REVERSAL', amount: sumRecord(lopReversal), formula: `rate x ${revDays} reversed LOP days / ${pd.periodDays}`, inputs: { lopReversal } });
  }
  for (const [code, amt] of Object.entries(v.oneOffEarnings ?? {})) earned[code] = (earned[code] ?? 0) + amt;
  for (const [code, amt] of Object.entries(v.arrears ?? {})) earned[code] = (earned[code] ?? 0) + amt;

  // 4. Gross (earnings that are part of gross)
  const grossParts = Object.entries(earned).filter(([c]) => catalog.get(c).partOfGross !== false);
  const gross = roundHalfUp(grossParts.reduce((a, [, x]) => a + x, 0));
  const ptGross = roundHalfUp(Object.entries(earned).filter(([c]) => catalog.get(c).ptGross !== false).reduce((a, [, x]) => a + x, 0));

  // 5. Labour Code wages
  const lc = labourCodeWages(earned, catalog, settings, capPct);
  trace.push({
    item: 'labour_code_wages',
    amount: lc.wages,
    formula: `included ${lc.included} + max(0, exclusions ${lc.exclusions} - ${capPct} x total ${lc.totalRemuneration}) = ${lc.wages}`,
  });
  let pfLc = lc.wages;
  const hasArrears = !!v.arrears && Object.keys(v.arrears).length > 0;
  const hasLopRev = Object.keys(lopReversal).length > 0;
  if (hasArrears || hasLopRev) {
    const noArr: Record<string, number> = {};
    for (const [c, x] of Object.entries(earned)) noArr[c] = x - (v.arrears?.[c] ?? 0) - (lopReversal[c] ?? 0);
    pfLc = labourCodeWages(noArr, catalog, settings, capPct).wages;
    if (hasArrears) flags.push('ARREARS_PF_IN_ORIGINAL_MONTHS');
    if (hasLopRev) flags.push('LOP_REVERSAL_PF_IN_ORIGINAL_MONTH');
  }

  // 6. PF
  const pf = computePf(rates, settings, { month, employee: emp, lcWages: pfLc, lopDays: pd.lopDays, paidDays: pd.paidDays, lcWagesFullRate: lcFull.wages });
  if (pf.coveredFrom) flags.push(`PF_NEWLY_COVERED_FROM_${pf.coveredFrom}`);
  if (pf.applicable)
    trace.push({
      item: 'PF',
      amount: pf.ee,
      formula: `12% x PF wages ${pf.pfWages} (option ${pf.option}; ceiling ${pf.ceilingSegments.map((s) => `${s.ceiling} for ${s.days}d`).join(', ')})`,
      rateVersion: pf.ceilingSegments.map((s) => s.from).join(','),
    });

  // 7. ESI
  const esiBase = settings.esiWageBasis === 'gross' ? gross : lc.wages;
  const esiCoverage = settings.esiWageBasis === 'gross' ? roundHalfUp(sumRecord(rateNow)) : lcFull.wages;
  const esi = computeEsi(rates, { month, employee: emp, baseEarned: esiBase, coverageWages: esiCoverage });

  // 10. TDS (computed before PT so Punjab's income-tax payee test can use it)
  let tds: TdsResult | null = null;
  if (input.tax) {
    const oneOffs = sumRecord(v.oneOffEarnings) + sumRecord(v.arrears) + sumRecord(lopReversal);
    const regular = gross - oneOffs;
    const recurring = sumRecord(rateNow);
    const leaving = !!emp.lwd && emp.lwd <= monthEnd(month);
    tds = computeTds(rates, {
      month,
      dob: emp.dob,
      regime: emp.taxRegime ?? settings.tdsDefaultRegime,
      hasPan: emp.hasPan,
      regularThisMonth: regular,
      recurringMonthly: recurring,
      oneOffsThisMonth: oneOffs,
      tax: input.tax,
      futureMonths: leaving ? 0 : undefined,
    });
  }

  // 8-9. PT and LWF by work state (month-end state unless the company picks most-days)
  const workState = stateForMonth(month, emp, settings.transferStateRule);
  const pt = computePt(rates, settings, { month, employee: emp, state: workState, gross: ptGross, inputs: input.ptInputs, annualIncomeTax: tds?.annualTax });
  if (pt.unconfirmed && pt.amount > 0) flags.push(`PT_RATES_UNCONFIRMED_${pt.state}`);
  if (pt.note) flags.push(`PT_NOTE: ${pt.note}`);
  const lwf = computeLwf(rates, { month, employee: emp, state: workState, gross });
  if (lwf.unconfirmed && (lwf.ee || lwf.er)) flags.push(`LWF_RATES_UNCONFIRMED_${lwf.state}`);
  if ((emp.stateHistory?.length ?? 0) > 0) trace.push({ item: 'work_state', amount: 0, formula: `PT/LWF state for the month: ${workState} (${settings.transferStateRule})` });

  // 11. Other deductions with the 50% cap
  const statutory = pf.ee + pf.vpf + esi.ee + pt.amount + lwf.ee + (tds?.monthlyTds ?? 0);
  const others = [...(input.carriedForwardDeductions ?? []), ...normaliseDeductions(input.otherDeductions)];
  const capped = applyDeductionCap({ wages: gross, statutory, others, capPct: settings.deductionCapPct });
  if (capped.carryForward.length) flags.push('DEDUCTION_CAP_APPLIED');
  const otherTotal = capped.lines.reduce((a, l) => a + l.deducted, 0);

  // 12. Net and employer cost
  // Deductions are kept to the paisa (Haryana LWF is 0.2% to the paisa) so the payslip lines add up;
  // net pay is rounded half up to the rupee (B2) and any paise difference shows as the rounding adjustment,
  // so that net = gross - totalDeductions + roundingAdjustment always holds.
  const totalDeductions = roundHalfUp(statutory + otherTotal, 2);
  let net = roundHalfUp(gross - totalDeductions);
  if (settings.netPayRounding === 'next_10') net = roundUpTo(net, 10);
  const roundingAdjustment = roundHalfUp(net - (gross - totalDeductions), 2);
  if (net <= 0) flags.push('NET_PAY_ZERO_OR_NEGATIVE');
  if (emp.hasPan === false) flags.push('PAN_MISSING');
  if (pf.applicable && !emp.uan) flags.push('UAN_MISSING');
  if (esi.covered && !emp.esicIp) flags.push('ESIC_IP_MISSING');
  if (settings.esiCoverageFromPeriodStart && esi.coverageBasis === 'current_month' && !esi.covered && emp.esiApplicable !== false && !isEsiPeriodStart(month)) {
    // Continuation rule: coverage is fixed for the contribution period. Without esiCovered or
    // esiPeriodStartWages the engine can only test this month's wages, so the caller should store the
    // decision made in April/October (or at joining) and pass it in.
    flags.push('ESI_COVERAGE_TESTED_ON_CURRENT_MONTH');
  }
  const gratuityProvision = roundHalfUp(settings.gratuityProvisionPct * lc.wages);
  const employerCost = roundHalfUp(gross + pf.erEps + pf.erEpf + pf.edli + pf.admin + esi.er + lwf.er);

  const lines: PayLine[] = [];
  for (const [code, amt] of Object.entries(earned)) {
    const def = catalog.get(code);
    lines.push({ code, label: def.nameInPayslip ?? def.name, kind: 'earning', amount: amt, rate: rateNow[code] });
  }
  for (const [code, amt] of Object.entries(v.reimbursements ?? {})) lines.push({ code, label: catalog.get(code).name, kind: 'memo', amount: amt });
  const ded = (code: string, label: string, amount: number) => amount && lines.push({ code, label, kind: 'deduction', amount });
  ded('EE_PF', 'Provident Fund', pf.ee);
  ded('VPF', 'Voluntary PF', pf.vpf);
  ded('EE_ESI', 'ESI', esi.ee);
  ded('PT', 'Professional Tax', pt.amount);
  ded('EE_LWF', 'Labour Welfare Fund', lwf.ee);
  ded('TDS', 'Income Tax (TDS)', tds?.monthlyTds ?? 0);
  for (const l of capped.lines) ded(l.code, l.label ?? catalog.get(l.code).name, l.deducted);
  const er = (code: string, label: string, amount: number) => amount && lines.push({ code, label, kind: 'employer', amount });
  er('ER_EPF', 'Employer PF', pf.erEpf);
  er('ER_EPS', 'Employer EPS', pf.erEps);
  er('ER_EDLI', 'EDLI', pf.edli);
  er('ER_PF_ADMIN', 'PF admin charges', pf.admin);
  er('ER_ESI', 'Employer ESI', esi.er);
  er('ER_LWF', 'Employer LWF', lwf.er);
  if (gratuityProvision) lines.push({ code: 'GRAT_PROV', label: 'Gratuity provision', kind: 'memo', amount: gratuityProvision });
  if (roundingAdjustment) lines.push({ code: 'ROUNDING', label: 'Rounding adjustment', kind: 'earning', amount: roundingAdjustment });

  return {
    month,
    employeeId: emp.id,
    periodDays: pd.periodDays,
    employedDays: pd.employedDays,
    lopDays: pd.lopDays,
    paidDays: pd.paidDays,
    earnings: earned,
    gross,
    labourCodeWages: lc,
    labourCodeWagesFullRate: lcFull,
    pf,
    esi,
    professionalTax: pt,
    lwf,
    tds,
    otherDeductions: capped.lines,
    carryForward: capped.carryForward,
    totalDeductions,
    roundingAdjustment,
    netPay: net,
    employerContributions: { pfEps: pf.erEps, pfEpf: pf.erEpf, edli: pf.edli, pfAdmin: pf.admin, esi: esi.er, lwf: lwf.er, gratuityProvision },
    employerCost,
    lines,
    trace,
    flags,
    ratesVersion: rates.version,
    settingsUsed: settings,
  };
}

/** Run many employees with one resolved context (fast path for a 2,500-employee run). */
export function computePayrollRun(inputs: MonthlyPayInput[], ctx?: EngineContext): MonthlyPayResult[] {
  const { rates, settings } = resolveContext(ctx);
  const baseCatalog = buildCatalog(rates, settings);
  return inputs.map((inp) =>
    computeMonthlyPayWith(inp, rates, settings, inp.componentOverrides ? buildCatalog(rates, settings, inp.componentOverrides as never) : baseCatalog),
  );
}

export { fyMonthIndex };
