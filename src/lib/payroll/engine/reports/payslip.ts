// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Payslip (Form V wage slip + product fields) and F&F statement as plain JSON.
 *
 * Rules: payroll-rules.md Chapter 1 s.5 (payslip / Form V, rule 52 Wages (Central) Rules 2026) and s.4.3
 * (F&F statement layout); spec 9.10. Output is JSON-serialisable (no Date objects, ISO strings only) so the
 * web PDF renderer and the mobile screen draw the same data. Pure: no I/O, no clock.
 */
import { addDays, daysInMonth, monthEnd, monthStart, parseMonth } from '../dates';
import type { FnfResult } from '../fnf';
import { roundHalfUp } from '../money';
import type { ComponentRates, EmployeeProfile, MonthlyPayResult, PayLine, TaxRegime } from '../types';
import { amountInWords } from './words';

export const PAYSLIP_SCHEMA_VERSION = 1;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-11" -> "November 2026". */
export function monthLabel(month: string): string {
  const { y, m } = parseMonth(month);
  return `${MONTHS[m - 1]} ${y}`;
}

/** "2026-12" -> "Dec 2026". */
export function monthLabelShort(month: string): string {
  const { y, m } = parseMonth(month);
  return `${MONTHS[m - 1].slice(0, 3)} ${y}`;
}

/** Masks all but the last 4 characters: "123456789012" -> "XXXXXXXX9012". Undefined when absent. */
export function maskAccount(acc?: string): string | undefined {
  if (!acc) return undefined;
  const a = acc.replace(/\s+/g, '');
  if (a.length <= 4) return a;
  return 'X'.repeat(a.length - 4) + a.slice(-4);
}

const r2 = (x: number) => roundHalfUp(x, 2);

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

export interface CompanyInfo {
  name: string;
  address?: string;
  logoUrl?: string;
  pfCode?: string;
  esiCode?: string;
  tan?: string;
  ptRegistration?: string;
  lwfRegistration?: string;
}

/** Extra employee details that the engine profile does not carry (Form V, product fields). */
export interface EmployeeExtras {
  /** Father's / mother's / spouse's name (Form V). */
  relationName?: string;
  branch?: string;
  location?: string;
  grade?: string;
  bankName?: string;
  paymentMode?: string;
}

/** YTD amounts up to and excluding this month; the payslip adds the current month. */
export interface YtdInput {
  gross?: number;
  netPay?: number;
  totalDeductions?: number;
  pf?: number;
  esi?: number;
  pt?: number;
  tds?: number;
  /** By component code (earnings and deductions). */
  components?: Record<string, number>;
}

export interface LeaveBalance {
  type: string;
  opening?: number;
  credited?: number;
  availed?: number;
  closing: number;
}

export interface LoanOutstanding {
  type: string;
  code?: string;
  principal?: number;
  emi?: number;
  outstanding: number;
}

export interface PayslipOptions {
  showEmployerContributions?: boolean;
  ytd?: YtdInput;
  leaveBalances?: LeaveBalance[];
  loans?: LoanOutstanding[];
  /**
   * Arrears paid in this run, by component (the `variable.arrears` input). The engine adds arrears into
   * `earnings`, so pass them here to show them as separate lines.
   */
  arrears?: ComponentRates;
  /** Month the arrears belong to, for the line label. */
  arrearsForMonth?: string;
  /** Approved OT hours. Default: read from the engine trace, else 0. */
  overtimeHours?: number;
  /** LOP days of earlier months paid back in this run. */
  lopReversalDays?: number;
  /** Pay date (ISO). */
  payDate?: string;
  /** HR note, e.g. "Includes Diwali bonus". */
  note?: string;
  /** Payslip version (corrected payslips are new versions). */
  version?: number;
}

export interface PayslipContext {
  company: CompanyInfo;
  employee: EmployeeProfile;
  employeeExtras?: EmployeeExtras;
  options?: PayslipOptions;
}

export interface PayslipLine {
  code: string;
  label: string;
  /** Full monthly rate (earnings). */
  rate?: number;
  amount: number;
  isArrears?: boolean;
  arrearsForMonth?: string;
  /** Deduction reason (Form V: deductions with reasons). */
  reason?: string;
  /** Amount held back by the 50% cap and carried to next month (other deductions). */
  carriedForward?: number;
  ytd?: number;
}

export interface TraceRef {
  ref: string;
  item: string;
  amount: number;
  formula: string;
  rateVersion?: string;
}

export interface PayslipData {
  schemaVersion: number;
  version: number;
  title: string;
  month: string;
  monthLabel: string;
  period: { from: string; to: string };
  payDate?: string;
  header: CompanyInfo;
  employee: {
    id?: string;
    code?: string;
    name?: string;
    relationName?: string;
    designation?: string;
    department?: string;
    branch?: string;
    location?: string;
    grade?: string;
    state: string;
    gender?: string;
    dateOfJoining: string;
    dateOfExit?: string;
    pan?: string;
    uan?: string;
    esicIp?: string;
    bankName?: string;
    bankAccountMasked?: string;
    ifsc?: string;
    paymentMode?: string;
    taxRegime: TaxRegime;
  };
  attendance: {
    calendarDays: number;
    /** Divisor days (calendar, fixed 30 or working days per company setting). */
    periodDays: number;
    employedDays: number;
    payableDays: number;
    lopDays: number;
    lopReversalDays: number;
    overtimeHours: number;
  };
  earnings: PayslipLine[];
  deductions: PayslipLine[];
  /** Informational items outside gross (reimbursements shown as memo). */
  memo: PayslipLine[];
  totals: {
    grossEarnings: number;
    totalDeductions: number;
    roundingAdjustment: number;
    netPay: number;
    netPayInWords: string;
  };
  employerContributions?: {
    lines: PayslipLine[];
    total: number;
    gratuityProvision: number;
    /** Gross + employer contributions (provisions excluded), as the engine's employerCost. */
    employerCostMonthly: number;
    ctcMonthly: number;
    ctcAnnual: number;
  };
  tax?: {
    regime: TaxRegime;
    projectedAnnualGross: number;
    annualTaxableIncome: number;
    annualTax: number;
    monthlyTds: number;
    tdsDeductedYtd?: number;
    remainingTax?: number;
  };
  ytd?: { gross: number; netPay: number; totalDeductions: number; pf: number; esi: number; pt: number; tds: number };
  leaveBalances?: LeaveBalance[];
  loans?: LoanOutstanding[];
  formV: {
    form: 'Form V';
    rule: string;
    establishmentName: string;
    establishmentAddress?: string;
    employeeName?: string;
    relationName?: string;
    designation?: string;
    uan?: string;
    bankAccountNumber?: string;
    wagePeriod: { from: string; to: string };
    rateOfWages: { components: Array<{ code: string; label: string; rate: number }>; total: number };
    attendance: { daysPayable: number; lopDays: number; periodDays: number };
    basic: number;
    da: number;
    allowances: number;
    overtimeWages: number;
    arrears: number;
    otherEarnings: number;
    grossWagesPayable: number;
    deductions: Array<{ code: string; label: string; amount: number; reason: string }>;
    totalDeductions: number;
    netWagesPaid: number;
  };
  note?: string;
  footer: string;
  flags: string[];
  traceRefs: TraceRef[];
  ratesVersion: string;
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const STATUTORY_REASONS: Record<string, string> = {
  EE_PF: 'Employee provident fund contribution (Code on Social Security, 2020)',
  VPF: 'Voluntary provident fund contribution (employee request)',
  EE_ESI: 'Employee ESI contribution (Code on Social Security, 2020)',
  PT: 'Professional tax (state law)',
  EE_LWF: 'Labour welfare fund contribution (state law)',
  TDS: 'Income tax deducted at source (Income-tax Act, 2025)',
};

const KIND_REASONS: Record<string, string> = {
  loan: 'Loan instalment recovery',
  advance: 'Recovery of advance',
  recovery: 'Recovery',
  fine: 'Fine',
  canteen: 'Canteen / amenity charges',
  other: 'Authorised deduction',
};

function deductionReason(line: PayLine, result: MonthlyPayResult): { reason: string; carried?: number } {
  if (STATUTORY_REASONS[line.code]) return { reason: STATUTORY_REASONS[line.code] };
  const od = result.otherDeductions.find((d) => d.code === line.code);
  const base = KIND_REASONS[od?.kind ?? 'other'];
  const reason = od?.label && od.label !== base ? `${base}: ${od.label}` : base;
  return { reason, carried: od?.carried || undefined };
}

/** OT hours from the engine trace ("... x 10 h"), when the caller did not pass them. */
function otHoursFromTrace(result: MonthlyPayResult): number {
  const t = result.trace.find((e) => e.item === 'OT');
  const m = t?.formula.match(/x ([\d.]+) h$/);
  return m ? Number(m[1]) : 0;
}

function traceRefs(result: MonthlyPayResult): TraceRef[] {
  return result.trace.map((t, i) => ({
    ref: `trace:${i}`,
    item: t.item,
    amount: t.amount,
    formula: t.formula,
    ...(t.rateVersion ? { rateVersion: t.rateVersion } : {}),
  }));
}

/** Drops keys whose value is undefined so the JSON stays tidy and stable. */
function compact<T extends object>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}

// ---------------------------------------------------------------------------------------------
// Payslip
// ---------------------------------------------------------------------------------------------

/** Builds the payslip data for one employee-month (rules 5.1 Form V + 5.2 product fields; spec 9.10). */
export function buildPayslip(result: MonthlyPayResult, ctx: PayslipContext): PayslipData {
  const { company, employee: emp } = ctx;
  const ex = ctx.employeeExtras ?? {};
  const opt = ctx.options ?? {};
  const { y, m } = parseMonth(result.month);
  const period = { from: monthStart(result.month), to: monthEnd(result.month) };
  const arrears = opt.arrears ?? {};
  const ytdIn = opt.ytd;
  const ytdOf = (code: string, current: number) =>
    ytdIn?.components && code in ytdIn.components ? r2(ytdIn.components[code] + current) : undefined;

  // Earnings: current (earned, with rate) and arrears as separate lines. ROUNDING goes to totals.
  const earnings: PayslipLine[] = [];
  const arrearLines: PayslipLine[] = [];
  for (const l of result.lines) {
    if (l.kind !== 'earning' || l.code === 'ROUNDING') continue;
    const arr = arrears[l.code] ?? 0;
    const current = r2(l.amount - arr);
    if (current !== 0 || l.rate !== undefined || !arr) {
      earnings.push(compact({ code: l.code, label: l.label, rate: l.rate, amount: current, ytd: ytdOf(l.code, l.amount) }));
    }
    if (arr) {
      const forMonth = l.arrearsForMonth ?? opt.arrearsForMonth;
      arrearLines.push(
        compact({
          code: `${l.code}_ARREARS`,
          label: `${l.label} arrears${forMonth ? ` (${monthLabelShort(forMonth)})` : ''}`,
          amount: arr,
          isArrears: true,
          arrearsForMonth: forMonth,
        }),
      );
    }
  }
  earnings.push(...arrearLines);

  const deductions: PayslipLine[] = result.lines
    .filter((l) => l.kind === 'deduction')
    .map((l) => {
      const { reason, carried } = deductionReason(l, result);
      return compact({ code: l.code, label: l.label, amount: l.amount, reason, carriedForward: carried, ytd: ytdOf(l.code, l.amount) });
    });

  const memo: PayslipLine[] = result.lines
    .filter((l) => l.kind === 'memo' && l.code !== 'GRAT_PROV')
    .map((l) => ({ code: l.code, label: l.label, amount: l.amount }));

  const regime: TaxRegime = emp.taxRegime ?? result.tds?.regime ?? result.settingsUsed?.tdsDefaultRegime ?? 'new';
  const otHours = opt.overtimeHours ?? otHoursFromTrace(result);

  // Employer contributions (informational, optional).
  let employerContributions: PayslipData['employerContributions'];
  if (opt.showEmployerContributions) {
    const lines = result.lines.filter((l) => l.kind === 'employer').map((l) => ({ code: l.code, label: l.label, amount: l.amount }));
    const total = r2(lines.reduce((a, l) => a + l.amount, 0));
    const gp = result.employerContributions.gratuityProvision;
    const ctcMonthly = r2(result.employerCost + gp);
    employerContributions = {
      lines,
      total,
      gratuityProvision: gp,
      employerCostMonthly: result.employerCost,
      ctcMonthly,
      ctcAnnual: r2(ctcMonthly * 12),
    };
  }

  const pfTotal = result.pf.ee + result.pf.vpf;
  const tdsNow = result.tds?.monthlyTds ?? 0;
  const ytd = ytdIn
    ? {
        gross: r2((ytdIn.gross ?? 0) + result.gross),
        netPay: r2((ytdIn.netPay ?? 0) + result.netPay),
        totalDeductions: r2((ytdIn.totalDeductions ?? 0) + result.totalDeductions),
        pf: r2((ytdIn.pf ?? 0) + pfTotal),
        esi: r2((ytdIn.esi ?? 0) + result.esi.ee),
        pt: r2((ytdIn.pt ?? 0) + result.professionalTax.amount),
        tds: r2((ytdIn.tds ?? 0) + tdsNow),
      }
    : undefined;

  const tax: PayslipData['tax'] = result.tds
    ? compact({
        regime: result.tds.regime,
        projectedAnnualGross: result.tds.projectedAnnualGross,
        annualTaxableIncome: result.tds.annualTaxableIncome,
        annualTax: result.tds.annualTax,
        monthlyTds: result.tds.monthlyTds,
        tdsDeductedYtd: ytd?.tds,
        remainingTax: ytd ? r2(Math.max(0, result.tds.annualTax - ytd.tds)) : undefined,
      })
    : undefined;

  // Form V (rule 52): rate of wages, attendance, Basic, DA, allowances, OT, gross, deductions with reasons, net.
  const rateComponents = result.lines
    .filter((l) => l.kind === 'earning' && l.rate !== undefined)
    .map((l) => ({ code: l.code, label: l.label, rate: l.rate as number }));
  const cur = (code: string) => earnings.find((e) => e.code === code && !e.isArrears)?.amount ?? 0;
  const basic = cur('BASIC');
  const da = cur('DA');
  const overtimeWages = cur('OT');
  const arrearsTotal = r2(arrearLines.reduce((a, l) => a + l.amount, 0));
  const allowances = r2(
    earnings.filter((e) => !e.isArrears && e.rate !== undefined && !['BASIC', 'DA', 'OT'].includes(e.code)).reduce((a, e) => a + e.amount, 0),
  );
  const otherEarnings = r2(result.gross - basic - da - allowances - overtimeWages - arrearsTotal);

  const flags = [...result.flags];
  const earningsSum = r2(earnings.reduce((a, e) => a + e.amount, 0));
  if (earningsSum !== result.gross) flags.push('PAYSLIP_EARNINGS_DIFFER_FROM_GROSS');
  const dedSum = r2(deductions.reduce((a, d) => a + d.amount, 0));
  if (dedSum !== result.totalDeductions) flags.push('PAYSLIP_DEDUCTIONS_DIFFER_FROM_TOTAL');
  if (!emp.bankAccount) flags.push('BANK_ACCOUNT_MISSING');
  if (result.employeeId && emp.id && result.employeeId !== emp.id) flags.push('EMPLOYEE_ID_MISMATCH');

  return compact({
    schemaVersion: PAYSLIP_SCHEMA_VERSION,
    version: opt.version ?? 1,
    title: `Payslip for the month of ${monthLabelShort(result.month)}`,
    month: result.month,
    monthLabel: monthLabel(result.month),
    period,
    payDate: opt.payDate,
    header: compact({ ...company }),
    employee: compact({
      id: emp.id ?? result.employeeId,
      code: emp.code,
      name: emp.name,
      relationName: ex.relationName,
      designation: emp.designation,
      department: emp.department,
      branch: ex.branch,
      location: ex.location,
      grade: ex.grade,
      state: emp.state,
      gender: emp.gender,
      dateOfJoining: emp.doj,
      dateOfExit: emp.lwd,
      pan: emp.pan?.toUpperCase(),
      uan: emp.uan,
      esicIp: emp.esicIp,
      bankName: ex.bankName,
      bankAccountMasked: maskAccount(emp.bankAccount),
      ifsc: emp.ifsc,
      paymentMode: ex.paymentMode,
      taxRegime: regime,
    }),
    attendance: {
      calendarDays: daysInMonth(y, m),
      periodDays: result.periodDays,
      employedDays: result.employedDays,
      payableDays: result.paidDays,
      lopDays: result.lopDays,
      lopReversalDays: opt.lopReversalDays ?? 0,
      overtimeHours: otHours,
    },
    earnings,
    deductions,
    memo,
    totals: {
      grossEarnings: result.gross,
      totalDeductions: result.totalDeductions,
      roundingAdjustment: result.roundingAdjustment,
      netPay: result.netPay,
      netPayInWords: amountInWords(result.netPay),
    },
    employerContributions,
    tax,
    ytd,
    leaveBalances: opt.leaveBalances,
    loans: opt.loans,
    formV: compact({
      form: 'Form V' as const,
      rule: 'Rule 52, Wages (Central) Rules 2026',
      establishmentName: company.name,
      establishmentAddress: company.address,
      employeeName: emp.name,
      relationName: ex.relationName,
      designation: emp.designation,
      uan: emp.uan,
      bankAccountNumber: maskAccount(emp.bankAccount),
      wagePeriod: period,
      rateOfWages: { components: rateComponents, total: r2(rateComponents.reduce((a, c) => a + c.rate, 0)) },
      attendance: { daysPayable: result.paidDays, lopDays: result.lopDays, periodDays: result.periodDays },
      basic,
      da,
      allowances,
      overtimeWages,
      arrears: arrearsTotal,
      otherEarnings,
      grossWagesPayable: result.gross,
      deductions: deductions.map((d) => ({ code: d.code, label: d.label, amount: d.amount, reason: d.reason ?? '' })),
      totalDeductions: result.totalDeductions,
      netWagesPaid: result.netPay,
    }),
    note: opt.note,
    footer: 'This is a computer-generated payslip and does not require a signature.',
    flags,
    traceRefs: traceRefs(result),
    ratesVersion: result.ratesVersion,
  });
}

// ---------------------------------------------------------------------------------------------
// F&F statement (rules 4.3)
// ---------------------------------------------------------------------------------------------

export interface FnfStatementContext {
  company: CompanyInfo;
  employee: EmployeeProfile;
  employeeExtras?: EmployeeExtras;
  reason?: string;
  resignationDate?: string;
  settlementDate?: string;
  noticePeriod?: { requiredDays: number; servedDays: number; shortfallDays?: number };
  /** Encashable leave days used (shown as the basis of the leave encashment line). */
  leaveBalanceDays?: number;
  /** Breakdown of `otherPayables` (e.g. BONUS, REIMB). Default: one line. */
  otherPayables?: Record<string, number>;
  /** Breakdown of `otherRecoveries` (LOAN, ASSET, ...). Default: one line. */
  recoveries?: Record<string, number>;
  /** Labels for payable / recovery codes. */
  labels?: Record<string, string>;
  /** Months counted for pro-rata bonus, for the basis column. */
  bonusMonths?: number;
  payment?: { alreadyPaid?: number; mode?: string; utr?: string; date?: string };
  clearances?: Array<{ department: string; status: 'cleared' | 'pending' | 'recovery'; note?: string }>;
}

export interface FnfStatementLine {
  code: string;
  label: string;
  basis?: string;
  amount: number;
  /** Payable to the employee or receivable from the employee. */
  direction: 'payable' | 'receivable';
}

export interface FnfStatementData {
  schemaVersion: number;
  title: string;
  header: CompanyInfo;
  employee: {
    id?: string;
    code?: string;
    name?: string;
    designation?: string;
    department?: string;
    location?: string;
    dateOfJoining: string;
    resignationDate?: string;
    lastWorkingDay: string;
    noticePeriod?: { requiredDays: number; servedDays: number; shortfallDays: number };
    pan?: string;
    uan?: string;
    esicIp?: string;
    bankAccountMasked?: string;
    reasonForExit?: string;
    settlementDate?: string;
  };
  earnings: { lines: FnfStatementLine[]; total: number };
  deductions: { lines: FnfStatementLine[]; total: number };
  net: {
    /** A - B (negative when the employee owes). */
    aMinusB: number;
    /** 50% cap on deductions from wages, when the company setting is on. */
    deductionCap: number | null;
    deductionsFromWages: number;
    /** Excess recovery set off against gratuity (needs the employee's consent). */
    setOffAgainstGratuity: number;
    recoverableFromEmployee: number;
    recoverableInWords?: string;
    netPayable: number;
    netPayableInWords: string;
  };
  /** As computed by the engine (wages, gratuity and any other due dates it adds). */
  dueDates: FnfResult['dueDates'];
  payment?: { alreadyPaid?: number; mode?: string; utr?: string; date?: string };
  annexure: {
    leaveBalanceDays?: number;
    gratuity: { eligible: boolean; serviceYears: number; serviceMonths: number; serviceDays: number; yearsCounted: number; formula: string; taxExempt: number; taxable: number };
    clearances?: Array<{ department: string; status: 'cleared' | 'pending' | 'recovery'; note?: string }>;
  };
  acknowledgement: string;
  signatories: string[];
  flags: string[];
}

function labelFor(code: string, labels: Record<string, string> | undefined, fallback?: string): string {
  return labels?.[code] ?? fallback ?? code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
}

/** F&F statement (rules 4.3: A earnings, B deductions, C net in figures and words, D payment, E annexure, F acknowledgement). */
export function buildFnfStatement(fnf: FnfResult, ctx: FnfStatementContext): FnfStatementData {
  const emp = ctx.employee;
  const fm = fnf.finalMonth;
  const flags = [...fnf.flags];
  // FnfResult does not echo the LWD; the gratuity due date is LWD + 30 days.
  const lwd = emp.lwd ?? addDays(fnf.dueDates.gratuity, -30);

  // Salary in the settlement: wagesPayable less the other wage items (zero when paid in the regular run).
  const salary = r2(fnf.wagesPayable - fnf.leaveEncashment - fnf.noticePayToEmployee - fnf.otherPayables - fnf.heldSalary);
  const salaryIncluded = salary !== 0;

  const earn: FnfStatementLine[] = [];
  const push = (arr: FnfStatementLine[], l: FnfStatementLine) => l.amount && arr.push(l);
  const { m } = parseMonth(fm.month);
  push(earn, {
    code: 'SALARY',
    label: `Salary for ${MONTHS[m - 1].slice(0, 3)} ${fm.month.slice(0, 4)}`,
    basis: `${fm.paidDays}/${fm.periodDays} days`,
    amount: salary,
    direction: 'payable',
  });
  push(earn, {
    code: 'LEAVE_ENCASH',
    label: 'Leave encashment',
    basis: ctx.leaveBalanceDays !== undefined ? `${Math.max(0, ctx.leaveBalanceDays)} days` : undefined,
    amount: fnf.leaveEncashment,
    direction: 'payable',
  });
  push(earn, { code: 'NOTICE_PAY', label: 'Notice pay in lieu', amount: fnf.noticePayToEmployee, direction: 'payable' });
  push(earn, {
    code: 'GRATUITY',
    label: 'Gratuity',
    basis: `${fnf.gratuity.completedYearsCounted} yrs`,
    amount: fnf.gratuity.amount,
    direction: 'payable',
  });
  if (ctx.otherPayables && Object.keys(ctx.otherPayables).length) {
    for (const [code, amt] of Object.entries(ctx.otherPayables))
      push(earn, {
        code,
        label: labelFor(code, ctx.labels, code === 'BONUS' || code === 'STATBONUS' ? 'Bonus (pro-rata)' : undefined),
        basis: (code === 'BONUS' || code === 'STATBONUS') && ctx.bonusMonths ? `${ctx.bonusMonths} months` : undefined,
        amount: amt,
        direction: 'payable',
      });
    const sum = r2(Object.values(ctx.otherPayables).reduce((a, x) => a + x, 0));
    if (sum !== r2(fnf.otherPayables)) flags.push('OTHER_PAYABLES_BREAKDOWN_MISMATCH');
  } else push(earn, { code: 'OTHER_PAYABLES', label: 'Other payables', amount: fnf.otherPayables, direction: 'payable' });
  push(earn, { code: 'HELD_SALARY', label: 'Held salary released', amount: fnf.heldSalary, direction: 'payable' });
  const totalA = r2(earn.reduce((a, l) => a + l.amount, 0));

  const ded: FnfStatementLine[] = [];
  if (salaryIncluded) {
    for (const l of fm.lines.filter((x) => x.kind === 'deduction'))
      push(ded, { code: l.code, label: l.label, amount: l.amount, direction: 'receivable' });
  }
  push(ded, { code: 'TDS', label: 'Income tax (TDS) on settlement', amount: fnf.tdsOnSettlement?.monthlyTds ?? 0, direction: 'receivable' });
  const np = ctx.noticePeriod;
  const shortfall = np ? (np.shortfallDays ?? Math.max(0, np.requiredDays - np.servedDays)) : undefined;
  push(ded, {
    code: 'NOTICE_RECOVERY',
    label: 'Notice pay recovery',
    basis: shortfall !== undefined ? `${shortfall} days` : undefined,
    amount: fnf.noticePayRecovery,
    direction: 'receivable',
  });
  if (ctx.recoveries && Object.keys(ctx.recoveries).length) {
    let sum = 0;
    for (const [code, amt] of Object.entries(ctx.recoveries)) {
      sum += amt;
      push(ded, { code, label: labelFor(code, ctx.labels), amount: amt, direction: 'receivable' });
    }
    // Excess leave recovery is folded into otherRecoveries by the engine.
    const rest = r2(fnf.otherRecoveries - sum);
    if (rest > 0 && ctx.leaveBalanceDays !== undefined && ctx.leaveBalanceDays < 0)
      push(ded, { code: 'EXCESS_LEAVE', label: 'Excess leave availed', basis: `${-ctx.leaveBalanceDays} days`, amount: rest, direction: 'receivable' });
    else if (rest !== 0) flags.push('RECOVERIES_BREAKDOWN_MISMATCH');
  } else push(ded, { code: 'OTHER_RECOVERIES', label: 'Other recoveries', amount: fnf.otherRecoveries, direction: 'receivable' });
  const totalB = r2(ded.reduce((a, l) => a + l.amount, 0));

  const expectedA = r2(fnf.wagesPayable + fnf.gratuity.amount);
  if (totalA !== expectedA) flags.push('FNF_EARNINGS_TOTAL_MISMATCH');
  if (totalB !== r2(fnf.deductionsRequested)) flags.push('FNF_DEDUCTIONS_TOTAL_MISMATCH');
  const aMinusB = r2(totalA - totalB);
  if (r2(fnf.netSettlement - fnf.recoverableFromEmployee) !== aMinusB) flags.push('FNF_NET_DOES_NOT_RECONCILE');

  return compact({
    schemaVersion: PAYSLIP_SCHEMA_VERSION,
    title: 'FULL & FINAL SETTLEMENT STATEMENT',
    header: compact({ ...ctx.company }),
    employee: compact({
      id: emp.id,
      code: emp.code,
      name: emp.name,
      designation: emp.designation,
      department: emp.department,
      location: ctx.employeeExtras?.location ?? ctx.employeeExtras?.branch ?? emp.state,
      dateOfJoining: emp.doj,
      resignationDate: ctx.resignationDate,
      lastWorkingDay: lwd,
      noticePeriod: np ? { requiredDays: np.requiredDays, servedDays: np.servedDays, shortfallDays: shortfall as number } : undefined,
      pan: emp.pan?.toUpperCase(),
      uan: emp.uan,
      esicIp: emp.esicIp,
      bankAccountMasked: maskAccount(emp.bankAccount),
      reasonForExit: ctx.reason,
      settlementDate: ctx.settlementDate,
    }),
    earnings: { lines: earn.map((l) => compact(l)), total: totalA },
    deductions: { lines: ded.map((l) => compact(l)), total: totalB },
    net: compact({
      aMinusB,
      deductionCap: fnf.deductionCap,
      deductionsFromWages: fnf.deductionsFromWages,
      setOffAgainstGratuity: fnf.setOffAgainstNonWageDues,
      recoverableFromEmployee: fnf.recoverableFromEmployee,
      recoverableInWords: fnf.recoverableFromEmployee > 0 ? amountInWords(fnf.recoverableFromEmployee) : undefined,
      netPayable: fnf.netSettlement,
      netPayableInWords: amountInWords(fnf.netSettlement),
    }),
    dueDates: { ...fnf.dueDates },
    payment: ctx.payment ? compact({ ...ctx.payment }) : undefined,
    annexure: compact({
      leaveBalanceDays: ctx.leaveBalanceDays,
      gratuity: {
        eligible: fnf.gratuity.eligible,
        serviceYears: fnf.gratuity.service.years,
        serviceMonths: fnf.gratuity.service.months,
        serviceDays: fnf.gratuity.service.days,
        yearsCounted: fnf.gratuity.completedYearsCounted,
        formula: fnf.gratuity.formula,
        taxExempt: fnf.gratuity.taxExempt,
        taxable: fnf.gratuity.taxable,
      },
      clearances: ctx.clearances?.map((c) => compact({ ...c })),
    }),
    acknowledgement:
      'I acknowledge receipt of the amount stated above in full and final settlement of my dues and have no further claims against the employer.',
    signatories: ['Employee', 'HR', 'Approver (MD)'],
    flags,
  });
}
