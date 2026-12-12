// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Form 130 (replaces Form 16; Income-tax Rules 2026, Rule 215): the employee's salary TDS certificate.
 *
 * Part A (certificate, employer and employee identity, TAN/PAN) is generated on TRACES and uploaded
 * by HR (spec 9.11). This module builds the data the app adds:
 * - `quarterly`: amounts paid/credited and TDS per quarter, with deposit (challan) details.
 *   Under Rule 215 this summary sits in Part B.
 * - `computation`: the annual salary and tax computation (Part C Annexure I in the 2026 layout,
 *   old Form 16 Part B), using the 2025 Act section numbering from payroll-rules.md Chapter 7, 6.1.
 *
 * The same computation feeds the Form 138 Q4 salary annexure (see form138.ts).
 */
import { fyQuarter } from '../dates';
import { roundHalfUp, roundToTen } from '../money';
import { pickVersion } from '../rates/resolve';
import type { IncomeTaxParams, StatutoryRates } from '../rates/types';
import type { TaxBreakup, TaxRegime } from '../types';
import { annualTax, hraExemption, taxAge } from '../tax/tds';

/** Section labels under the Income-tax Act 2025 (old 1961 Act section in brackets). Rules Chapter 7, 6.1. */
export const SECTION_MAP = {
  salary: 's.15-18 (old s.15, 17)',
  perquisites: 's.17 / Form 123 (old s.17(2), Form 12BA)',
  hra: 's.11 + Schedule III Sl.11, Rule 279 (old s.10(13A))',
  lta: 's.11 + Schedule III, Rule 278 (old s.10(5))',
  childrenEducation: 's.11 + Schedule III, Rule 280 (old s.10(14))',
  hostel: 's.11 + Schedule III, Rule 280 (old s.10(14))',
  otherScheduleIII: 's.11 + Schedule III (old s.10)',
  gratuity: 's.19(1) Table Sl.5/6 (old s.10(10))',
  leaveEncashment: 's.19(1) Table Sl.14 (old s.10(10AA))',
  vrs: 's.19 (old s.10(10C))',
  retrenchment: 's.19 (old s.10(10B))',
  commutedPension: 's.19 (old s.10(10A))',
  standardDeduction: 's.19(1) Table Sl.2 (old s.16(ia))',
  professionalTax: 's.19(1) Table Sl.1 (old s.16(iii))',
  homeLoanInterest: 's.22 (old s.24(b))',
  s123: 's.123 + Schedule XV (old s.80C/80CCC/80CCD(1))',
  s124_3: 's.124(3) (old s.80CCD(1B))',
  employerNps: 's.124(1)/(2) (old s.80CCD(2))',
  s126: 's.126 (old s.80D)',
  s129: 's.129 (old s.80E)',
  otherChapterVIII: 'Chapter VIII (old Chapter VI-A)',
  rebate: 's.156 (old s.87A)',
  relief: 's.157, Form 39 (old s.89, Form 10E)',
  rounding: 's.516 (old s.288A/288B)',
  tds: 's.392 (old s.192)',
} as const;

/** Schedule III exemptions: old regime only (s.202(2) disallows them under the new regime). */
export type ScheduleIIIExemption = 'hra' | 'lta' | 'childrenEducation' | 'hostel' | 'otherScheduleIII';
/** s.19 exit exemptions: available under both regimes. */
export type Section19Exemption = 'gratuity' | 'leaveEncashment' | 'vrs' | 'retrenchment' | 'commutedPension';
export type ExemptionCode = ScheduleIIIExemption | Section19Exemption;

const SCHEDULE_III: ScheduleIIIExemption[] = ['hra', 'lta', 'childrenEducation', 'hostel', 'otherScheduleIII'];
const SECTION_19: Section19Exemption[] = ['gratuity', 'leaveEncashment', 'vrs', 'retrenchment', 'commutedPension'];
const PT_CAP = 2500;

export interface AnnualSalaryInput {
  /** Tax year label, e.g. "2026-27". */
  taxYear: string;
  employeeId?: string;
  pan?: string;
  name: string;
  dob: string;
  regime: TaxRegime;
  /** Employment with this employer within the tax year (ISO dates). */
  periodFrom?: string;
  periodTo?: string;
  /** Salary paid by this employer in the year, before exemptions, excluding perquisites. */
  grossSalary: number;
  /** Perquisite value (Form 123). */
  perquisites?: number;
  /** Profits in lieu of salary. */
  profitsInLieu?: number;
  /**
   * Exempt amounts already computed by the payroll (e.g. gratuity and leave-encashment exempt parts
   * from the F&F). Schedule III items are dropped under the new regime.
   */
  exemptions?: Partial<Record<ExemptionCode, number>>;
  /** HRA computed here instead of `exemptions.hra` (old regime): annual HRA, rent, basic + DA, metro. */
  hra?: { annualHra: number; annualRent: number; annualBasicDa: number; metro: boolean; landlordPan?: string };
  /** Professional tax paid to this employer's deduction in the year. */
  professionalTax?: number;
  previousEmployer?: { taxableSalary?: number; tds?: number; professionalTax?: number; tan?: string; name?: string };
  /** Other income the employee declared (Form 122). */
  otherIncome?: number;
  /** Approved Chapter VIII and s.22 amounts (Form 124 proofs). s.126 already within its caps. */
  deductions?: {
    s123?: number;
    s124_3?: number;
    s126?: number;
    s129?: number;
    homeLoanInterest?: number;
    homeLoanLenderPan?: string;
    employerNps?: number;
    other?: number;
  };
  /** Annual basic + DA, for the employer NPS cap. */
  annualBasicDa?: number;
  /** s.157 relief for arrears (Form 39). */
  relief157?: number;
  /** TDS deducted by this employer in the year. */
  tdsDeducted: number;
}

export interface AnnualSalaryComputation {
  taxYear: string;
  regime: TaxRegime;
  employeeId?: string;
  pan?: string;
  name: string;
  age: number;
  /** This employer's salary + perquisites + profits in lieu. */
  grossSalary: number;
  salary: number;
  perquisites: number;
  profitsInLieu: number;
  previousEmployerSalary: number;
  /** Exempt amounts by code, with the 2025 Act section in `sections`. */
  exemptions: Partial<Record<ExemptionCode, number>>;
  totalExemptions: number;
  /** Gross salary (here + previous employer) minus exemptions. */
  salaryAfterExemptions: number;
  standardDeduction: number;
  professionalTax: number;
  incomeUnderSalaries: number;
  otherIncome: number;
  /** Self-occupied house property interest (s.22), negative. Old regime only. */
  houseProperty: number;
  grossTotalIncome: number;
  deductions: Partial<Record<'s123' | 's124_3' | 's126' | 's129' | 'employerNps' | 'other', number>>;
  totalDeductions: number;
  /** Total income rounded to 10 (s.516). */
  taxableIncome: number;
  breakup: TaxBreakup;
  /** Tax + surcharge + cess, rounded to 10 (s.516). */
  taxPayable: number;
  relief157: number;
  netTaxPayable: number;
  tdsThisEmployer: number;
  tdsPreviousEmployer: number;
  /** Net tax minus all TDS: positive is still payable, negative was over-deducted. */
  balance: number;
  landlordPan?: string;
  lenderPan?: string;
  sections: Record<string, string>;
}

function taxParams(rates: StatutoryRates, taxYear: string): IncomeTaxParams {
  const start = Number(taxYear.slice(0, 4));
  return pickVersion(rates.incomeTax, `${start + 1}-03-31`, 'income tax');
}

const r2 = (x: number) => roundHalfUp(x, 2);

/**
 * Annual salary and tax computation per employee, in the order of the certificate annexure:
 * gross salary, exemptions, s.19 deductions, other income, Chapter VIII, total income (s.516),
 * tax, rebate, surcharge, cess, s.157 relief, TDS. Mirrors taxableIncome()/annualTax() in tds.ts.
 */
export function computeAnnualSalaryTax(rates: StatutoryRates, input: AnnualSalaryInput): AnnualSalaryComputation {
  const it = taxParams(rates, input.taxYear);
  const oldR = input.regime === 'old';
  const start = Number(input.taxYear.slice(0, 4));
  const age = taxAge(input.dob, `${start + 1}-03`);

  const perquisites = input.perquisites ?? 0;
  const profits = input.profitsInLieu ?? 0;
  const gross = input.grossSalary + perquisites + profits;
  const prevSalary = input.previousEmployer?.taxableSalary ?? 0;

  const exemptions: Partial<Record<ExemptionCode, number>> = {};
  const given = input.exemptions ?? {};
  for (const code of SECTION_19) if (given[code]) exemptions[code] = given[code]!;
  if (oldR) {
    for (const code of SCHEDULE_III) if (given[code]) exemptions[code] = given[code]!;
    if (input.hra && exemptions.hra == null) {
      const h = hraExemption(it, input.hra.annualHra, input.hra.annualBasicDa, input.hra.annualRent, input.hra.metro);
      if (h) exemptions.hra = h;
    }
  }
  const totalExemptions = Object.values(exemptions).reduce((a, b) => a + (b ?? 0), 0);
  const salaryAfterExemptions = Math.max(0, gross + prevSalary - totalExemptions);

  const sdMax = oldR ? it.oldRegime.standardDeduction : it.newRegime.standardDeduction;
  const standardDeduction = Math.min(sdMax, salaryAfterExemptions);
  const ptPaid = (input.professionalTax ?? 0) + (input.previousEmployer?.professionalTax ?? 0);
  const professionalTax = oldR ? Math.min(ptPaid, PT_CAP) : 0;
  const incomeUnderSalaries = Math.max(0, salaryAfterExemptions - standardDeduction - professionalTax);

  const d = input.deductions ?? {};
  const dl = it.deductionLimits;
  const houseProperty = oldR && d.homeLoanInterest ? -Math.min(d.homeLoanInterest, dl.homeLoanInterestSelfOccupied) : 0;
  const otherIncome = input.otherIncome ?? 0;
  const grossTotalIncome = incomeUnderSalaries + otherIncome + houseProperty;

  const deductions: AnnualSalaryComputation['deductions'] = {};
  const npsCap = (oldR ? it.oldRegime.employerNpsPctCap : it.newRegime.employerNpsPctCap) * (input.annualBasicDa ?? 0);
  const nps = Math.min(d.employerNps ?? 0, npsCap);
  if (oldR) {
    if (d.s123) deductions.s123 = Math.min(d.s123, dl.s123_80c);
    if (d.s124_3) deductions.s124_3 = Math.min(d.s124_3, dl.s124_3_80ccd1b);
    if (d.s126) deductions.s126 = d.s126;
    if (d.s129) deductions.s129 = d.s129;
    if (d.other) deductions.other = d.other;
  }
  if (nps) deductions.employerNps = nps;
  const totalDeductions = Object.values(deductions).reduce((a, b) => a + (b ?? 0), 0);

  const taxableIncome = roundToTen(Math.max(0, grossTotalIncome - totalDeductions));
  const t = annualTax(it, input.regime, taxableIncome, age);
  const relief157 = Math.min(input.relief157 ?? 0, t.tax);
  const netTaxPayable = t.tax - relief157;
  const tdsPrev = input.previousEmployer?.tds ?? 0;

  const sections: Record<string, string> = { salary: SECTION_MAP.salary, standardDeduction: SECTION_MAP.standardDeduction, rebate: SECTION_MAP.rebate, rounding: SECTION_MAP.rounding };
  if (perquisites) sections.perquisites = SECTION_MAP.perquisites;
  for (const k of Object.keys(exemptions)) sections[k] = SECTION_MAP[k as ExemptionCode];
  if (professionalTax) sections.professionalTax = SECTION_MAP.professionalTax;
  if (houseProperty) sections.homeLoanInterest = SECTION_MAP.homeLoanInterest;
  for (const k of Object.keys(deductions)) sections[k] = k === 'other' ? SECTION_MAP.otherChapterVIII : SECTION_MAP[k as keyof typeof SECTION_MAP];
  if (relief157) sections.relief = SECTION_MAP.relief;

  return {
    taxYear: input.taxYear,
    regime: input.regime,
    employeeId: input.employeeId,
    pan: input.pan,
    name: input.name,
    age,
    grossSalary: r2(gross),
    salary: r2(input.grossSalary),
    perquisites: r2(perquisites),
    profitsInLieu: r2(profits),
    previousEmployerSalary: r2(prevSalary),
    exemptions,
    totalExemptions: r2(totalExemptions),
    salaryAfterExemptions: r2(salaryAfterExemptions),
    standardDeduction: r2(standardDeduction),
    professionalTax: r2(professionalTax),
    incomeUnderSalaries: r2(incomeUnderSalaries),
    otherIncome: r2(otherIncome),
    houseProperty: r2(houseProperty),
    grossTotalIncome: r2(grossTotalIncome),
    deductions,
    totalDeductions: r2(totalDeductions),
    taxableIncome,
    breakup: t.breakup,
    taxPayable: t.tax,
    relief157: r2(relief157),
    netTaxPayable: r2(netTaxPayable),
    tdsThisEmployer: r2(input.tdsDeducted),
    tdsPreviousEmployer: r2(tdsPrev),
    balance: r2(netTaxPayable - input.tdsDeducted - tdsPrev),
    landlordPan: oldR && exemptions.hra ? input.hra?.landlordPan : undefined,
    lenderPan: houseProperty ? d.homeLoanLenderPan : undefined,
    sections,
  };
}

/** One month's salary payment and TDS, as recorded by payroll (also the Form 138 deductee row source). */
export interface SalaryPaymentRecord {
  employeeId?: string;
  pan?: string;
  name: string;
  /** Payroll month (YYYY-MM). */
  month: string;
  /** Date paid or credited (ISO). Default: last day of the month. */
  paymentDate?: string;
  /** Date of deduction (ISO). Default: the payment date. */
  deductionDate?: string;
  amountPaid: number;
  tdsDeducted: number;
  challan?: { bsrCode: string; serialNo: string; depositDate: string };
}

export interface Form130QuarterRow {
  quarter: 1 | 2 | 3 | 4;
  amountPaid: number;
  tdsDeducted: number;
  /** TDS covered by a challan entry. */
  tdsDeposited: number;
  challans: Array<{ bsrCode: string; serialNo: string; depositDate: string; amount: number }>;
}

export interface Form130PartB {
  /** Layout follows the Rule 215 guidance note; Part A is the TRACES-generated certificate. */
  layout: string;
  taxYear: string;
  employeeId?: string;
  pan?: string;
  name: string;
  regime: TaxRegime;
  periodFrom?: string;
  periodTo?: string;
  quarterly: Form130QuarterRow[];
  totals: { amountPaid: number; tdsDeducted: number; tdsDeposited: number };
  computation: AnnualSalaryComputation;
  /** Checks for HR before publishing. */
  warnings: string[];
}

/**
 * Form 130 data for one employee and tax year: the quarterly paid / TDS summary with challans and
 * the annual computation. `payments` are this employee's monthly records (other employees' rows and
 * months outside the tax year are ignored when an employeeId or PAN is given).
 */
export function buildForm130PartB(rates: StatutoryRates, input: AnnualSalaryInput & { payments?: SalaryPaymentRecord[] }): Form130PartB {
  const computation = computeAnnualSalaryTax(rates, input);
  const start = Number(input.taxYear.slice(0, 4));
  const inYear = (m: string) => m >= `${start}-04` && m <= `${start + 1}-03`;
  const mine = (p: SalaryPaymentRecord) =>
    input.employeeId && p.employeeId ? p.employeeId === input.employeeId : input.pan && p.pan ? p.pan === input.pan : true;
  const payments = (input.payments ?? []).filter((p) => inYear(p.month) && mine(p));

  const quarterly: Form130QuarterRow[] = ([1, 2, 3, 4] as const).map((q) => {
    const ps = payments.filter((p) => fyQuarter(p.month) === q);
    const challans = new Map<string, { bsrCode: string; serialNo: string; depositDate: string; amount: number }>();
    for (const p of ps) {
      if (!p.challan) continue;
      const key = `${p.challan.bsrCode}|${p.challan.serialNo}|${p.challan.depositDate}`;
      const c = challans.get(key) ?? { ...p.challan, amount: 0 };
      c.amount = r2(c.amount + p.tdsDeducted);
      challans.set(key, c);
    }
    return {
      quarter: q,
      amountPaid: r2(ps.reduce((a, p) => a + p.amountPaid, 0)),
      tdsDeducted: r2(ps.reduce((a, p) => a + p.tdsDeducted, 0)),
      tdsDeposited: r2(ps.filter((p) => p.challan).reduce((a, p) => a + p.tdsDeducted, 0)),
      challans: [...challans.values()],
    };
  });
  const totals = {
    amountPaid: r2(quarterly.reduce((a, q) => a + q.amountPaid, 0)),
    tdsDeducted: r2(quarterly.reduce((a, q) => a + q.tdsDeducted, 0)),
    tdsDeposited: r2(quarterly.reduce((a, q) => a + q.tdsDeposited, 0)),
  };

  const warnings: string[] = [];
  if (!input.pan) warnings.push('PAN missing: certificate cannot be generated on TRACES');
  if (payments.length && Math.abs(totals.tdsDeducted - input.tdsDeducted) > 0.5) {
    warnings.push(`TDS in monthly records (${totals.tdsDeducted}) differs from tdsDeducted (${input.tdsDeducted})`);
  }
  if (totals.tdsDeposited < totals.tdsDeducted) warnings.push(`TDS without challan details: ${r2(totals.tdsDeducted - totals.tdsDeposited)}`);
  if (computation.balance > 0) warnings.push(`Tax not covered by TDS: ${computation.balance}`);
  if (input.regime === 'old' && input.hra && input.hra.annualRent > 100000 && !input.hra.landlordPan) {
    warnings.push('Landlord PAN required: annual rent above 1,00,000 (Form 124)');
  }

  return {
    layout: 'Rule 215 guidance note; Part A from TRACES. Field order to be confirmed with the TRACES Form 130 format.',
    taxYear: input.taxYear,
    employeeId: input.employeeId,
    pan: input.pan,
    name: input.name,
    regime: input.regime,
    periodFrom: input.periodFrom,
    periodTo: input.periodTo,
    quarterly,
    totals,
    computation,
    warnings,
  };
}
