// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Normalised, effective-dated statutory rate model.
 *
 * Every statute section is a list of versions, each with `effectiveFrom` and an
 * optional `effectiveTo` (both inclusive ISO dates). The engine picks the
 * version in force on the relevant date (usually the last day of the wage
 * month, or each day of the month when a rate changes mid-month). New rates
 * are added as new versions in data; no code changes are needed.
 *
 * The object is plain JSON so the web app can build it from StatutoryConfig
 * rows (spec 9.5) and store it with each payroll result.
 */

export interface Dated {
  effectiveFrom: string;
  effectiveTo?: string | null;
  /** Free-text source / notification reference shown in traces. */
  source?: string;
  /** Research confidence label from payroll-rates.json. */
  confidence?: string;
}

export type Versions<T> = Array<T & Dated>;

export interface Slab {
  min: number;
  max: number | null;
  amount: number;
}

export interface PfParams {
  employeeRate: number;
  employerRate: number;
  reducedRate: number;
  epsRate: number;
  edliRate: number;
  adminChargeRate: number;
  /** Per establishment per month. */
  adminChargeMin: number;
  adminChargeMinNoMember: number;
  edliAdminRate: number;
  /** Monthly wage ceiling for EPF (statutory share), EPS and EDLI. */
  wageCeiling: number;
  epsWageCeiling: number;
  edliWageCeiling: number;
  epsAgeLimit: number;
  /** Government EPS subsidy (memo only, not in ECR). */
  govtEpsSubsidyRate?: number;
  govtEpsSubsidyWageCap?: number;
}

export interface EsiParams {
  employeeRate: number;
  employerRate: number;
  wageCeiling: number;
  wageCeilingDisabled: number;
  lowWageDailyThreshold: number;
  avgDailyWageDivisorMonthly: number;
}

export interface WageDefinitionParams {
  /** Share of total remuneration above which exclusions are added back (0.5). */
  exclusionCapPct: number;
  inKindMaxPct: number;
}

export interface PtSlab extends Slab {
  februaryAmount?: number;
  lastMonthAmount?: number;
  monthlyInstalment?: number;
  /** Free-text condition, e.g. Punjab "only income-tax payees". */
  condition?: string;
}

export type PtPeriod = 'monthly' | 'half_yearly' | 'annual';

export interface PtStateParams {
  state: string;
  name: string;
  period: PtPeriod;
  slabs: PtSlab[];
  /** Women's slab table where the state has one (Maharashtra). */
  femaleSlabs?: PtSlab[];
  /** Months (1-12) in which a half-yearly amount is deducted. */
  deductionMonths?: number[];
  annualCap?: number;
  /** Punjab: deduct only if the employee is an income-tax payee. */
  onlyIncomeTaxPayees?: boolean;
  /** True when the slab table is from secondary sources only (rules doc Part D item 7). */
  unconfirmed?: boolean;
  notes?: string;
}

export type LwfShare =
  | { type: 'fixed'; amount: number }
  | { type: 'percent'; rate: number; cap: number }
  | { type: 'multiple_of_employee'; multiplier: number; cap: number }
  | { type: 'slab'; slabs: Slab[] }
  | { type: 'none' };

export interface LwfStateParams {
  state: string;
  name: string;
  frequency: string;
  deductionMonths: number[];
  employee: LwfShare;
  employer: LwfShare;
  /** Employees earning above this monthly wage are outside the fund (null = no limit). */
  maxMonthlyWage?: number | null;
  unconfirmed?: boolean;
  notes?: string;
}

export interface TaxSlab {
  min: number;
  max: number | null;
  rate: number;
}

export interface RebateParams {
  maxIncome: number;
  maxRebate: number;
  marginalRelief: boolean;
}

export interface IncomeTaxParams {
  /** Tax year label, e.g. "2026-27". */
  taxYear: string;
  newRegime: {
    slabs: TaxSlab[];
    standardDeduction: number;
    rebate: RebateParams;
    surcharge: TaxSlab[];
    employerNpsPctCap: number;
    familyPensionDeduction?: number;
  };
  oldRegime: {
    slabsByAge: { below60: TaxSlab[]; age60to80: TaxSlab[]; age80plus: TaxSlab[] };
    standardDeduction: number;
    rebate: RebateParams;
    surcharge: TaxSlab[];
    employerNpsPctCap: number;
  };
  cess: number;
  /** Higher TDS rate when the employee has no PAN (s.397 / old 206AA). */
  noPanRate: number;
  hra: {
    metroCities: string[];
    metroPct: number;
    nonMetroPct: number;
    rentExcessPct: number;
  };
  deductionLimits: {
    s123_80c: number;
    s124_3_80ccd1b: number;
    s126_80d_self: number;
    s126_80d_self_senior: number;
    s126_80d_parents: number;
    s126_80d_parents_senior: number;
    homeLoanInterestSelfOccupied: number;
  };
  exemptions: {
    gratuityMax: number;
    leaveEncashmentMax: number;
    retrenchmentMax: number;
    vrsMax: number;
  };
}

export interface GratuityParams {
  daysPerYear: number;
  divisor: number;
  minYears: number;
  minYearsFixedTerm: number;
  /** A part year strictly above this many months counts as a full year. */
  roundingMonths: number;
  ceiling: number;
  noMinimumFor: string[];
}

export interface BonusParams {
  eligibilityWageMax: number;
  calcWageCeiling: number;
  minPct: number;
  maxPct: number;
  minAmount: number;
  minDaysWorked: number;
}

export interface OvertimeParams {
  multiplier: number;
  hoursPerDay: number;
}

/** Labour Code wage classes (rules doc Chapter 1, 1.1). */
export type LabourCodeClass =
  | 'WAGE'
  | 'EXCL_ADDBACK'
  | 'EXCL_NEVER'
  | 'EXCL_NEVER_AT_EXIT'
  | 'NOT_REMUNERATION'
  | 'IN_KIND'
  | 'INHERIT'
  | 'STATUTORY'
  | 'RECOVERY';

export type ComponentType =
  | 'earning'
  | 'deduction'
  | 'reimbursement'
  | 'employer_contribution'
  | 'perquisite'
  | 'benefit_pretax'
  | 'correction';

export interface ComponentDef {
  code: string;
  name: string;
  nameInPayslip?: string;
  type: ComponentType;
  labourCodeClass: LabourCodeClass;
  /** Class to use when the company treats unnamed allowances as exclusions. */
  labourCodeClassIfExclusion?: LabourCodeClass;
  /** Code on Wages s.2(y) exclusion clause letter (a..k). */
  lcClause?: string;
  prorate: boolean;
  /** Counts in gross pay. */
  partOfGross: boolean;
  /** Counts in PT gross. */
  ptGross: boolean;
  taxableNew: boolean;
  taxableOld: boolean;
  payslipOrder: number;
}

export interface StatutoryRates {
  /** Version label of the rate set (e.g. payroll-rates.json _meta.version). */
  version: string;
  stateAliases: Record<string, string>;
  wageDefinition: Versions<WageDefinitionParams>;
  pf: Versions<PfParams>;
  esi: Versions<EsiParams>;
  professionalTax: Record<string, Versions<PtStateParams>>;
  noPtStates: string[];
  lwf: Record<string, Versions<LwfStateParams>>;
  noLwfStates: string[];
  /** Versions keyed by tax year: effectiveFrom 1 April, effectiveTo 31 March. */
  incomeTax: Versions<IncomeTaxParams>;
  gratuity: Versions<GratuityParams>;
  bonus: Versions<BonusParams>;
  overtime: Versions<OvertimeParams>;
  components: ComponentDef[];
}
