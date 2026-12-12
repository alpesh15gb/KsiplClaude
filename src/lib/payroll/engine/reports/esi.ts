// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * ESIC monthly contribution (MC) upload / Form 2 monthly return (rules Chapter 4, sections 5.3 and 6;
 * payroll-rates.json esi.mc_upload_fields, esi.reason_codes, esi.mid_month_leaver_rule).
 *
 * Columns: IP Number, IP Name, No. of days for which wages paid/payable, Total Monthly Wages,
 * Reason Code for Zero working days, Last Working Day (DD/MM/YYYY, only when days = 0 and the reason
 * requires it). The portal wants an Excel 97-2003 .xls with every cell formatted as Text: `table`
 * holds all cells as strings for a writer to drop into that template; `csv` is a convenience copy.
 *
 * Pure function; output is plain JSON.
 */
import { monthEnd, parseMonth } from '../dates';
import { roundHalfUp } from '../money';
import { researchedRatesJson } from '../rates/default';
import type { EmployeeProfile, MonthlyPayResult } from '../types';
import type { ReportIssue } from './ecr';

interface ReasonCodeInfo {
  label: string;
  lwd_required: boolean;
  allowed_months?: number[];
}

const FALLBACK_LABELS = [
  'IP Number',
  'IP Name',
  'No of Days for which wages paid/payable during the month',
  'Total Monthly Wages',
  'Reason Code for Zero workings days',
  'Last Working Day',
];

const esiJson = (researchedRatesJson as unknown as { esi?: { mc_upload_fields?: Array<{ order: number; label: string }>; reason_codes?: Record<string, ReasonCodeInfo> } }).esi ?? {};

/** Reason codes for zero days, from the ESIC template (via payroll-rates.json). */
export const ESI_REASON_CODES: Record<number, ReasonCodeInfo> = Object.fromEntries(
  Object.entries(esiJson.reason_codes ?? {}).map(([k, v]) => [Number(k), v]),
);

export const ESI_MC_HEADER: string[] = esiJson.mc_upload_fields?.length
  ? [...esiJson.mc_upload_fields].sort((a, b) => a.order - b.order).map((f) => f.label)
  : FALLBACK_LABELS;

/** Named reason codes used by the derivation. */
export const ESI_REASON = { NONE: 0, ON_LEAVE: 1, LEFT_SERVICE: 2, RETIRED: 3, OUT_OF_COVERAGE: 4, EXPIRED: 5, NON_IMPLEMENTED_AREA: 6, RETRENCHMENT: 10, NO_WORK: 11 } as const;

export interface EsiMcRow {
  employeeId?: string;
  ipNumber: string;
  ipName: string;
  daysPaid: number;
  totalMonthlyWages: number;
  reasonCode: number;
  reasonLabel: string;
  /** DD/MM/YYYY, or '' when not required. */
  lastWorkingDay: string;
  /** How the reason code was decided. */
  reasonSource: 'paid_days' | 'input' | 'derived';
  ee: number;
  er: number;
}

export interface EsiContributionResult {
  month: string;
  header: string[];
  rows: EsiMcRow[];
  /** Header plus one row per IP, every cell a string (the template is all-Text). */
  table: string[][];
  csv: string;
  totals: { ips: number; wages: number; ee: number; er: number; total: number };
  skipped: Array<{ employeeId?: string; name?: string; reason: string }>;
  errors: ReportIssue[];
  warnings: ReportIssue[];
  valid: boolean;
}

export interface EsiContributionRow {
  employee: EmployeeProfile;
  result: MonthlyPayResult;
  /** ISO date; defaults to employee.lwd. */
  lastWorkingDay?: string;
  /** Explicit reason code for zero days (overrides the derivation). */
  reasonCode?: number;
}

function ddmmyyyy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
}

function fmtAmount(x: number): string {
  return Number.isInteger(x) ? String(x) : x.toFixed(2);
}

function csvCell(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Build the MC upload rows. Employees not covered by ESI are skipped, unless an explicit reason code
 * is given (e.g. 4 Out of Coverage in an April/October wage month, or 2 Left Service).
 *
 * Zero-day reason derivation (when no reasonCode is given): last working day (input or employee.lwd)
 * on or before the month end -> 2 Left Service with that LWD; full-month loss of pay while on the
 * rolls -> 1 On Leave; otherwise 11 No Work (flagged as a warning to confirm). Rows with paid days
 * get reason 0 and a blank LWD, even in the month of leaving (mid-month leaver rule).
 */
export function buildEsiContribution(rows: EsiContributionRow[], opts: { month?: string } = {}): EsiContributionResult {
  const month = opts.month ?? rows[0]?.result.month ?? '';
  const mEnd = month ? monthEnd(month) : '';
  const mNum = month ? parseMonth(month).m : 0;
  const errors: ReportIssue[] = [];
  const warnings: ReportIssue[] = [];
  const skipped: EsiContributionResult['skipped'] = [];
  const out: EsiMcRow[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    const { employee: emp, result: r } = row;
    const employeeId = emp.id ?? emp.code ?? r.employeeId;
    const ip = (emp.esicIp ?? '').trim();
    const ctx = { employeeId, uan: emp.uan };
    if (!r.esi.covered && row.reasonCode == null) {
      skipped.push({ employeeId, name: emp.name, reason: 'not covered by ESI' });
      continue;
    }
    if (month && emp.doj > mEnd) {
      skipped.push({ employeeId, name: emp.name, reason: `joined after ${month}` });
      continue;
    }
    if (r.month !== month) errors.push({ ...ctx, code: 'MONTH_MISMATCH', message: `result is for ${r.month}, return is for ${month}` });
    if (!/^\d{10}$/.test(ip)) errors.push({ ...ctx, field: 'ip_number', code: 'IP_INVALID', message: `IP number '${ip}' must be 10 digits` });
    else if (seen.has(ip)) errors.push({ ...ctx, field: 'ip_number', code: 'IP_DUPLICATE', message: `IP number ${ip} appears more than once` });
    seen.add(ip);

    const rawName = emp.name ?? '';
    const ipName = rawName.replace(/[^A-Za-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!ipName) errors.push({ ...ctx, field: 'ip_name', code: 'NAME_MISSING', message: 'IP name is blank' });
    else if (ipName !== rawName.trim()) warnings.push({ ...ctx, field: 'ip_name', code: 'NAME_CLEANED', message: `IP name '${rawName}' changed to '${ipName}' (letters and spaces only)` });

    const days = Math.max(0, Math.ceil(r.paidDays - 1e-9));
    const wages = days > 0 ? roundHalfUp(r.esi.esiWages, 2) : 0;
    if (days === 0 && r.esi.esiWages > 0) warnings.push({ ...ctx, code: 'WAGES_WITH_ZERO_DAYS', message: `ESI wages ${r.esi.esiWages} reported as 0 because paid days are 0` });

    let reasonCode = 0;
    let reasonSource: EsiMcRow['reasonSource'] = 'paid_days';
    let lwdIso = '';
    const lwdInput = row.lastWorkingDay ?? emp.lwd;
    if (days > 0) {
      if (row.reasonCode != null && row.reasonCode !== 0) {
        warnings.push({ ...ctx, field: 'reason_code', code: 'REASON_IGNORED', message: `reason code ${row.reasonCode} ignored: paid days > 0 need reason 0` });
      }
    } else if (row.reasonCode != null) {
      reasonCode = row.reasonCode;
      reasonSource = 'input';
    } else {
      reasonSource = 'derived';
      if (lwdInput && lwdInput <= mEnd) reasonCode = ESI_REASON.LEFT_SERVICE;
      else if (r.employedDays > 0 && r.lopDays >= r.employedDays) reasonCode = ESI_REASON.ON_LEAVE;
      else {
        reasonCode = ESI_REASON.NO_WORK;
        warnings.push({ ...ctx, field: 'reason_code', code: 'REASON_GUESSED', message: 'zero paid days with no exit or leave recorded: reason 11 (No Work) assumed; confirm' });
      }
    }
    const info = ESI_REASON_CODES[reasonCode];
    if (!info) errors.push({ ...ctx, field: 'reason_code', code: 'REASON_UNKNOWN', message: `unknown reason code ${reasonCode}` });
    if (days === 0 && info) {
      if (info.allowed_months && !info.allowed_months.includes(mNum)) {
        errors.push({ ...ctx, field: 'reason_code', code: 'REASON_MONTH', message: `reason ${reasonCode} (${info.label}) is allowed only in months ${info.allowed_months.join(', ')}` });
      }
      if (info.lwd_required) {
        if (!lwdInput) errors.push({ ...ctx, field: 'last_working_day', code: 'LWD_MISSING', message: `reason ${reasonCode} (${info.label}) needs the last working day` });
        else lwdIso = lwdInput;
      }
      if (reasonCode === 0) warnings.push({ ...ctx, field: 'reason_code', code: 'ZERO_DAYS_REASON_0', message: 'zero paid days reported with reason 0 (Without Reason)' });
    }
    out.push({
      employeeId,
      ipNumber: ip,
      ipName,
      daysPaid: days,
      totalMonthlyWages: wages,
      reasonCode,
      reasonLabel: info?.label ?? '',
      lastWorkingDay: lwdIso ? ddmmyyyy(lwdIso) : '',
      reasonSource,
      ee: r.esi.ee,
      er: r.esi.er,
    });
  }

  const header = ESI_MC_HEADER;
  const body = out.map((x) => [x.ipNumber, x.ipName, String(x.daysPaid), fmtAmount(x.totalMonthlyWages), String(x.reasonCode), x.lastWorkingDay]);
  const table = [header, ...body];
  const ee = out.reduce((a, x) => a + x.ee, 0);
  const er = out.reduce((a, x) => a + x.er, 0);
  return {
    month,
    header,
    rows: out,
    table,
    csv: table.map((r) => r.map(csvCell).join(',')).join('\n'),
    totals: { ips: out.length, wages: roundHalfUp(out.reduce((a, x) => a + x.totalMonthlyWages, 0), 2), ee, er, total: ee + er },
    skipped,
    errors,
    warnings,
    valid: errors.length === 0,
  };
}
