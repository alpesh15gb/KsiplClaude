// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { buildCatalog } from './components';
import { addDays, daysInMonth, fmtDate, monthEnd, parseDate, serviceYmd } from './dates';
import { roundHalfUp, sumRecord } from './money';
import { computeGratuity, type GratuityResult } from './gratuity';
import { computeMonthlyPayWith, resolveContext } from './monthly';
import { currentRates } from './proration';
import { pickVersion, tryPickVersion } from './rates/resolve';
import { computeTds } from './tax/tds';
import type { EngineContext, MonthlyPayInput, MonthlyPayResult, TaxInputs, TdsResult } from './types';
import { labourCodeWages } from './wages';

export interface FnfInput extends Omit<MonthlyPayInput, 'tax'> {
  /** Last working day. */
  lwd: string;
  reason?: 'resignation' | 'termination' | 'retirement' | 'superannuation' | 'death' | 'disablement' | 'retrenchment' | 'absconding' | 'end_of_contract';
  /** Encashable earned-leave balance in days (negative = excess leave availed, recovered). */
  leaveBalanceDays?: number;
  /** Notice days not served by the employee (recovery). */
  noticeShortfallDays?: number;
  /** Notice days the employer pays in lieu (employer-initiated exit / waiver with pay). */
  noticePayDaysToEmployee?: number;
  /** Waive the notice recovery (MD decision). */
  waiveNoticeRecovery?: boolean;
  /** Pro-rata statutory bonus or other amounts payable in the settlement. */
  otherPayables?: Record<string, number>;
  /** Recoveries: asset, loan balance, advance, canteen, ... */
  recoveries?: Record<string, number>;
  /** Held salary of earlier months released in the settlement. */
  heldSalary?: number;
  /** Tax inputs for recomputing TDS to the last working day (optional). */
  tax?: TaxInputs | null;
  /** Override: whether the final month's salary is part of this settlement (default true). */
  includeFinalMonthSalary?: boolean;
  /** Branch holidays (ISO dates) skipped, with Sundays, when counting the 2-working-day wage deadline. */
  holidays?: string[];
  /** Inputs for the leave-encashment tax exemption (least-of-four test, rules Ch.7 s.4.3). */
  leaveEncashmentTax?: LeaveEncashmentTaxInputs;
}

export interface LeaveEncashmentTaxInputs {
  /** Average monthly salary (Basic + DA + turnover commission) over the 10 months before leaving. Default: current monthly Basic + DA. */
  avgMonthlySalary10m?: number;
  /** Earned leave entitled per completed year of service (capped at 30 for the test). Default 30. */
  leaveEntitlementPerYear?: number;
  /** Earned leave availed or encashed during service, in days. If not given, the days encashed now are tested against 30 per completed year. */
  leaveAvailedDays?: number;
  /** Exemption already claimed under this head with earlier employers (the Rs 25 lakh cap is lifetime). */
  exemptionUsedEarlier?: number;
  /** Central or State Government employee: fully exempt. */
  governmentEmployee?: boolean;
}

export interface LeaveEncashmentExemption {
  exempt: number;
  taxable: number;
  /** The four limits; the exemption is the least of them. */
  limits: { actual: number; unavailedLeaveValue: number; tenMonthsSalary: number; remainingCap: number };
  unavailedDays: number;
  basis: 'least_of_four' | 'government' | 'death' | 'in_service';
}

/**
 * Leave encashment exemption on retirement or leaving (non-Government; Income-tax Act 2025 s.19, old s.10(10AA)):
 * least of (1) the amount received, (2) unavailed leave (entitlement capped at 30 days per completed year of
 * service, less leave availed) x average monthly salary / 30, (3) 10 x average monthly salary, and
 * (4) Rs 25 lakh less exemption used with earlier employers. Government employees: fully exempt.
 * Paid to legal heirs on death: not the employee's income, so fully exempt here.
 */
export function leaveEncashmentExemption(args: {
  amount: number;
  doj: string;
  lwd: string;
  avgMonthlySalary: number;
  cap: number;
  reason?: FnfInput['reason'];
  inputs?: LeaveEncashmentTaxInputs;
}): LeaveEncashmentExemption {
  const amount = Math.max(0, args.amount);
  const inp = args.inputs ?? {};
  const avg = inp.avgMonthlySalary10m ?? args.avgMonthlySalary;
  const years = serviceYmd(args.doj, args.lwd).years; // completed years only
  const perYear = Math.min(30, inp.leaveEntitlementPerYear ?? 30);
  const entitled = perYear * years;
  const encashedDays = avg > 0 ? (amount * 30) / avg : 0;
  const unavailedDays = Math.max(0, inp.leaveAvailedDays !== undefined ? entitled - inp.leaveAvailedDays : Math.min(entitled, encashedDays));
  const limits = {
    actual: roundHalfUp(amount),
    unavailedLeaveValue: roundHalfUp((unavailedDays * avg) / 30),
    tenMonthsSalary: roundHalfUp(10 * avg),
    remainingCap: Math.max(0, args.cap - (inp.exemptionUsedEarlier ?? 0)),
  };
  if (inp.governmentEmployee || args.reason === 'death') {
    return { exempt: limits.actual, taxable: 0, limits, unavailedDays, basis: inp.governmentEmployee ? 'government' : 'death' };
  }
  const exempt = Math.min(limits.actual, limits.unavailedLeaveValue, limits.tenMonthsSalary, limits.remainingCap);
  return { exempt, taxable: roundHalfUp(amount - exempt), limits, unavailedDays, basis: 'least_of_four' };
}

export interface FnfResult {
  finalMonth: MonthlyPayResult;
  leaveEncashment: number;
  noticePayToEmployee: number;
  gratuity: GratuityResult;
  noticePayRecovery: number;
  otherRecoveries: number;
  otherPayables: number;
  heldSalary: number;
  /** Wages in the settlement (Code on Wages): final salary + leave encashment + notice pay + other payables + held salary. */
  wagesPayable: number;
  /** All deductions from wages before the cap: final-month statutory + TDS + notice recovery + other recoveries. */
  deductionsRequested: number;
  /** 50% cap on wages (when the company setting is on). */
  deductionCap: number | null;
  /** Deductions taken from wages within the cap. */
  deductionsFromWages: number;
  /** Excess set off against gratuity / non-wage dues (needs employee consent). */
  setOffAgainstNonWageDues: number;
  /** Still owed by the employee after the settlement (to recover separately). */
  recoverableFromEmployee: number;
  tdsOnSettlement: TdsResult | null;
  /** Leave encashment tax exemption used for TDS (null when no tax inputs were given). */
  leaveEncashmentExemption: LeaveEncashmentExemption | null;
  /** Net payable (negative never: see recoverableFromEmployee when the cap is on). */
  netSettlement: number;
  /**
   * wages: 2 working days after LWD (Code on Wages s.17(2)); leaveEncashment: same, or 2 months after LWD
   * on superannuation / retirement / death (OSH Code s.32); gratuity: 30 days after LWD.
   */
  dueDates: { wages: string; leaveEncashment: string; gratuity: string };
  flags: string[];
}

/**
 * Full-and-final settlement (rules Chapter 1, section 4; Chapter 2, section 6).
 * Leave encashment = (Basic + DA) / divisor x days; notice recovery = fixed monthly pay / divisor x shortfall days
 * (company setting 4 for the divisor); gratuity on last drawn LC wages. With setting 5 on, deductions from wages are
 * held within 50% of wages and the excess is set off against gratuity, then shown as recoverable.
 */
export function computeFullAndFinal(input: FnfInput, ctx?: EngineContext): FnfResult {
  const { rates, settings } = resolveContext(ctx);
  const catalog = buildCatalog(rates, settings, input.componentOverrides as never);
  const flags: string[] = [];
  const div = settings.dailyRateDivisor;
  const employee = { ...input.employee, lwd: input.lwd };
  const monthInput: MonthlyPayInput = { ...input, employee, tax: null };
  const finalMonth = computeMonthlyPayWith(monthInput, rates, settings, catalog);
  const include = input.includeFinalMonthSalary !== false;
  const rateNow = currentRates(input.month, input.salary);

  const basicDa = settings.leaveEncashmentBase.reduce((a, c) => a + (rateNow[c] ?? 0), 0);
  const leaveDays = input.leaveBalanceDays ?? 0;
  const leaveEncashment = roundHalfUp((basicDa / div) * Math.max(0, leaveDays));
  const excessLeaveRecovery = leaveDays < 0 ? roundHalfUp((sumRecord(rateNow) / div) * -leaveDays) : 0;
  const noticeBase =
    settings.noticePayBase === 'basic_da'
      ? (rateNow.BASIC ?? 0) + (rateNow.DA ?? 0)
      : Object.entries(rateNow).filter(([c]) => catalog.get(c).type === 'earning' && catalog.get(c).prorate).reduce((a, [, v]) => a + v, 0);
  const noticePayRecovery = input.waiveNoticeRecovery ? 0 : roundHalfUp((noticeBase / div) * (input.noticeShortfallDays ?? 0));
  const noticePayToEmployee = roundHalfUp((noticeBase / div) * (input.noticePayDaysToEmployee ?? 0));
  const capPct = pickVersion(rates.wageDefinition, monthEnd(input.month), 'wage definition').exclusionCapPct;
  const gratuity = computeGratuity(rates, {
    doj: employee.doj,
    lwd: input.lwd,
    lastDrawnLcWages: labourCodeWages(rateNow, catalog, settings, capPct).wages,
    fixedTerm: employee.fixedTerm,
    reason: input.reason,
  });
  const otherRecoveries = sumRecord(input.recoveries) + excessLeaveRecovery;
  const otherPayables = sumRecord(input.otherPayables);
  const heldSalary = input.heldSalary ?? 0;

  // TDS to the last working day, on the settlement's taxable items.
  let tdsOnSettlement: TdsResult | null = null;
  let leaveExemption: LeaveEncashmentExemption | null = null;
  if (input.tax) {
    const it = tryPickVersion(rates.incomeTax, input.lwd) ?? rates.incomeTax[rates.incomeTax.length - 1];
    leaveExemption = leaveEncashmentExemption({
      amount: leaveEncashment,
      doj: employee.doj,
      lwd: input.lwd,
      avgMonthlySalary: basicDa,
      cap: it.exemptions.leaveEncashmentMax,
      reason: input.reason,
      inputs: input.leaveEncashmentTax,
    });
    const leaveExempt = leaveExemption.exempt;
    if (leaveEncashment > 0 && input.leaveEncashmentTax?.avgMonthlySalary10m === undefined) flags.push('LEAVE_ENCASHMENT_AVG_SALARY_ASSUMED_CURRENT');
    const oneOffs = leaveEncashment - leaveExempt + gratuity.taxable + noticePayToEmployee + otherPayables + heldSalary;
    tdsOnSettlement = computeTds(rates, {
      month: input.month,
      dob: employee.dob,
      regime: employee.taxRegime ?? settings.tdsDefaultRegime,
      hasPan: employee.hasPan,
      regularThisMonth: include ? finalMonth.gross : 0,
      recurringMonthly: 0,
      oneOffsThisMonth: oneOffs,
      tax: input.tax,
      futureMonths: 0,
    });
  }
  const tds = tdsOnSettlement?.monthlyTds ?? 0;

  const salary = include ? finalMonth.gross : 0;
  const salaryDeductions = include ? finalMonth.totalDeductions : 0;
  const wagesPayable = roundHalfUp(salary + leaveEncashment + noticePayToEmployee + otherPayables + heldSalary);
  const deductionsRequested = roundHalfUp(salaryDeductions + tds + noticePayRecovery + otherRecoveries);
  const nonWage = gratuity.amount;

  let deductionCap: number | null = null;
  let fromWages = deductionsRequested;
  let setOff = 0;
  let recoverable = 0;
  if (settings.noticeRecoveryWithin50PctCap) {
    deductionCap = roundHalfUp(settings.deductionCapPct * wagesPayable);
    if (deductionsRequested > deductionCap) {
      fromWages = deductionCap;
      const excess = deductionsRequested - deductionCap;
      setOff = Math.min(excess, nonWage);
      recoverable = excess - setOff;
      flags.push('DEDUCTIONS_ABOVE_50PCT_OF_WAGES');
      if (setOff > 0) flags.push('RECOVERY_SET_OFF_AGAINST_GRATUITY_NEEDS_CONSENT');
      if (recoverable > 0) flags.push('AMOUNT_RECOVERABLE_FROM_EMPLOYEE');
    }
  }
  let net = roundHalfUp(wagesPayable + nonWage - fromWages - setOff);
  if (!settings.noticeRecoveryWithin50PctCap && net < 0) {
    recoverable = -net;
    net = 0;
    flags.push('AMOUNT_RECOVERABLE_FROM_EMPLOYEE');
  }
  const wagesDue = addWorkingDays(input.lwd, 2, input.holidays);
  const leaveDue = input.reason && ['superannuation', 'retirement', 'death'].includes(input.reason) ? addMonthsToDate(input.lwd, 2) : wagesDue;
  return {
    finalMonth,
    leaveEncashment,
    noticePayToEmployee,
    gratuity,
    noticePayRecovery,
    otherRecoveries,
    otherPayables,
    heldSalary,
    wagesPayable,
    deductionsRequested,
    deductionCap,
    deductionsFromWages: fromWages,
    setOffAgainstNonWageDues: setOff,
    recoverableFromEmployee: recoverable,
    tdsOnSettlement,
    leaveEncashmentExemption: leaveExemption,
    netSettlement: net,
    dueDates: { wages: wagesDue, leaveEncashment: leaveDue, gratuity: addDays(input.lwd, 30) },
    flags,
  };
}

/** Adds working days, skipping Sundays and the given holidays (branch calendar). */
export function addWorkingDays(date: string, n: number, holidays: string[] = []): string {
  let d = date;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && !holidays.includes(d)) left -= 1;
  }
  return d;
}

/** Same day n months later (clamped to the month's last day). */
function addMonthsToDate(date: string, n: number): string {
  const { y, m, d } = parseDate(date);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return fmtDate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}
