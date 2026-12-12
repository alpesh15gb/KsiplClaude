// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * EPFO ECR 2.0 member files (rules Chapter 3, sections 6-7; Part B5; payroll-rates.json pf.ecr, pf.arrears).
 *
 * - Monthly ECR: plain text, one line per member, fields joined by the literal `#~#`, no header,
 *   integer amounts, 11 fields: UAN, name, gross wages, EPF wages, EPS wages, EDLI wages,
 *   EPF (EE) contribution remitted, EPS contribution remitted, EPF-EPS difference (ER) remitted,
 *   NCP days, refund of advances.
 * - Field 7 (EE share) includes VPF, as the ECR file structure requires.
 * - Field 9 is the employer EPF share (employer total minus EPS), never round(3.67% x wages).
 * - Admin charges are not in the member file; they appear in the challan totals (A/c 2), with the
 *   establishment minimum applied through pfAdminForEstablishment.
 * - Excluded / non-PF employees are skipped (listed in `skipped`).
 *
 * Pure functions; the outputs are plain JSON.
 */
import { ageOn, monthEnd, monthStart } from '../dates';
import { roundHalfUp } from '../money';
import { defaultRates } from '../rates/default';
import { pickVersion, versionSegments } from '../rates/resolve';
import type { StatutoryRates } from '../rates/types';
import type { ArrearsResult } from '../arrears';
import { pfAdminForEstablishment } from '../statutory/pf';
import type { EmployeeProfile, MonthlyPayResult } from '../types';

export const ECR_SEPARATOR = '#~#';

export interface ReportIssue {
  code: string;
  message: string;
  uan?: string;
  employeeId?: string;
  field?: string;
}

export interface EcrLine {
  employeeId?: string;
  uan: string;
  memberName: string;
  grossWages: number;
  epfWages: number;
  epsWages: number;
  edliWages: number;
  /** Field 7: statutory employee share plus VPF. */
  epfContribution: number;
  /** VPF part of field 7 (memo, not a separate ECR field). */
  vpf: number;
  epsContribution: number;
  /** Field 9: employer EPF share (EPF-EPS difference). */
  epfEpsDiff: number;
  ncpDays: number;
  refundOfAdvances: number;
  /** EDLI contribution (challan A/c 21; not in the member file). */
  edliContribution: number;
  /** The line as written in the text file. */
  text: string;
}

export interface EcrChallanTotals {
  /** A/c 1: EE (incl. VPF) + ER EPF. */
  ac1: number;
  /** A/c 2: EPF admin charges (0.5% of EPF wages, establishment minimum applied). */
  ac2: number;
  /** A/c 10: EPS. */
  ac10: number;
  /** A/c 21: EDLI. */
  ac21: number;
  /** A/c 22: EDLI admin (nil). */
  ac22: number;
  total: number;
}

export interface EcrTotals {
  members: number;
  grossWages: number;
  epfWages: number;
  epsWages: number;
  edliWages: number;
  eeShare: number;
  vpf: number;
  erEpf: number;
  eps: number;
  edli: number;
  accounts: EcrChallanTotals;
}

export interface EcrResult {
  month: string;
  text: string;
  lines: EcrLine[];
  totals: EcrTotals;
  skipped: Array<{ employeeId?: string; name?: string; reason: string }>;
  errors: ReportIssue[];
  warnings: ReportIssue[];
  /** True when there are no errors (lines with errors are still written to `text`). */
  valid: boolean;
}

export interface EcrOptions {
  rates?: StatutoryRates;
  /** Wage month; defaults to the month of the first result. */
  month?: string;
  /** Refund of advances (field 11) by UAN or employee id. Default 0. */
  refunds?: Record<string, number>;
}

export function ecrMemberName(name: string | undefined): string {
  return (name ?? '').replace(/[#~]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
}

const UAN_RE = /^\d{12}$/;

function toInt(x: number, field: string, ctx: { uan?: string; employeeId?: string }, warnings: ReportIssue[]): number {
  const n = Number.isFinite(x) ? roundHalfUp(x) : 0;
  if (Number.isFinite(x) && Math.abs(n - x) > 1e-9) {
    warnings.push({ ...ctx, field, code: 'ROUNDED', message: `${field} ${x} rounded to ${n} (ECR amounts are integers)` });
  }
  return n;
}

interface MonthCeilings {
  eps: number;
  edli: number;
  epsAgeLimit: number;
  epsRate: number;
  subsidyRate: number;
  subsidyPivot: number;
}

/** Highest ceiling in force on any day of the month (Sept 2026 split month: the new ceiling applies from the 17th). */
function monthCeilings(rates: StatutoryRates, month: string): MonthCeilings {
  const segs = versionSegments(rates.pf, monthStart(month), monthEnd(month), 'PF');
  const p = pickVersion(rates.pf, monthEnd(month), 'PF');
  return {
    eps: Math.max(...segs.map((s) => s.version.epsWageCeiling)),
    edli: Math.max(...segs.map((s) => s.version.edliWageCeiling)),
    epsAgeLimit: p.epsAgeLimit,
    epsRate: p.epsRate,
    subsidyRate: p.govtEpsSubsidyRate ?? 0.0116,
    subsidyPivot: p.govtEpsSubsidyWageCap ?? 15000,
  };
}

/**
 * Monthly ECR 2.0 member file and challan totals.
 * Validations (pf.ecr.validations): UAN 12 digits; EPS wages <= EPF wages and <= ceiling; EDLI wages
 * <= ceiling; EPS <= round(8.33% x EPS wages) (+1.16% on the excess for higher pension); EPF wages
 * <= gross; NCP days an integer 0-31; EPS nil at age 58+; EPS wages nil when EPF wages are nil.
 */
export function buildEcr(rows: Array<{ employee: EmployeeProfile; result: MonthlyPayResult }>, opts: EcrOptions = {}): EcrResult {
  const rates = opts.rates ?? defaultRates();
  const month = opts.month ?? rows[0]?.result.month ?? '';
  const errors: ReportIssue[] = [];
  const warnings: ReportIssue[] = [];
  const skipped: EcrResult['skipped'] = [];
  const lines: EcrLine[] = [];
  const seen = new Set<string>();
  const ceil = month ? monthCeilings(rates, month) : undefined;

  for (const { employee: emp, result: r } of rows) {
    const employeeId = emp.id ?? emp.code ?? r.employeeId;
    if (!r.pf.applicable || r.pf.option === 'excluded' || emp.pfApplicable === false) {
      skipped.push({ employeeId, name: emp.name, reason: r.pf.option === 'excluded' ? 'excluded employee (no PF)' : 'PF not applicable' });
      continue;
    }
    const uan = (emp.uan ?? '').trim();
    const ctx = { uan: uan || undefined, employeeId };
    if (r.month !== month) {
      errors.push({ ...ctx, code: 'MONTH_MISMATCH', message: `result is for ${r.month}, ECR is for ${month}` });
    }
    if (!UAN_RE.test(uan)) errors.push({ ...ctx, field: 'uan', code: 'UAN_INVALID', message: `UAN '${uan}' must be 12 digits` });
    else if (seen.has(uan)) errors.push({ ...ctx, field: 'uan', code: 'UAN_DUPLICATE', message: `UAN ${uan} appears more than once` });
    seen.add(uan);
    if (month && emp.doj > monthEnd(month)) {
      errors.push({ ...ctx, field: 'uan', code: 'DOJ_AFTER_WAGE_MONTH', message: `date of joining ${emp.doj} is after the wage month ${month}` });
    }
    const memberName = ecrMemberName(emp.name);
    if (!memberName) warnings.push({ ...ctx, field: 'member_name', code: 'NAME_MISSING', message: 'member name is blank' });

    const gross = toInt(r.gross, 'gross_wages', ctx, warnings);
    const epf = toInt(r.pf.pfWages, 'epf_wages', ctx, warnings);
    const epsW = toInt(r.pf.epsWages, 'eps_wages', ctx, warnings);
    const edliW = toInt(r.pf.edliWages, 'edli_wages', ctx, warnings);
    const ee = toInt(r.pf.ee, 'epf_contribution', ctx, warnings);
    const vpf = toInt(r.pf.vpf, 'vpf', ctx, warnings);
    const eps = toInt(r.pf.erEps, 'eps_contribution', ctx, warnings);
    const diff = toInt(r.pf.erEpf, 'epf_eps_diff', ctx, warnings);
    const edli = toInt(r.pf.edli, 'edli_contribution', ctx, warnings);
    const refundRaw = (uan ? opts.refunds?.[uan] : undefined) ?? (employeeId ? opts.refunds?.[employeeId] : undefined) ?? 0;
    const refund = toInt(refundRaw, 'refund_of_advances', ctx, warnings);
    const ncpRaw = r.pf.ncpDays;

    // Validations
    if (epf > gross) errors.push({ ...ctx, field: 'epf_wages', code: 'EPF_GT_GROSS', message: `EPF wages ${epf} exceed gross wages ${gross}` });
    if (epsW > epf) errors.push({ ...ctx, field: 'eps_wages', code: 'EPS_GT_EPF', message: `EPS wages ${epsW} exceed EPF wages ${epf}` });
    if (epf === 0 && epsW > 0) errors.push({ ...ctx, field: 'eps_wages', code: 'EPS_WITHOUT_EPF', message: 'EPS wages entered with nil EPF wages' });
    if (ceil) {
      if (epsW > ceil.eps) {
        if (emp.higherPension) warnings.push({ ...ctx, field: 'eps_wages', code: 'EPS_ABOVE_CEILING_HIGHER_PENSION', message: `EPS wages ${epsW} exceed the ceiling ${ceil.eps} (higher-pension option)` });
        else errors.push({ ...ctx, field: 'eps_wages', code: 'EPS_GT_CEILING', message: `EPS wages ${epsW} exceed the ceiling ${ceil.eps}` });
      }
      if (edliW > ceil.edli) errors.push({ ...ctx, field: 'edli_wages', code: 'EDLI_GT_CEILING', message: `EDLI wages ${edliW} exceed the ceiling ${ceil.edli}` });
      let maxEps = roundHalfUp(ceil.epsRate * epsW);
      if (emp.higherPension) maxEps += roundHalfUp(ceil.subsidyRate * Math.max(0, epsW - ceil.subsidyPivot));
      if (eps > maxEps) errors.push({ ...ctx, field: 'eps_contribution', code: 'EPS_GT_RATE', message: `EPS ${eps} exceeds round(8.33% x ${epsW}) = ${maxEps}` });
      if (ageOn(emp.dob, monthStart(month)) >= ceil.epsAgeLimit && (epsW > 0 || eps > 0)) {
        errors.push({ ...ctx, field: 'eps_contribution', code: 'EPS_AGE_58', message: `member is ${ceil.epsAgeLimit} or older: EPS wages and EPS must be nil` });
      }
    }
    let ncp = ncpRaw;
    if (!Number.isInteger(ncpRaw) || ncpRaw < 0 || ncpRaw > 31) {
      errors.push({ ...ctx, field: 'ncp_days', code: 'NCP_INVALID', message: `NCP days ${ncpRaw} must be a whole number 0-31` });
      ncp = Math.max(0, Math.min(31, Math.round(ncpRaw)));
    }
    if (vpf > 0) warnings.push({ ...ctx, field: 'epf_contribution', code: 'VPF_INCLUDED', message: `EE share ${ee + vpf} includes VPF ${vpf}` });

    const fields = [uan, memberName, gross, epf, epsW, edliW, ee + vpf, eps, diff, ncp, refund];
    lines.push({
      employeeId,
      uan,
      memberName,
      grossWages: gross,
      epfWages: epf,
      epsWages: epsW,
      edliWages: edliW,
      epfContribution: ee + vpf,
      vpf,
      epsContribution: eps,
      epfEpsDiff: diff,
      ncpDays: ncp,
      refundOfAdvances: refund,
      edliContribution: edli,
      text: fields.join(ECR_SEPARATOR),
    });
  }

  const sum = (f: (l: EcrLine) => number) => lines.reduce((a, l) => a + f(l), 0);
  const epfWages = sum((l) => l.epfWages);
  const contributing = lines.filter((l) => l.epfWages > 0).length;
  const eeShare = sum((l) => l.epfContribution);
  const erEpf = sum((l) => l.epfEpsDiff);
  const eps = sum((l) => l.epsContribution);
  const edli = sum((l) => l.edliContribution);
  const ac2 = month ? pfAdminForEstablishment(rates, month, epfWages, contributing) : 0;
  const accounts: EcrChallanTotals = { ac1: eeShare + erEpf, ac2, ac10: eps, ac21: edli, ac22: 0, total: eeShare + erEpf + ac2 + eps + edli };
  return {
    month,
    text: lines.map((l) => l.text).join('\n'),
    lines,
    totals: {
      members: lines.length,
      grossWages: sum((l) => l.grossWages),
      epfWages,
      epsWages: sum((l) => l.epsWages),
      edliWages: sum((l) => l.edliWages),
      eeShare,
      vpf: sum((l) => l.vpf),
      erEpf,
      eps,
      edli,
      accounts,
    },
    skipped,
    errors,
    warnings,
    valid: errors.length === 0,
  };
}

export interface ArrearEcrLine {
  employeeId?: string;
  uan: string;
  memberName: string;
  /** Original wage months covered by this line. */
  wageMonths: string[];
  arrearEpfWages: number;
  arrearEpsWages: number;
  arrearEdliWages: number;
  eeShare: number;
  erEpfShare: number;
  epsShare: number;
  text: string;
}

export interface ArrearEcrResult {
  paidInMonth?: string;
  text: string;
  lines: ArrearEcrLine[];
  totals: { members: number; arrearEpfWages: number; arrearEpsWages: number; arrearEdliWages: number; eeShare: number; erEpfShare: number; epsShare: number; ac1: number; ac10: number };
  skipped: Array<{ employeeId?: string; name?: string; reason: string }>;
  errors: ReportIssue[];
  warnings: ReportIssue[];
  valid: boolean;
}

/**
 * Arrear ECR (rules Chapter 3 section 6; pf.arrears.arrear_ecr_fields): 8 fields joined by `#~#`:
 * UAN, name, arrear EPF wages, arrear EPS wages, arrear EDLI wages, EE share, ER EPF share, EPS share.
 * By default one line per member, summing the original months (each month already recomputed with
 * its own ceiling by computeArrears); `splitByMonth` writes one line per member per original month.
 */
export function buildArrearEcr(
  rows: Array<{ employee: EmployeeProfile; arrears: ArrearsResult }>,
  opts: { splitByMonth?: boolean } = {},
): ArrearEcrResult {
  const errors: ReportIssue[] = [];
  const warnings: ReportIssue[] = [];
  const skipped: ArrearEcrResult['skipped'] = [];
  const lines: ArrearEcrLine[] = [];
  const paidIn = new Set<string>();
  const seen = new Set<string>();

  for (const { employee: emp, arrears } of rows) {
    const employeeId = emp.id ?? emp.code;
    if (emp.pfApplicable === false || emp.pfOption === 'excluded') {
      skipped.push({ employeeId, name: emp.name, reason: 'PF not applicable / excluded employee' });
      continue;
    }
    if (arrears.paidInMonth) paidIn.add(arrears.paidInMonth);
    const uan = (emp.uan ?? '').trim();
    const ctx = { uan: uan || undefined, employeeId };
    if (!UAN_RE.test(uan)) errors.push({ ...ctx, field: 'uan', code: 'UAN_INVALID', message: `UAN '${uan}' must be 12 digits` });
    const memberName = ecrMemberName(emp.name);
    if (!memberName) warnings.push({ ...ctx, field: 'member_name', code: 'NAME_MISSING', message: 'member name is blank' });

    const groups = opts.splitByMonth ? arrears.months.map((m) => [m]) : [arrears.months];
    let wrote = false;
    for (const g of groups) {
      const s = (f: (m: ArrearsResult['months'][number]) => number) => roundHalfUp(g.reduce((a, m) => a + f(m), 0));
      const line = {
        epf: s((m) => m.arrearEpfWages),
        epsW: s((m) => m.arrearEpsWages),
        edliW: s((m) => m.arrearEdliWages),
        ee: s((m) => m.eeShare),
        er: s((m) => m.erEpfShare),
        eps: s((m) => m.epsShare),
      };
      if (Object.values(line).every((v) => v === 0)) continue;
      const months = g.map((m) => m.month);
      const key = `${uan}|${opts.splitByMonth ? months[0] : ''}`;
      if (seen.has(key)) errors.push({ ...ctx, field: 'uan', code: 'UAN_DUPLICATE', message: `UAN ${uan} appears more than once in the arrear ECR` });
      seen.add(key);
      if (Object.values(line).some((v) => v < 0)) {
        errors.push({ ...ctx, code: 'NEGATIVE_ARREAR', message: `negative arrear amounts for ${months.join(', ')} (a reduction cannot be filed as an arrear ECR)` });
      }
      if (line.epsW > line.epf) errors.push({ ...ctx, field: 'arrear_eps_wages', code: 'EPS_GT_EPF', message: `arrear EPS wages ${line.epsW} exceed arrear EPF wages ${line.epf}` });
      if (line.eps > roundHalfUp(0.0833 * line.epsW) + g.length) {
        warnings.push({ ...ctx, field: 'arrear_eps_share', code: 'EPS_GT_RATE', message: `arrear EPS ${line.eps} is above 8.33% of arrear EPS wages ${line.epsW}` });
      }
      const fields = [uan, memberName, line.epf, line.epsW, line.edliW, line.ee, line.er, line.eps];
      lines.push({
        employeeId,
        uan,
        memberName,
        wageMonths: months,
        arrearEpfWages: line.epf,
        arrearEpsWages: line.epsW,
        arrearEdliWages: line.edliW,
        eeShare: line.ee,
        erEpfShare: line.er,
        epsShare: line.eps,
        text: fields.join(ECR_SEPARATOR),
      });
      wrote = true;
    }
    if (!wrote) skipped.push({ employeeId, name: emp.name, reason: 'no PF arrears' });
  }
  if (paidIn.size > 1) warnings.push({ code: 'MIXED_PAID_MONTHS', message: `arrears paid in different months: ${[...paidIn].join(', ')}` });
  const sum = (f: (l: ArrearEcrLine) => number) => lines.reduce((a, l) => a + f(l), 0);
  const ee = sum((l) => l.eeShare);
  const er = sum((l) => l.erEpfShare);
  const eps = sum((l) => l.epsShare);
  return {
    paidInMonth: paidIn.size === 1 ? [...paidIn][0] : undefined,
    text: lines.map((l) => l.text).join('\n'),
    lines,
    totals: {
      members: new Set(lines.map((l) => l.uan)).size,
      arrearEpfWages: sum((l) => l.arrearEpfWages),
      arrearEpsWages: sum((l) => l.arrearEpsWages),
      arrearEdliWages: sum((l) => l.arrearEdliWages),
      eeShare: ee,
      erEpfShare: er,
      epsShare: eps,
      ac1: ee + er,
      ac10: eps,
    },
    skipped,
    errors,
    warnings,
    valid: errors.length === 0,
  };
}
