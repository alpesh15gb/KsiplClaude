// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Form 138 (replaces Form 24Q; s.397(3)(b), Income-tax Rules 2026 Rule 219): quarterly statement of
 * TDS on salary. Rules Chapter 7, 6.3; spec 9.11.
 *
 * FILE LAYOUT: to be confirmed with the TRACES/return utility spec. The objects below carry the
 * fields the Form 138 guidance note lists (Part A deductor, Part B challans, Annexure I deductee
 * rows every quarter, Annexure II salary details in Q4). Field order, codes (section code, reason
 * codes, minor head) and the import file format of the return preparation utility (RPU/FVU) are not
 * yet known and must be mapped once that spec is available.
 */
import { fyQuarter, monthEnd } from '../dates';
import { roundHalfUp } from '../money';
import type { StatutoryRates } from '../rates/types';
import type { TaxRegime } from '../types';
import { computeAnnualSalaryTax, type AnnualSalaryComputation, type AnnualSalaryInput, type SalaryPaymentRecord } from './form130';

export const FORM138_LAYOUT_STATUS = 'to be confirmed with the TRACES/return utility spec';

/** Placeholder PAN text used in TDS statements when the deductee has no PAN (24Q practice; confirm for Form 138). */
export const PAN_NOT_AVAILABLE = 'PANNOTAVBL';

export interface Form138Deductor {
  tan: string;
  pan?: string;
  name: string;
  address?: string;
  deductorType?: string;
  responsiblePerson?: { name: string; designation?: string; pan?: string; address?: string; phone?: string; email?: string };
}

export interface Form138Challan {
  bsrCode: string;
  serialNo: string;
  depositDate: string;
  tax: number;
  interest?: number;
  fee?: number;
  others?: number;
  mode?: 'challan' | 'book_adjustment';
  minorHead?: string;
}

export interface Form138DeducteeRow {
  serial: number;
  employeeId?: string;
  pan: string;
  panAvailable: boolean;
  name: string;
  /** s.392 (salary). The utility's section code is to be confirmed. */
  section: string;
  month: string;
  amountPaid: number;
  paymentDate: string;
  deductionDate: string;
  /** TDS as a percent of the amount paid (salary TDS is at the average rate, so informational). */
  ratePct: number;
  tdsDeducted: number;
  tdsDeposited: number;
  challanBsr?: string;
  challanSerial?: string;
  challanDate?: string;
  /** Reason for non / lower / higher deduction (code list to be confirmed). */
  reason?: 'higher_rate_no_pan' | 'no_deduction';
}

export interface Form138SalaryRow {
  serial: number;
  employeeId?: string;
  pan: string;
  name: string;
  regime: TaxRegime;
  /** 'Y' when the employee opted out of the new regime (s.202(4)); field name per the utility, to be confirmed. */
  optedOutOfNewRegime: boolean;
  periodFrom?: string;
  periodTo?: string;
  grossSalary: number;
  previousEmployerSalary: number;
  exemptions: Array<{ code: string; section: string; amount: number }>;
  standardDeduction: number;
  professionalTax: number;
  incomeUnderSalaries: number;
  otherIncome: number;
  houseProperty: number;
  deductions: Array<{ code: string; section: string; amount: number }>;
  taxableIncome: number;
  tax: number;
  rebate: number;
  surcharge: number;
  cess: number;
  relief157: number;
  netTaxPayable: number;
  tdsThisEmployer: number;
  tdsPreviousEmployer: number;
  /** Positive: shortfall; negative: excess deducted. */
  balance: number;
  landlordPan?: string;
  lenderPan?: string;
}

export interface Form138Quarter {
  layoutStatus: typeof FORM138_LAYOUT_STATUS;
  taxYear: string;
  quarter: 1 | 2 | 3 | 4;
  period: { from: string; to: string };
  dueDate: string;
  deductor?: Form138Deductor;
  challans: Array<Form138Challan & { total: number; allocated: number }>;
  deducteeRows: Form138DeducteeRow[];
  totals: { amountPaid: number; tdsDeducted: number; tdsDeposited: number; challanTax: number };
  /** Q4 only (Annexure II). */
  salaryAnnexure?: Form138SalaryRow[];
  warnings: string[];
}

export interface Form138Input {
  /** "2026-27". */
  taxYear: string;
  quarter: 1 | 2 | 3 | 4;
  deductor?: Form138Deductor;
  /** Monthly salary payments with TDS (any months; only this quarter's are used). */
  payments: SalaryPaymentRecord[];
  challans?: Form138Challan[];
  /** Q4: per-employee annual inputs for the salary annexure (or computations already made). */
  annual?: Array<AnnualSalaryInput | AnnualSalaryComputation>;
}

const r2 = (x: number) => roundHalfUp(x, 2);

function quarterPeriod(start: number, q: 1 | 2 | 3 | 4): { from: string; to: string; months: string[] } {
  const firstMonth = [4, 7, 10, 1][q - 1];
  const y = q === 4 ? start + 1 : start;
  const months = [0, 1, 2].map((i) => `${y}-${String(firstMonth + i).padStart(2, '0')}`);
  return { from: `${months[0]}-01`, to: monthEnd(months[2]), months };
}

/** Form 138 due dates (rules 6.4): 31 Jul, 31 Oct, 31 Jan, 31 May. */
export function form138DueDate(taxYear: string, quarter: 1 | 2 | 3 | 4): string {
  const s = Number(taxYear.slice(0, 4));
  return [`${s}-07-31`, `${s}-10-31`, `${s + 1}-01-31`, `${s + 1}-05-31`][quarter - 1];
}

function isComputation(x: AnnualSalaryInput | AnnualSalaryComputation): x is AnnualSalaryComputation {
  return (x as AnnualSalaryComputation).taxableIncome !== undefined && (x as AnnualSalaryComputation).breakup !== undefined;
}

/** Annexure II row from an annual computation. */
export function form138SalaryRow(c: AnnualSalaryComputation, serial: number, period?: { from?: string; to?: string }): Form138SalaryRow {
  return {
    serial,
    employeeId: c.employeeId,
    pan: c.pan || PAN_NOT_AVAILABLE,
    name: c.name,
    regime: c.regime,
    optedOutOfNewRegime: c.regime === 'old',
    periodFrom: period?.from,
    periodTo: period?.to,
    grossSalary: c.grossSalary,
    previousEmployerSalary: c.previousEmployerSalary,
    exemptions: Object.entries(c.exemptions).map(([code, amount]) => ({ code, section: c.sections[code], amount: r2(amount ?? 0) })),
    standardDeduction: c.standardDeduction,
    professionalTax: c.professionalTax,
    incomeUnderSalaries: c.incomeUnderSalaries,
    otherIncome: c.otherIncome,
    houseProperty: c.houseProperty,
    deductions: Object.entries(c.deductions).map(([code, amount]) => ({ code, section: c.sections[code], amount: r2(amount ?? 0) })),
    taxableIncome: c.taxableIncome,
    tax: c.breakup.taxBeforeRebate,
    rebate: c.breakup.rebate,
    surcharge: c.breakup.surcharge,
    cess: c.breakup.cess,
    relief157: c.relief157,
    netTaxPayable: c.netTaxPayable,
    tdsThisEmployer: c.tdsThisEmployer,
    tdsPreviousEmployer: c.tdsPreviousEmployer,
    balance: c.balance,
    landlordPan: c.landlordPan,
    lenderPan: c.lenderPan,
  };
}

/**
 * Data for one quarter's Form 138: deductee rows from the quarter's salary payments, challan
 * totals and, in Q4, the salary annexure for every employee of the year.
 */
export function buildForm138Quarter(rates: StatutoryRates, input: Form138Input): Form138Quarter {
  const start = Number(input.taxYear.slice(0, 4));
  const period = quarterPeriod(start, input.quarter);
  const warnings: string[] = [];
  const inQuarter = input.payments
    .filter((p) => period.months.includes(p.month))
    .slice()
    .sort((a, b) => (a.paymentDate ?? monthEnd(a.month)).localeCompare(b.paymentDate ?? monthEnd(b.month)) || a.name.localeCompare(b.name));

  const allocated = new Map<string, number>();
  const deducteeRows: Form138DeducteeRow[] = inQuarter.map((p, i) => {
    const paymentDate = p.paymentDate ?? monthEnd(p.month);
    const panAvailable = !!p.pan;
    if (!panAvailable) warnings.push(`${p.name} (${p.month}): no PAN, reported as ${PAN_NOT_AVAILABLE}`);
    if (p.tdsDeducted > 0 && !p.challan) warnings.push(`${p.name} (${p.month}): TDS ${p.tdsDeducted} has no challan`);
    if (p.challan) {
      const key = `${p.challan.bsrCode}|${p.challan.serialNo}|${p.challan.depositDate}`;
      allocated.set(key, (allocated.get(key) ?? 0) + p.tdsDeducted);
    }
    return {
      serial: i + 1,
      employeeId: p.employeeId,
      pan: p.pan || PAN_NOT_AVAILABLE,
      panAvailable,
      name: p.name,
      section: '392',
      month: p.month,
      amountPaid: r2(p.amountPaid),
      paymentDate,
      deductionDate: p.deductionDate ?? paymentDate,
      ratePct: p.amountPaid > 0 ? r2((p.tdsDeducted / p.amountPaid) * 100) : 0,
      tdsDeducted: r2(p.tdsDeducted),
      tdsDeposited: p.challan ? r2(p.tdsDeducted) : 0,
      challanBsr: p.challan?.bsrCode,
      challanSerial: p.challan?.serialNo,
      challanDate: p.challan?.depositDate,
      reason: !panAvailable && p.tdsDeducted > 0 ? 'higher_rate_no_pan' : p.tdsDeducted === 0 ? 'no_deduction' : undefined,
    };
  });

  const challans = (input.challans ?? []).map((c) => {
    const key = `${c.bsrCode}|${c.serialNo}|${c.depositDate}`;
    const used = r2(allocated.get(key) ?? 0);
    allocated.delete(key);
    if (used > c.tax + 0.005) warnings.push(`Challan ${c.bsrCode}/${c.serialNo}: TDS allocated ${used} exceeds tax deposited ${c.tax}`);
    return { ...c, total: r2(c.tax + (c.interest ?? 0) + (c.fee ?? 0) + (c.others ?? 0)), allocated: used };
  });
  if (input.challans) for (const key of allocated.keys()) warnings.push(`Challan ${key.split('|').slice(0, 2).join('/')} used in deductee rows but not listed`);

  const totals = {
    amountPaid: r2(deducteeRows.reduce((a, r) => a + r.amountPaid, 0)),
    tdsDeducted: r2(deducteeRows.reduce((a, r) => a + r.tdsDeducted, 0)),
    tdsDeposited: r2(deducteeRows.reduce((a, r) => a + r.tdsDeposited, 0)),
    challanTax: r2(challans.reduce((a, c) => a + c.tax, 0)),
  };

  let salaryAnnexure: Form138SalaryRow[] | undefined;
  if (input.quarter === 4) {
    salaryAnnexure = (input.annual ?? []).map((a, i) => {
      if (isComputation(a)) return form138SalaryRow(a, i + 1);
      const c = computeAnnualSalaryTax(rates, a);
      if (a.regime === 'old' && a.hra && a.hra.annualRent > 100000 && !a.hra.landlordPan) warnings.push(`${a.name}: landlord PAN required (rent above 1,00,000)`);
      if (c.balance > 0) warnings.push(`${a.name}: tax shortfall ${c.balance} at year end`);
      return form138SalaryRow(c, i + 1, { from: a.periodFrom, to: a.periodTo });
    });
    if (!input.annual?.length) warnings.push('Q4 statement without the salary annexure (Annexure II)');
  }
  if (!input.deductor) warnings.push('Deductor (Part A) details missing');

  return {
    layoutStatus: FORM138_LAYOUT_STATUS,
    taxYear: input.taxYear,
    quarter: input.quarter,
    period: { from: period.from, to: period.to },
    dueDate: form138DueDate(input.taxYear, input.quarter),
    deductor: input.deductor,
    challans,
    deducteeRows,
    totals,
    salaryAnnexure,
    warnings,
  };
}

/** Quarter of a payroll month in its tax year. */
export const quarterOfMonth = fyQuarter;
