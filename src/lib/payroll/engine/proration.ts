// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { daysInclusive, daysInMonth, maxDate, minDate, monthEnd, monthStart, parseMonth, addDays } from './dates';
import { roundHalfUp } from './money';
import type { ComponentCatalog } from './components';
import type { CompanySettings } from './settings';
import type { AttendanceSummary, ComponentRates, EmployeeProfile, SalarySegment } from './types';

export interface PeriodDays {
  daysInMonth: number;
  periodDays: number;
  employedDays: number;
  lopDays: number;
  paidDays: number;
  employedFrom: string;
  employedTo: string;
}

/** Days on the rolls in the month, from DOJ and LWD. */
export function employedWindow(month: string, emp: Pick<EmployeeProfile, 'doj' | 'lwd'>): { from: string; to: string; days: number } {
  const from = maxDate(monthStart(month), emp.doj);
  const to = emp.lwd ? minDate(monthEnd(month), emp.lwd) : monthEnd(month);
  return { from, to, days: daysInclusive(from, to) };
}

/**
 * PERIOD_DAYS, EMPLOYED_DAYS, LOP_DAYS, PAID_DAYS (rules Chapter 1, section 2).
 * CALENDAR: days in month. FIXED_30 / FIXED_26: fixed divisor (employed days are
 * scaled for part months as calendar days on the rolls, capped at the divisor).
 * WORKING_DAYS / PAYABLE_DAYS_INPUT: attendance.periodDays must be supplied.
 */
export function periodDays(month: string, emp: EmployeeProfile, att: AttendanceSummary | undefined, settings: CompanySettings): PeriodDays {
  const { y, m } = parseMonth(month);
  const dim = daysInMonth(y, m);
  const win = employedWindow(month, emp);
  let period: number;
  switch (settings.prorationMethod) {
    case 'FIXED_30':
      period = 30;
      break;
    case 'FIXED_26':
      period = 26;
      break;
    case 'WORKING_DAYS':
    case 'PAYABLE_DAYS_INPUT':
      if (att?.periodDays == null) throw new RangeError(`attendance.periodDays is required for ${settings.prorationMethod}`);
      period = att.periodDays;
      break;
    default:
      period = dim;
  }
  if (att?.periodDays != null && settings.prorationMethod === 'CALENDAR') period = att.periodDays;
  let employed = att?.employedDays ?? win.days;
  if (att?.employedDays == null && period !== dim) {
    // Fixed divisors: full month = period; part month counts calendar days, capped at the divisor.
    employed = win.days === dim ? period : Math.min(period, win.days);
  }
  const lop = att?.lopDays ?? 0;
  const paid = Math.max(0, employed - lop);
  return { daysInMonth: dim, periodDays: period, employedDays: employed, lopDays: lop, paidDays: paid, employedFrom: win.from, employedTo: win.to };
}

export function normaliseSegments(month: string, salary: ComponentRates | SalarySegment[]): Array<{ from: string; to: string; rates: ComponentRates }> {
  const segs: SalarySegment[] = Array.isArray(salary) ? salary : [{ rates: salary }];
  if (segs.length === 0) throw new RangeError('salary has no segments');
  const start = monthStart(month);
  const end = monthEnd(month);
  // Order by the effective date as given (a missing date is the earliest), drop versions that start
  // after the month, then clip to the month start. Of several versions in force on day 1, the
  // latest-dated one applies.
  const ordered = segs
    .map((s, i) => ({ key: s.from ?? '', i, rates: s.rates }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i))
    .filter((s) => s.key <= end);
  if (ordered.length === 0) throw new RangeError(`salary has no segment in force in ${month}`);
  const clipped: Array<{ from: string; rates: ComponentRates }> = [];
  for (const s of ordered) {
    const from = s.key > start ? s.key : start;
    if (clipped.length && clipped[clipped.length - 1].from === from) clipped[clipped.length - 1] = { from, rates: s.rates };
    else clipped.push({ from, rates: s.rates });
  }
  return clipped.map((s, i) => ({ from: s.from, to: i + 1 < clipped.length ? addDays(clipped[i + 1].from, -1) : end, rates: s.rates }));
}

/** The full monthly rate in force at month end (or the last segment). */
export function currentRates(month: string, salary: ComponentRates | SalarySegment[]): ComponentRates {
  const segs = normaliseSegments(month, salary);
  return segs[segs.length - 1].rates;
}

export interface EarnedResult {
  earned: Record<string, number>;
  /** Per-segment detail for the trace (multi-segment months only). */
  segments: Array<{ from: string; to: string; paidDays: number; rates: ComponentRates }>;
}

/**
 * Earned fixed components = rate x PAID_DAYS / PERIOD_DAYS, half up to the rupee.
 * With a mid-month revision, each segment gets its share of paid days (employed days
 * in the segment; LOP days are taken from the last segment backwards) and the
 * component total is rounded once.
 */
export function earnedComponents(month: string, salary: ComponentRates | SalarySegment[], pd: PeriodDays, catalog: ComponentCatalog): EarnedResult {
  const segs = normaliseSegments(month, salary);
  if (segs.length === 1) {
    const earned: Record<string, number> = {};
    for (const [code, amt] of Object.entries(segs[0].rates)) {
      earned[code] = catalog.prorates(code) ? roundHalfUp((amt * pd.paidDays) / pd.periodDays) : roundHalfUp(amt);
    }
    return { earned, segments: [{ from: segs[0].from, to: segs[0].to, paidDays: pd.paidDays, rates: segs[0].rates }] };
  }
  // employed calendar days per segment, scaled to the period's employed days
  const calDays = segs.map((s) => daysInclusive(maxDate(s.from, pd.employedFrom), minDate(s.to, pd.employedTo)));
  const totalCal = calDays.reduce((a, b) => a + b, 0) || 1;
  const segEmployed = calDays.map((d) => (d * pd.employedDays) / totalCal);
  let lopLeft = pd.lopDays;
  const segPaid = [...segEmployed];
  for (let i = segPaid.length - 1; i >= 0 && lopLeft > 0; i--) {
    const take = Math.min(segPaid[i], lopLeft);
    segPaid[i] -= take;
    lopLeft -= take;
  }
  const raw: Record<string, number> = {};
  const lastRates = segs[segs.length - 1].rates;
  segs.forEach((s, i) => {
    for (const [code, amt] of Object.entries(s.rates)) {
      const part = catalog.prorates(code) ? (amt * segPaid[i]) / pd.periodDays : i === segs.length - 1 ? amt : 0;
      raw[code] = (raw[code] ?? 0) + part;
    }
  });
  for (const code of Object.keys(lastRates)) raw[code] ??= 0;
  const earned: Record<string, number> = {};
  for (const [code, v] of Object.entries(raw)) earned[code] = roundHalfUp(v);
  return { earned, segments: segs.map((s, i) => ({ from: s.from, to: s.to, paidDays: segPaid[i], rates: s.rates })) };
}

/** Work state on each day of the month, collapsed to (state, days). */
export function stateDays(month: string, emp: EmployeeProfile): Array<{ state: string; days: number; lastDay: string }> {
  const hist = [...(emp.stateHistory ?? [])].sort((a, b) => (a.from < b.from ? -1 : 1));
  const win = employedWindow(month, emp);
  if (hist.length === 0 || win.days === 0) return [{ state: emp.state, days: Math.max(win.days, 0), lastDay: win.to }];
  const out = new Map<string, { days: number; lastDay: string }>();
  let d = win.from;
  while (d <= win.to) {
    let st = emp.state;
    for (const h of hist) if (h.from <= d) st = h.state;
    const cur = out.get(st) ?? { days: 0, lastDay: d };
    cur.days += 1;
    cur.lastDay = d;
    out.set(st, cur);
    d = addDays(d, 1);
  }
  return [...out.entries()].map(([state, v]) => ({ state, ...v }));
}

/** The state whose PT/LWF applies for the month under the company's transfer rule. */
export function stateForMonth(month: string, emp: EmployeeProfile, rule: CompanySettings['transferStateRule']): string {
  const sd = stateDays(month, emp);
  if (sd.length === 1) return sd[0].state;
  if (rule === 'most_days') return [...sd].sort((a, b) => b.days - a.days || (a.lastDay < b.lastDay ? 1 : -1))[0].state;
  return [...sd].sort((a, b) => (a.lastDay < b.lastDay ? 1 : -1))[0].state;
}
