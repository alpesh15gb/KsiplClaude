// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * Run-level reports: salary register (Form IV aligned), bank transfer file (generic CSV),
 * month-on-month variance report and payroll summary (rules Chapter 1 s.6.4, s.8; spec 9.6).
 * Pure and JSON-serialisable.
 */
import { roundHalfUp } from '../money';
import type { EmployeeProfile, MonthlyPayResult, PayLineKind } from '../types';
import { monthLabelShort } from './payslip';

const r2 = (x: number) => roundHalfUp(x, 2);

/** Employee master row for reports: the engine profile plus optional org fields. */
export type ReportEmployee = EmployeeProfile & { branch?: string; costCentre?: string };

/** Employees by id (array matched on `id`, falling back to the same index; or a record keyed by id). */
export type EmployeeLookup = ReportEmployee[] | Record<string, ReportEmployee>;

function findEmployee(employees: EmployeeLookup | undefined, result: MonthlyPayResult, index: number): ReportEmployee | undefined {
  if (!employees) return undefined;
  if (Array.isArray(employees)) {
    if (result.employeeId) {
      const hit = employees.find((e) => e.id === result.employeeId);
      if (hit) return hit;
      return undefined;
    }
    return employees[index];
  }
  return result.employeeId ? employees[result.employeeId] : undefined;
}

function keyOf(r: MonthlyPayResult, i: number): string {
  return r.employeeId ?? `#${i}`;
}

// ---------------------------------------------------------------------------------------------
// Salary register
// ---------------------------------------------------------------------------------------------

export interface RegisterColumn {
  code: string;
  label: string;
  kind: PayLineKind;
}

export interface SalaryRegisterRow {
  employeeId?: string;
  employeeCode?: string;
  name?: string;
  department?: string;
  branch?: string;
  month: string;
  periodDays: number;
  paidDays: number;
  lopDays: number;
  /** Full monthly rates by earning code (Form IV "rate of wages"). */
  rates: Record<string, number>;
  /** Amounts by column code (earnings, deductions, employer, memo). */
  amounts: Record<string, number>;
  gross: number;
  totalDeductions: number;
  roundingAdjustment: number;
  netPay: number;
  employerCost: number;
  flags: string[];
}

export interface SalaryRegister {
  months: string[];
  columns: RegisterColumn[];
  rows: SalaryRegisterRow[];
  totals: {
    headcount: number;
    amounts: Record<string, number>;
    gross: number;
    totalDeductions: number;
    roundingAdjustment: number;
    netPay: number;
    employerCost: number;
  };
}

const KIND_ORDER: PayLineKind[] = ['earning', 'deduction', 'employer', 'memo'];

/** Salary register: one row per result, one column per component code found in any result. */
export function buildSalaryRegister(results: MonthlyPayResult[], employees?: EmployeeLookup): SalaryRegister {
  const cols = new Map<string, RegisterColumn>();
  for (const r of results) for (const l of r.lines) if (!cols.has(`${l.kind}:${l.code}`)) cols.set(`${l.kind}:${l.code}`, { code: l.code, label: l.label, kind: l.kind });
  const columns = [...cols.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  // Codes are unique per kind; a code used under two kinds (rare) is prefixed with the kind.
  const dup = new Set(columns.map((c) => c.code).filter((c, i, a) => a.indexOf(c) !== i));
  const colKey = (kind: PayLineKind, code: string) => (dup.has(code) ? `${kind}:${code}` : code);
  const outCols = columns.map((c) => ({ ...c, code: colKey(c.kind, c.code) }));

  const totals: Record<string, number> = Object.fromEntries(outCols.map((c) => [c.code, 0]));
  const rows: SalaryRegisterRow[] = results.map((r, i) => {
    const e = findEmployee(employees, r, i);
    const amounts: Record<string, number> = {};
    const rates: Record<string, number> = {};
    for (const l of r.lines) {
      const k = colKey(l.kind, l.code);
      amounts[k] = r2((amounts[k] ?? 0) + l.amount);
      totals[k] = r2(totals[k] + l.amount);
      if (l.kind === 'earning' && l.rate !== undefined) rates[l.code] = l.rate;
    }
    return compact({
      employeeId: r.employeeId ?? e?.id,
      employeeCode: e?.code,
      name: e?.name,
      department: e?.department,
      branch: e?.branch,
      month: r.month,
      periodDays: r.periodDays,
      paidDays: r.paidDays,
      lopDays: r.lopDays,
      rates,
      amounts,
      gross: r.gross,
      totalDeductions: r.totalDeductions,
      roundingAdjustment: r.roundingAdjustment,
      netPay: r.netPay,
      employerCost: r.employerCost,
      flags: [...r.flags],
    });
  });
  const sum = (f: (r: MonthlyPayResult) => number) => r2(results.reduce((a, r) => a + f(r), 0));
  return {
    months: [...new Set(results.map((r) => r.month))].sort(),
    columns: outCols,
    rows,
    totals: {
      headcount: results.length,
      amounts: totals,
      gross: sum((r) => r.gross),
      totalDeductions: sum((r) => r.totalDeductions),
      roundingAdjustment: sum((r) => r.roundingAdjustment),
      netPay: sum((r) => r.netPay),
      employerCost: sum((r) => r.employerCost),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Bank transfer file
// ---------------------------------------------------------------------------------------------

export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_REGEX = /^[0-9A-Z]{5,35}$/;

export interface BankTransferRow {
  employeeId?: string;
  employeeCode?: string;
  beneficiaryName?: string;
  accountNumber?: string;
  ifsc?: string;
  amount: number;
  email?: string;
  mobile?: string;
}

export interface BankTransferOptions {
  template: 'generic';
  /** Narration on every record, e.g. "Salary Dec 2026". Default: "Salary <Mon YYYY>" from `month`, else "Salary". */
  narration?: string;
  month?: string;
  debitAccount?: string;
  /** Keep rows with validation errors in the file (default false: they are left out and listed in `issues`). */
  includeInvalid?: boolean;
}

export type BankIssueCode =
  | 'IFSC_MISSING'
  | 'IFSC_INVALID'
  | 'ACCOUNT_MISSING'
  | 'ACCOUNT_INVALID'
  | 'NAME_MISSING'
  | 'NET_ZERO_OR_NEGATIVE'
  | 'DEBIT_ACCOUNT_MISSING';

export interface BankIssue {
  /** 0-based index into the input rows; -1 for file-level issues. */
  index: number;
  employeeId?: string;
  employeeCode?: string;
  code: BankIssueCode;
  message: string;
}

export interface BankTransferFile {
  template: 'generic';
  fileName: string;
  csv: string;
  header: string[];
  recordCount: number;
  /** Total of the records in the file, 2 decimals. */
  totalAmount: number;
  totalAmountText: string;
  /** Rows left out of the file (validation errors), by input index. */
  excluded: number[];
  issues: BankIssue[];
  valid: boolean;
}

/** Bank rows from engine results and the employee master (net pay, name, account, IFSC). */
export function bankTransferRows(results: MonthlyPayResult[], employees?: EmployeeLookup): BankTransferRow[] {
  return results.map((r, i) => {
    const e = findEmployee(employees, r, i);
    return compact({
      employeeId: r.employeeId ?? e?.id,
      employeeCode: e?.code,
      beneficiaryName: e?.name,
      accountNumber: e?.bankAccount,
      ifsc: e?.ifsc,
      amount: r.netPay,
    });
  });
}

function csvField(v: string): string {
  // Neutralise spreadsheet formula injection, then quote when needed.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Generic bank transfer CSV (spec 9.6: beneficiary name, account number, IFSC, amount with 2 decimals,
 * narration). Validates IFSC (^[A-Z]{4}0[A-Z0-9]{6}$), account, name and amount; invalid rows are left
 * out unless `includeInvalid`. Record count and total cover the rows in the file.
 */
export function buildBankTransferCsv(rows: BankTransferRow[], opts: BankTransferOptions): BankTransferFile {
  if (opts.template !== 'generic') throw new Error(`Unsupported bank template: ${String(opts.template)}`);
  const narration = (opts.narration ?? (opts.month ? `Salary ${monthLabelShort(opts.month)}` : 'Salary')).slice(0, 140);
  const debit = opts.debitAccount?.replace(/\s+/g, '') ?? '';
  const issues: BankIssue[] = [];
  if (!debit) issues.push({ index: -1, code: 'DEBIT_ACCOUNT_MISSING', message: 'Debit account not given' });

  const header = ['Sr No', 'Employee Code', 'Beneficiary Name', 'Account Number', 'IFSC', 'Amount', 'Narration', 'Debit Account'];
  const lines: string[] = [header.join(',')];
  const excluded: number[] = [];
  let paise = BigInt(0);
  let count = 0;
  rows.forEach((row, index) => {
    const who = compact({ employeeId: row.employeeId, employeeCode: row.employeeCode });
    const add = (code: BankIssueCode, message: string) => issues.push({ index, ...who, code, message });
    const ifsc = (row.ifsc ?? '').replace(/\s+/g, '').toUpperCase();
    const acc = (row.accountNumber ?? '').replace(/\s+/g, '').toUpperCase();
    const name = (row.beneficiaryName ?? '').trim();
    const amount = r2(row.amount);
    let bad = false;
    if (!ifsc) (add('IFSC_MISSING', 'IFSC missing'), (bad = true));
    else if (!IFSC_REGEX.test(ifsc)) (add('IFSC_INVALID', `IFSC ${ifsc} does not match the 11-character format`), (bad = true));
    if (!acc) (add('ACCOUNT_MISSING', 'Bank account number missing'), (bad = true));
    else if (!ACCOUNT_REGEX.test(acc)) (add('ACCOUNT_INVALID', 'Bank account number must be 5-35 letters or digits'), (bad = true));
    if (!name) (add('NAME_MISSING', 'Beneficiary name missing'), (bad = true));
    if (!(amount > 0)) (add('NET_ZERO_OR_NEGATIVE', `Net pay ${amount.toFixed(2)} is zero or negative`), (bad = true));
    if (bad && !opts.includeInvalid) {
      excluded.push(index);
      return;
    }
    count += 1;
    paise += BigInt(Math.round(amount * 100));
    lines.push(
      [String(count), row.employeeCode ?? row.employeeId ?? '', name, acc, ifsc, amount.toFixed(2), narration, debit].map(csvField).join(','),
    );
  });
  const totalAmount = Number(paise) / 100;
  const tag = opts.month ? opts.month.replace('-', '') : 'run';
  return {
    template: 'generic',
    fileName: `salary_transfer_${tag}.csv`,
    csv: `${lines.join('\r\n')}\r\n`,
    header,
    recordCount: count,
    totalAmount,
    totalAmountText: totalAmount.toFixed(2),
    excluded,
    issues,
    valid: issues.length === 0,
  };
}

// ---------------------------------------------------------------------------------------------
// Variance report
// ---------------------------------------------------------------------------------------------

export interface ComponentVariance {
  code: string;
  label: string;
  kind: PayLineKind;
  previous: number;
  current: number;
  diff: number;
  pct: number | null;
}

export interface VarianceRow {
  employeeId: string;
  status: 'continuing' | 'joiner' | 'exit';
  previousGross: number;
  currentGross: number;
  grossDiff: number;
  grossPct: number | null;
  previousNet: number;
  currentNet: number;
  netDiff: number;
  netPct: number | null;
  exceedsThreshold: boolean;
  /** Plain reasons the data shows: paid days, LOP, rate revision, arrears, new / dropped components. */
  reasons: string[];
  components: ComponentVariance[];
}

export interface VarianceReport {
  currentMonth?: string;
  previousMonth?: string;
  thresholdPct: number;
  rows: VarianceRow[];
  summary: {
    continuing: number;
    joiners: number;
    exits: number;
    aboveThreshold: number;
    previousGross: number;
    currentGross: number;
    previousNet: number;
    currentNet: number;
    netDiff: number;
    /** Top 5 by absolute net difference. */
    top: Array<{ employeeId: string; netDiff: number; netPct: number | null }>;
  };
}

const pctOf = (diff: number, base: number): number | null => (base === 0 ? null : r2((diff / Math.abs(base)) * 100));

function lineMap(r?: MonthlyPayResult): Map<string, { label: string; kind: PayLineKind; amount: number; rate?: number }> {
  const m = new Map<string, { label: string; kind: PayLineKind; amount: number; rate?: number }>();
  for (const l of r?.lines ?? []) {
    if (l.kind === 'memo') continue;
    const k = `${l.kind}:${l.code}`;
    const prev = m.get(k);
    m.set(k, { label: l.label, kind: l.kind, amount: r2((prev?.amount ?? 0) + l.amount), rate: l.rate ?? prev?.rate });
  }
  return m;
}

/**
 * Month-on-month variance per employee and component. A row exceeds the threshold when the absolute
 * net-pay change is above `thresholdPct` % of last month's net (spec 9.6 default 10%); joiners and exits
 * are always listed and flagged.
 */
export function buildVarianceReport(current: MonthlyPayResult[], previous: MonthlyPayResult[], thresholdPct = 10): VarianceReport {
  const cur = new Map(current.map((r, i) => [keyOf(r, i), r]));
  const prev = new Map(previous.map((r, i) => [keyOf(r, i), r]));
  const ids = [...new Set([...cur.keys(), ...prev.keys()])];
  const rows: VarianceRow[] = ids.map((id) => {
    const c = cur.get(id);
    const p = prev.get(id);
    const status: VarianceRow['status'] = c && p ? 'continuing' : c ? 'joiner' : 'exit';
    const pg = p?.gross ?? 0;
    const cg = c?.gross ?? 0;
    const pn = p?.netPay ?? 0;
    const cn = c?.netPay ?? 0;
    const netDiff = r2(cn - pn);
    const netPct = pctOf(netDiff, pn);
    const reasons: string[] = [];
    if (status === 'joiner') reasons.push('New in this run (joiner or first payroll)');
    if (status === 'exit') reasons.push('Not in this run (exit, hold or skipped)');
    const pm = lineMap(p);
    const cm = lineMap(c);
    const components: ComponentVariance[] = [];
    for (const k of new Set([...pm.keys(), ...cm.keys()])) {
      const a = pm.get(k);
      const b = cm.get(k);
      const diff = r2((b?.amount ?? 0) - (a?.amount ?? 0));
      if (diff === 0) continue;
      const meta = (b ?? a)!;
      components.push({ code: k.split(':')[1], label: meta.label, kind: meta.kind, previous: a?.amount ?? 0, current: b?.amount ?? 0, diff, pct: pctOf(diff, a?.amount ?? 0) });
      if (status === 'continuing') {
        if (a && b && a.rate !== undefined && b.rate !== undefined && a.rate !== b.rate) reasons.push(`Rate of ${meta.label} changed ${a.rate} -> ${b.rate}`);
        else if (!a && meta.kind === 'earning') reasons.push(`New earning ${meta.label}`);
        else if (!b && meta.kind === 'earning') reasons.push(`${meta.label} not paid this month`);
      }
    }
    if (c && p) {
      if (c.paidDays !== p.paidDays) reasons.push(`Paid days ${p.paidDays} -> ${c.paidDays}`);
      if (c.lopDays !== p.lopDays) reasons.push(`LOP days ${p.lopDays} -> ${c.lopDays}`);
      if (c.flags.includes('ARREARS_PF_IN_ORIGINAL_MONTHS')) reasons.push('Arrears paid this month');
      if (c.flags.includes('DEDUCTION_CAP_APPLIED')) reasons.push('Deductions held by the 50% cap');
    }
    const exceeds = status !== 'continuing' ? true : netPct === null ? netDiff !== 0 : Math.abs(netPct) > thresholdPct;
    return {
      employeeId: id,
      status,
      previousGross: pg,
      currentGross: cg,
      grossDiff: r2(cg - pg),
      grossPct: pctOf(r2(cg - pg), pg),
      previousNet: pn,
      currentNet: cn,
      netDiff,
      netPct,
      exceedsThreshold: exceeds,
      reasons,
      components,
    };
  });
  const sum = (f: (r: VarianceRow) => number) => r2(rows.reduce((a, r) => a + f(r), 0));
  const top = [...rows]
    .sort((a, b) => Math.abs(b.netDiff) - Math.abs(a.netDiff))
    .slice(0, 5)
    .map((r) => ({ employeeId: r.employeeId, netDiff: r.netDiff, netPct: r.netPct }));
  return compact({
    currentMonth: current[0]?.month,
    previousMonth: previous[0]?.month,
    thresholdPct,
    rows,
    summary: {
      continuing: rows.filter((r) => r.status === 'continuing').length,
      joiners: rows.filter((r) => r.status === 'joiner').length,
      exits: rows.filter((r) => r.status === 'exit').length,
      aboveThreshold: rows.filter((r) => r.exceedsThreshold).length,
      previousGross: sum((r) => r.previousGross),
      currentGross: sum((r) => r.currentGross),
      previousNet: sum((r) => r.previousNet),
      currentNet: sum((r) => r.currentNet),
      netDiff: sum((r) => r.netDiff),
      top,
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Payroll summary
// ---------------------------------------------------------------------------------------------

export interface SummaryTotals {
  headcount: number;
  gross: number;
  totalDeductions: number;
  netPay: number;
  employerCost: number;
  pf: { ee: number; vpf: number; erEps: number; erEpf: number; edli: number; admin: number; total: number };
  esi: { ee: number; er: number; total: number };
  pt: number;
  lwf: { ee: number; er: number; total: number };
  tds: number;
  otherDeductions: number;
  /** PF + ESI + PT + LWF + TDS (employee and employer shares). */
  statutoryTotal: number;
  gratuityProvision: number;
  roundingAdjustment: number;
}

export interface PayrollSummary extends SummaryTotals {
  months: string[];
  /** Employees with at least one flag, and counts per flag. */
  flaggedEmployees: number;
  flagCounts: Record<string, number>;
  byDepartment?: Record<string, SummaryTotals>;
  byBranch?: Record<string, SummaryTotals>;
  byState?: Record<string, SummaryTotals>;
}

function totalsOf(results: MonthlyPayResult[]): SummaryTotals {
  const s = (f: (r: MonthlyPayResult) => number) => r2(results.reduce((a, r) => a + f(r), 0));
  const pf = {
    ee: s((r) => r.pf.ee),
    vpf: s((r) => r.pf.vpf),
    erEps: s((r) => r.pf.erEps),
    erEpf: s((r) => r.pf.erEpf),
    edli: s((r) => r.pf.edli),
    admin: s((r) => r.pf.admin),
    total: 0,
  };
  pf.total = r2(pf.ee + pf.vpf + pf.erEps + pf.erEpf + pf.edli + pf.admin);
  const esi = { ee: s((r) => r.esi.ee), er: s((r) => r.esi.er), total: 0 };
  esi.total = r2(esi.ee + esi.er);
  const lwf = { ee: s((r) => r.lwf.ee), er: s((r) => r.lwf.er), total: 0 };
  lwf.total = r2(lwf.ee + lwf.er);
  const pt = s((r) => r.professionalTax.amount);
  const tds = s((r) => r.tds?.monthlyTds ?? 0);
  return {
    headcount: results.length,
    gross: s((r) => r.gross),
    totalDeductions: s((r) => r.totalDeductions),
    netPay: s((r) => r.netPay),
    employerCost: s((r) => r.employerCost),
    pf,
    esi,
    pt,
    lwf,
    tds,
    otherDeductions: s((r) => r.otherDeductions.reduce((a, d) => a + d.deducted, 0)),
    statutoryTotal: r2(pf.total + esi.total + pt + lwf.total + tds),
    gratuityProvision: s((r) => r.employerContributions.gratuityProvision),
    roundingAdjustment: s((r) => r.roundingAdjustment),
  };
}

function groupBy(results: MonthlyPayResult[], employees: EmployeeLookup, f: (e: ReportEmployee) => string | undefined): Record<string, SummaryTotals> | undefined {
  const groups = new Map<string, MonthlyPayResult[]>();
  let any = false;
  results.forEach((r, i) => {
    const e = findEmployee(employees, r, i);
    const k = e ? f(e) : undefined;
    if (k) any = true;
    const key = k ?? 'Unassigned';
    groups.set(key, [...(groups.get(key) ?? []), r]);
  });
  if (!any) return undefined;
  return Object.fromEntries([...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, rs]) => [k, totalsOf(rs)]));
}

/** Run totals (spec 9.6 step 5 approval screen), with department / branch / state splits when employees are given. */
export function buildPayrollSummary(results: MonthlyPayResult[], employees?: EmployeeLookup): PayrollSummary {
  const flagCounts: Record<string, number> = {};
  for (const r of results) for (const f of new Set(r.flags)) flagCounts[f] = (flagCounts[f] ?? 0) + 1;
  return compact({
    months: [...new Set(results.map((r) => r.month))].sort(),
    ...totalsOf(results),
    flaggedEmployees: results.filter((r) => r.flags.length > 0).length,
    flagCounts,
    byDepartment: employees ? groupBy(results, employees, (e) => e.department) : undefined,
    byBranch: employees ? groupBy(results, employees, (e) => e.branch) : undefined,
    byState: employees ? groupBy(results, employees, (e) => e.state) : undefined,
  });
}

function compact<T extends object>(o: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as T;
}
