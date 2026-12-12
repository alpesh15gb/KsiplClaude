// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Public input and output types of the payroll engine.
 *
 * Amounts are rupees (numbers). Dates are ISO YYYY-MM-DD; months are YYYY-MM.
 * Component codes follow payroll-rates.json salary_structure (BASIC, DA, HRA,
 * CONV, SPECIAL, OT, INCENT, STATBONUS, ...). Unknown codes are treated as
 * prorated earnings of class WAGE unless `componentOverrides` says otherwise.
 */
import type { CompanySettings } from './settings';
import type { ComponentDef, StatutoryRates } from './rates/types';

export type Money = number;
export type ComponentRates = Record<string, Money>;

export type Gender = 'M' | 'F' | 'O';
export type TaxRegime = 'new' | 'old';

/** How PF is computed for one employee (spec 9.5; rules Chapter 3). */
export type PfOption =
  /** Statutory default: EE and ER on PF wages capped at the ceiling. */
  | 'ceiling'
  /** Joint option: EE and ER EPF on full wages; EPS and EDLI stay capped. */
  | 'full_wages'
  /** EE on full wages, ER restricted to the ceiling. */
  | 'full_wages_employee_only'
  /** Excluded employee (joined above the ceiling with no earlier PF membership). No PF. */
  | 'excluded';

export interface EmployeeProfile {
  id?: string;
  code?: string;
  name?: string;
  designation?: string;
  department?: string;
  /** Work-location state (ISO 3166-2:IN, e.g. MH). Used when `stateHistory` is not given. */
  state: string;
  /** Mid-month transfers: work state by date. The entry in force on a day applies. */
  stateHistory?: Array<{ from: string; state: string }>;
  /** Work city, for the HRA metro test (old regime). */
  city?: string;
  gender?: Gender;
  dob: string;
  doj: string;
  /** Last working day, when leaving. */
  lwd?: string;
  pan?: string;
  /** Set false when the employee has no valid PAN (higher TDS). Default true. */
  hasPan?: boolean;
  uan?: string;
  esicIp?: string;
  bankAccount?: string;
  ifsc?: string;

  /** PF covered at all. Default true. */
  pfApplicable?: boolean;
  pfOption?: PfOption;
  /**
   * Date PF coverage starts for an existing employee who was not a member before (e.g. '2026-09-17' for the
   * newly covered Rs 15,001-25,000 band). Contributions run only for days from this date in that month, and
   * EPS wages for earlier days are nil. When not given, the engine works it out for excluded employees whose
   * full-rate PF wages fall between the old and the new ceiling (rules Ch.3 s.3 and s.6, EPFO FAQ Q7/Q9, Q28-Q31).
   */
  pfCoveredFrom?: string;
  /** EPS member (false for EPS pensioners rejoining, or joiners above ceiling after 2014). Default true. */
  epsMember?: boolean;
  /** International worker: no wage ceiling on EPF; EPS treatment per settings (rules: unconfirmed). */
  internationalWorker?: boolean;
  /** Reduced 10% rate establishment/category. */
  pfReducedRate?: boolean;
  /** Voluntary PF on top of statutory EE share: percent of PF wages or fixed amount. */
  vpf?: { pct?: number; amount?: Money };
  /** EPS on actual wages (higher-pension joint option, SC 2022). */
  higherPension?: boolean;

  /** ESI covered for the current contribution period, if decided already (continuation rule). */
  esiCovered?: boolean;
  /**
   * Full-month wages at the start of the current ESI contribution period (1 Apr / 1 Oct) or at joining,
   * used for the coverage test when `esiCovered` is not given (continuation rule, Ch.4 s.3).
   */
  esiPeriodStartWages?: Money;
  /** Branch is in an ESI-implemented area. Default true. */
  esiApplicable?: boolean;
  /** Person with disability (ESI ceiling 25,000). */
  disabled?: boolean;

  ptExempt?: boolean;
  lwfExempt?: boolean;
  taxRegime?: TaxRegime;
  fixedTerm?: boolean;
}

/** One salary version within the month (mid-month revision). */
export interface SalarySegment {
  /** First day this rate applies (inclusive). Omit for the start of the month. */
  from?: string;
  rates: ComponentRates;
}

export interface AttendanceSummary {
  /** Days in the period for WORKING_DAYS / PAYABLE_DAYS_INPUT methods. */
  periodDays?: number;
  /** Days on the rolls in the month. Default: computed from DOJ / LWD and the month. */
  employedDays?: number;
  /** Loss-of-pay days. */
  lopDays?: number;
  /** LOP days of earlier months reversed (paid back) in this run. */
  lopReversalDays?: number;
  /** Month the reversed LOP belongs to (for the rate); defaults to the current rates. */
  overtimeHours?: number;
  /** Days actually worked (used for ESI average daily wage when not time-rated; for bonus). */
  daysWorked?: number;
}

export interface OtherDeduction {
  code: string;
  amount: Money;
  label?: string;
  kind?: 'loan' | 'advance' | 'recovery' | 'fine' | 'canteen' | 'other';
  /** Carry forward what the 50% cap does not allow this month (default true for loans/advances). */
  carryForward?: boolean;
}

export interface TaxInputs {
  /** Taxable salary already paid in this tax year by this employer, before this month. */
  ytdTaxableGross?: Money;
  tdsDeductedToDate?: Money;
  prevEmployerTaxableSalary?: Money;
  prevEmployerTds?: Money;
  prevEmployerPt?: Money;
  /** Months after this one in the tax year expected at the current salary (default: to March, or to LWD). */
  futureMonths?: number;
  /** Known future one-time taxable pay in the year (bonus promised in March, etc.). */
  projectedOneOffs?: Money;
  employerNpsAnnual?: Money;
  annualBasicDa?: Money;
  // Old regime only
  annualHra?: Money;
  annualRentPaid?: Money;
  metro?: boolean;
  annualProfessionalTax?: Money;
  sec123_80c?: Money;
  sec124_3_nps?: Money;
  sec126_80d?: Money;
  homeLoanInterestSelfOccupied?: Money;
  otherDeductions?: Money;
  /** Other income the employee declared (s.392 allows; e.g. interest). */
  otherIncome?: Money;
  /** Perquisite value (interest-free loan etc.) added to taxable salary. */
  perquisites?: Money;
}

export interface PtInputs {
  /** Half-yearly states: gross of the half-year (actual + projected). */
  halfYearGross?: Money;
  /** Annual states: projected gross of the financial year. */
  annualGrossProjected?: Money;
  /** PT already deducted this financial year (for annual cap and last-month balancing). */
  ptDeductedYtd?: Money;
  /** Punjab: is the employee an income-tax payee this year? Default: derived from TDS projection. */
  incomeTaxPayee?: boolean;
}

export interface MonthlyPayInput {
  month: string;
  employee: EmployeeProfile;
  /** Monthly full rates, or segments for a mid-month revision. */
  salary: ComponentRates | SalarySegment[];
  attendance?: AttendanceSummary;
  variable?: {
    overtimeHours?: Money;
    /** One-time earnings this month (incentive, bonus, LOP reversal amount, etc.). Not prorated. */
    oneOffEarnings?: ComponentRates;
    /** Arrears paid this month, by component. PF on these belongs to the original months (see computeArrears). */
    arrears?: ComponentRates;
    /** Non-wage reimbursements (outside gross for statutory purposes; taxable per tax inputs). */
    reimbursements?: ComponentRates;
  };
  otherDeductions?: OtherDeduction[] | Record<string, Money>;
  /** Deductions carried forward from earlier months by the 50% cap. */
  carriedForwardDeductions?: OtherDeduction[];
  tax?: TaxInputs | null;
  ptInputs?: PtInputs;
  /** Extra or replaced component definitions for this company. */
  componentOverrides?: Partial<ComponentDef>[] | ComponentDef[];
}

export interface EngineContext {
  rates?: StatutoryRates;
  settings?: Partial<CompanySettings>;
}

/** One explanation entry: what was computed and from what. */
export interface TraceEntry {
  item: string;
  amount: Money;
  formula: string;
  inputs?: Record<string, unknown>;
  rateVersion?: string;
}

export interface LabourCodeWages {
  totalRemuneration: Money;
  included: Money;
  exclusions: Money;
  addback: Money;
  wages: Money;
}

export interface PfResult {
  applicable: boolean;
  option: PfOption;
  pfWages: Money;
  epsWages: Money;
  edliWages: Money;
  /** Statutory employee share. */
  ee: Money;
  vpf: Money;
  erEps: Money;
  erEpf: Money;
  edli: Money;
  admin: Money;
  ncpDays: number;
  /** Set when PF starts part-way through this month (newly covered employee). */
  coveredFrom?: string;
  /** Ceiling(s) applied, with days, for the trace. */
  ceilingSegments: Array<{ from: string; to: string; ceiling: number; days: number }>;
}

export interface EsiResult {
  covered: boolean;
  esiWages: Money;
  ee: Money;
  er: Money;
  lowWageExempt: boolean;
  /** Full-month wages used for the coverage test. */
  coverageWages: Money;
  /** How coverage was decided: given by the caller, period-start wages, or this month's wages. */
  coverageBasis: 'input' | 'period_start' | 'current_month';
}

export interface PtResult {
  state: string | null;
  amount: Money;
  period: 'monthly' | 'half_yearly' | 'annual' | 'none';
  basis: Money;
  unconfirmed: boolean;
  note?: string;
}

export interface LwfResult {
  state: string | null;
  ee: Money;
  er: Money;
  unconfirmed: boolean;
}

export interface TaxBreakup {
  taxBeforeRebate: Money;
  rebate: Money;
  taxAfterRebate: Money;
  surcharge: Money;
  cess: Money;
}

export interface TdsResult {
  regime: TaxRegime;
  projectedAnnualGross: Money;
  annualTaxableIncome: Money;
  annualTax: Money;
  annualTaxWithoutOneOffs: Money;
  taxBreakup: TaxBreakup;
  monthlyTds: Money;
  remainingMonthsIncludingThis: number;
  exemptions: Record<string, Money>;
  deductions: Record<string, Money>;
}

export type PayLineKind = 'earning' | 'deduction' | 'employer' | 'memo';

export interface PayLine {
  code: string;
  label: string;
  kind: PayLineKind;
  amount: Money;
  /** Full monthly rate, for earnings. */
  rate?: Money;
  arrearsForMonth?: string;
  trace?: TraceEntry;
}

export interface MonthlyPayResult {
  month: string;
  employeeId?: string;
  periodDays: number;
  employedDays: number;
  lopDays: number;
  paidDays: number;
  earnings: Record<string, Money>;
  gross: Money;
  labourCodeWages: LabourCodeWages;
  /** Labour Code wages on the full monthly rate (coverage tests, OT rate). */
  labourCodeWagesFullRate: LabourCodeWages;
  pf: PfResult;
  esi: EsiResult;
  professionalTax: PtResult;
  lwf: LwfResult;
  tds: TdsResult | null;
  otherDeductions: Array<OtherDeduction & { deducted: Money; carried: Money }>;
  /** Deductions held back by the 50% cap, to carry to next month. */
  carryForward: OtherDeduction[];
  totalDeductions: Money;
  roundingAdjustment: Money;
  netPay: Money;
  employerContributions: { pfEps: Money; pfEpf: Money; edli: Money; pfAdmin: Money; esi: Money; lwf: Money; gratuityProvision: Money };
  /** Gross + employer PF/EPS/EDLI/admin + ESI + LWF (as in the rules doc B1 step 12, provisions excluded). */
  employerCost: Money;
  lines: PayLine[];
  trace: TraceEntry[];
  flags: string[];
  ratesVersion: string;
  settingsUsed: CompanySettings;
}
