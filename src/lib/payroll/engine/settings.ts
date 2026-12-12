// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Company-level payroll settings.
 *
 * The first five settings are the interpretation points the rules doc (Part B3, Part D)
 * leaves for a CA to confirm. Each ships with the rules doc's default.
 */

export type ProrationMethod = 'CALENDAR' | 'FIXED_30' | 'FIXED_26' | 'WORKING_DAYS' | 'PAYABLE_DAYS_INPUT';

export interface CompanySettings {
  // ---- The five CA-pending interpretation points --------------------------------
  /**
   * 1. Special, medical, meal-cash and other allowances the Code does not name:
   * 'wage' (default; counted in Code wages) or 'exclusion' (counted in the 50% test as exclusions).
   */
  unnamedAllowancesAs: 'wage' | 'exclusion';
  /** 2. Include gratuity / retrenchment paid in the period in "total remuneration" for the 50% test. Default false. */
  includeGratuityInTotalFor50PctTest: boolean;
  /** 3. ESI contribution and coverage base: Labour Code wages (default) or gross earnings. */
  esiWageBasis: 'labour_code_wages' | 'gross';
  /** 4. Divisor for the daily rate used for leave encashment, notice pay and overtime. Default 26. */
  dailyRateDivisor: number;
  /**
   * 5. Notice-pay recovery is an adjustment within the 50% deduction cap on wages (default true).
   * Any excess is set off against non-wage dues in the F&F (gratuity), flagged for consent,
   * and whatever still remains is shown as recoverable from the employee.
   * When false, recoveries are set off against the whole settlement with no cap check.
   */
  noticeRecoveryWithin50PctCap: boolean;

  // ---- Other company choices --------------------------------------------------------
  prorationMethod: ProrationMethod;
  /** PF wages: 'capped' at the ceiling (statutory default) or 'full' wages for everyone (per-employee override exists). */
  pfWageBasis: 'capped' | 'full';
  /** When the employee contributes on full wages, does the employer match on full wages too? */
  pfEmployerOnFullWagesToo: boolean;
  /** Split a month day-wise when the PF ceiling changes mid-month (EPFO FAQ for 17 Sep 2026). */
  pfCeilingDaySplit: boolean;
  /** Day basis for that split: calendar days of the month, or EPFO's 30-day basis. */
  pfCeilingSplitDayBasis: 'calendar' | 30;
  tdsDefaultRegime: 'new' | 'old';
  /** Max share of wages that all deductions together may take in a wage period (Code on Wages s.18(3)). */
  deductionCapPct: number;
  /** Net pay rounding: whole rupee (default) or next multiple of 10 with an adjustment line. */
  netPayRounding: 'rupee' | 'next_10';
  /** Half-yearly PT: whole amount in the customary month (default) or 1/6 a month with true-up. */
  ptHalfYearlyMode: 'customary_month' | 'monthly_sixth';
  /** Per-state override of half-yearly / annual PT deduction months. */
  ptDeductionMonths: Record<string, number[]>;
  /** Which state's PT/LWF applies when an employee moves mid-month. */
  transferStateRule: 'month_end' | 'most_days';
  /** Components that form the leave-encashment daily rate. */
  leaveEncashmentBase: string[];
  /** Notice pay base: all fixed monthly components (default) or only Basic + DA. */
  noticePayBase: 'all_fixed' | 'basic_da';
  gratuityProvisionPct: number;
  statutoryBonusPct: number;
  /** ESI: decide coverage at the start of each contribution period (Apr/Oct) or at joining. */
  esiCoverageFromPeriodStart: boolean;
}

export const DEFAULT_SETTINGS: CompanySettings = {
  unnamedAllowancesAs: 'wage',
  includeGratuityInTotalFor50PctTest: false,
  esiWageBasis: 'labour_code_wages',
  dailyRateDivisor: 26,
  noticeRecoveryWithin50PctCap: true,

  prorationMethod: 'CALENDAR',
  pfWageBasis: 'capped',
  pfEmployerOnFullWagesToo: true,
  pfCeilingDaySplit: true,
  pfCeilingSplitDayBasis: 30,
  tdsDefaultRegime: 'new',
  deductionCapPct: 0.5,
  netPayRounding: 'rupee',
  ptHalfYearlyMode: 'customary_month',
  ptDeductionMonths: {},
  transferStateRule: 'month_end',
  leaveEncashmentBase: ['BASIC', 'DA'],
  noticePayBase: 'all_fixed',
  gratuityProvisionPct: 0.0481,
  statutoryBonusPct: 0.0833,
  esiCoverageFromPeriodStart: true,
};

export function resolveSettings(partial?: Partial<CompanySettings>): CompanySettings {
  if (!partial) return DEFAULT_SETTINGS;
  const out = { ...DEFAULT_SETTINGS, ...partial };
  if (!(out.dailyRateDivisor > 0)) throw new RangeError('dailyRateDivisor must be positive');
  if (!(out.deductionCapPct > 0 && out.deductionCapPct <= 1)) throw new RangeError('deductionCapPct must be in (0, 1]');
  return out;
}

/** Human labels for the five CA-pending settings (for a settings screen). */
export const INTERPRETATION_SETTINGS: Array<{ key: keyof CompanySettings; label: string; default: unknown; options?: unknown[] }> = [
  { key: 'unnamedAllowancesAs', label: 'Special and other unnamed allowances count as wages', default: 'wage', options: ['wage', 'exclusion'] },
  { key: 'includeGratuityInTotalFor50PctTest', label: 'Include gratuity in total pay for the 50% wage test', default: false, options: [true, false] },
  { key: 'esiWageBasis', label: 'ESI is calculated on Labour Code wages', default: 'labour_code_wages', options: ['labour_code_wages', 'gross'] },
  { key: 'dailyRateDivisor', label: 'Daily rate = monthly pay / divisor (leave encashment, notice pay, overtime)', default: 26 },
  { key: 'noticeRecoveryWithin50PctCap', label: 'Notice-pay recovery stays within the 50% deduction cap', default: true, options: [true, false] },
];
