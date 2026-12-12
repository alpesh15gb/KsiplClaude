// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * State returns and the compliance calendar (rules Part B5; Chapter 5 section 5 (PT); Chapter 6
 * section 2 (LWF); Chapter 3 section 7 (ECR due date); Chapter 4 (ESI due date); Chapter 7 / income_tax.due_dates).
 *
 * - buildPtReturn: employees by PT slab and the tax deducted, for one state.
 * - buildLwfReturn: employee and employer LWF by state contribution period, with the due date and
 *   the employer establishment minimum (MP, CG) where the rates JSON gives one.
 * - complianceCalendar: due dates arising from one wage month's payroll.
 *
 * Due dates of PT and LWF are read from the free-text `due` notes in payroll-rates.json. Only
 * patterns that parse unambiguously are turned into dates; anything else is listed with date null
 * and the source text (`generic: true`).
 *
 * Pure functions; outputs are plain JSON.
 */
import { addMonths, daysInMonth, fmtDate, halfYearOf, monthEnd, monthStart, parseMonth } from '../dates';
import { roundHalfUp } from '../money';
import { defaultRates, researchedRatesJson } from '../rates/default';
import { normaliseState, tryPickVersion } from '../rates/resolve';
import type { PtSlab, StatutoryRates } from '../rates/types';
import { findSlab } from '../statutory/pt';
import type { EmployeeProfile, MonthlyPayResult } from '../types';

type Row = { employee: EmployeeProfile; result: MonthlyPayResult };

interface RawJson {
  pf?: { due_day?: { value?: number } };
  esi?: { due_day?: number };
  wage_payment?: { monthly_pay_by_day?: number };
  professional_tax?: Record<string, { due?: string; return_frequency?: string } | unknown>;
  lwf?: { states?: Record<string, { due?: string; forms?: string[]; employer?: { establishment_minimum_per_period?: number } }> };
  income_tax?: { due_dates?: { form_130_issue?: string } };
}
const RAW = researchedRatesJson as unknown as RawJson;

function ptDueText(state: string): string | undefined {
  const s = RAW.professional_tax?.[state] as { due?: string } | undefined;
  return s && typeof s === 'object' && typeof s.due === 'string' ? s.due : undefined;
}

// ---------------------------------------------------------------------------------------------
// Due-date text parsing

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

/** Day-of-year tokens in a due note: "15 July", "31 Jan", "end of February". day -1 = last day of the month. */
export function parseDayMonthTokens(text: string): Array<{ day: number; month: number }> {
  const out: Array<{ day: number; month: number }> = [];
  const re = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\b`, 'gi');
  for (const m of text.matchAll(re)) out.push({ day: Number(m[1]), month: MONTHS[m[2].slice(0, 3).toLowerCase()] });
  const re2 = new RegExp(`\\bend of\\s+${MONTH_RE}\\b`, 'gi');
  for (const m of text.matchAll(re2)) out.push({ day: -1, month: MONTHS[m[1].slice(0, 3).toLowerCase()] });
  return out.filter((t) => t.month && (t.day === -1 || (t.day >= 1 && t.day <= 31)));
}

/** Earliest date from the tokens that is on or after `from` (ISO), looking at most 13 months ahead. */
export function nextTokenDate(text: string, from: string): string | null {
  const toks = parseDayMonthTokens(text);
  const y0 = Number(from.slice(0, 4));
  let best: string | null = null;
  for (const t of toks) {
    for (const y of [y0, y0 + 1]) {
      const d = t.day === -1 ? daysInMonth(y, t.month) : Math.min(t.day, daysInMonth(y, t.month));
      const iso = fmtDate(y, t.month, d);
      if (iso >= from && (!best || iso < best)) best = iso;
    }
  }
  return best;
}

function nthOfFollowingMonth(text: string): number | null {
  const m = /(\d{1,2})(?:st|nd|rd|th)?\s+(?:day\s+)?of\s+(?:the\s+)?(?:following|next|succeeding)\s+month/i.exec(text);
  return m ? Number(m[1]) : null;
}

function daysAfterQuarterEnd(text: string): number | null {
  const m = /(\d{1,2})\s+days\s+(?:after|from)\s+(?:the\s+)?end\s+of\s+(?:each\s+|the\s+)?quarter/i.exec(text);
  return m ? Number(m[1]) : null;
}

function dayOfMonth(month: string, day: number): string {
  const { y, m } = parseMonth(month);
  return fmtDate(y, m, Math.min(day, daysInMonth(y, m)));
}

// ---------------------------------------------------------------------------------------------
// PT return

export interface PtSlabCount {
  table: 'general' | 'female';
  min: number;
  max: number | null;
  slabAmount: number;
  count: number;
  deducted: number;
}

export interface PtReturnResult {
  state: string;
  name?: string;
  period?: string;
  months: string[];
  /** Employee-month entries in the return. */
  entries: number;
  distinctEmployees: number;
  /** Entries with tax deducted > 0. */
  employeesDeducted: number;
  totalDeducted: number;
  bySlab: PtSlabCount[];
  byAmount: Array<{ amount: number; count: number; total: number }>;
  /** Entries with no PT (exempt, below the threshold handled as a nil slab, not an income-tax payee...). */
  notDeducted: Array<{ employeeId?: string; name?: string; month: string; note?: string }>;
  list: Array<{ employeeId?: string; name?: string; month: string; basis: number; amount: number; slabAmount: number | null; note?: string }>;
  unconfirmed: boolean;
  dueText?: string;
  returnFrequency?: string;
}

/** Professional tax return / challan data for one state (employees by slab, tax deducted). */
export function buildPtReturn(rows: Row[], state: string, opts: { rates?: StatutoryRates } = {}): PtReturnResult {
  const rates = opts.rates ?? defaultRates();
  const st = normaliseState(rates, state);
  const mine = rows.filter(({ employee, result }) => (result.professionalTax.state ?? normaliseState(rates, employee.state)) === st);
  const slabMap = new Map<string, PtSlabCount>();
  const amountMap = new Map<number, { amount: number; count: number; total: number }>();
  const list: PtReturnResult['list'] = [];
  const notDeducted: PtReturnResult['notDeducted'] = [];
  const months = new Set<string>();
  const ids = new Set<string>();
  let name: string | undefined;
  let period: string | undefined;
  let unconfirmed = false;
  for (const { employee: emp, result: r } of mine) {
    const pt = r.professionalTax;
    const employeeId = emp.id ?? emp.code ?? r.employeeId;
    months.add(r.month);
    ids.add(employeeId ?? `${emp.name}|${emp.dob}`);
    unconfirmed ||= pt.unconfirmed;
    const params = tryPickVersion(rates.professionalTax[st], monthEnd(r.month));
    name ??= params?.name;
    period ??= params?.period;
    let slabAmount: number | null = null;
    if (params && pt.period !== 'none') {
      const female = emp.gender === 'F' && !!params.femaleSlabs;
      const slabs: PtSlab[] = female ? params.femaleSlabs! : params.slabs;
      const s = findSlab(slabs, pt.basis);
      if (s) {
        slabAmount = s.amount;
        const key = `${female ? 'female' : 'general'}|${s.min}|${s.max}|${s.amount}`;
        const e = slabMap.get(key) ?? { table: female ? 'female' : 'general', min: s.min, max: s.max, slabAmount: s.amount, count: 0, deducted: 0 };
        e.count += 1;
        e.deducted += pt.amount;
        slabMap.set(key, e);
      }
    }
    const a = amountMap.get(pt.amount) ?? { amount: pt.amount, count: 0, total: 0 };
    a.count += 1;
    a.total += pt.amount;
    amountMap.set(pt.amount, a);
    if (pt.amount <= 0) notDeducted.push({ employeeId, name: emp.name, month: r.month, note: pt.note });
    list.push({ employeeId, name: emp.name, month: r.month, basis: pt.basis, amount: pt.amount, slabAmount, note: pt.note });
  }
  const raw = RAW.professional_tax?.[st] as { return_frequency?: string } | undefined;
  return {
    state: st,
    name,
    period,
    months: [...months].sort(),
    entries: mine.length,
    distinctEmployees: ids.size,
    employeesDeducted: list.filter((l) => l.amount > 0).length,
    totalDeducted: roundHalfUp(list.reduce((s, l) => s + l.amount, 0), 2),
    bySlab: [...slabMap.values()].sort((x, y) => x.table.localeCompare(y.table) || x.min - y.min),
    byAmount: [...amountMap.values()].sort((x, y) => x.amount - y.amount),
    notDeducted,
    list,
    unconfirmed,
    dueText: ptDueText(st),
    returnFrequency: raw && typeof raw === 'object' ? raw.return_frequency : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// LWF return

export interface LwfPeriod {
  period: string;
  from: string;
  to: string;
  dueDate: string | null;
  employees: number;
  employeeTotal: number;
  employerTotal: number;
  /** Employer top-up to the establishment minimum per period (MP, CG), when the rates JSON gives one. */
  employerTopUp: number;
  total: number;
  list: Array<{ employeeId?: string; name?: string; month: string; ee: number; er: number }>;
}

export interface LwfReturnResult {
  state: string;
  name?: string;
  frequency?: string;
  forms: string[];
  dueText?: string;
  periods: LwfPeriod[];
  totals: { employees: number; employee: number; employer: number; employerTopUp: number; total: number };
  unconfirmed: boolean;
}

function lwfPeriodOf(month: string, frequency: string | undefined, dueText: string): { period: string; from: string; to: string } {
  const { y, m } = parseMonth(month);
  if (frequency === 'half_yearly') {
    return m <= 6 ? { period: `${y}-H1`, from: `${y}-01`, to: `${y}-06` } : { period: `${y}-H2`, from: `${y}-07`, to: `${y}-12` };
  }
  if (frequency === 'annual') return { period: `${y}`, from: `${y}-01`, to: `${y}-12` };
  if (/apr\s*-\s*sep/i.test(dueText)) {
    const h = halfYearOf(month);
    return { period: `${h.start}..${h.end}`, from: h.start, to: h.end };
  }
  return { period: month, from: month, to: month };
}

/** LWF return (employee and employer contributions) for one state, grouped by contribution period. */
export function buildLwfReturn(rows: Row[], state: string, opts: { rates?: StatutoryRates } = {}): LwfReturnResult {
  const rates = opts.rates ?? defaultRates();
  const st = normaliseState(rates, state);
  const raw = RAW.lwf?.states?.[st];
  const dueText = raw?.due ?? '';
  const minPerPeriod = raw?.employer?.establishment_minimum_per_period ?? 0;
  const map = new Map<string, LwfPeriod>();
  const ids = new Set<string>();
  let name: string | undefined;
  let frequency: string | undefined;
  let unconfirmed = false;
  for (const { employee: emp, result: r } of rows) {
    const lwfState = r.lwf.state ?? normaliseState(rates, emp.state);
    if (lwfState !== st) continue;
    const params = tryPickVersion(rates.lwf[st], monthEnd(r.month));
    name ??= params?.name;
    frequency ??= params?.frequency;
    unconfirmed ||= r.lwf.unconfirmed;
    if (r.lwf.ee <= 0 && r.lwf.er <= 0) continue;
    const p = lwfPeriodOf(r.month, params?.frequency, dueText);
    const e =
      map.get(p.period) ??
      { ...p, dueDate: dueText ? nextTokenDate(dueText, nextDay(monthEnd(p.to))) : null, employees: 0, employeeTotal: 0, employerTotal: 0, employerTopUp: 0, total: 0, list: [] };
    const employeeId = emp.id ?? emp.code ?? r.employeeId;
    ids.add(employeeId ?? `${emp.name}|${emp.dob}`);
    e.list.push({ employeeId, name: emp.name, month: r.month, ee: r.lwf.ee, er: r.lwf.er });
    e.employees = new Set(e.list.map((l) => l.employeeId ?? l.name)).size;
    e.employeeTotal = roundHalfUp(e.employeeTotal + r.lwf.ee, 2);
    e.employerTotal = roundHalfUp(e.employerTotal + r.lwf.er, 2);
    map.set(p.period, e);
  }
  const periods = [...map.values()].sort((a, b) => a.from.localeCompare(b.from));
  for (const p of periods) {
    p.employerTopUp = minPerPeriod > p.employerTotal ? roundHalfUp(minPerPeriod - p.employerTotal, 2) : 0;
    p.total = roundHalfUp(p.employeeTotal + p.employerTotal + p.employerTopUp, 2);
  }
  const sum = (f: (p: LwfPeriod) => number) => roundHalfUp(periods.reduce((a, p) => a + f(p), 0), 2);
  return {
    state: st,
    name,
    frequency,
    forms: raw?.forms ?? [],
    dueText: dueText || undefined,
    periods,
    totals: { employees: ids.size, employee: sum((p) => p.employeeTotal), employer: sum((p) => p.employerTotal), employerTopUp: sum((p) => p.employerTopUp), total: sum((p) => p.total) },
    unconfirmed,
  };
}

function nextDay(iso: string): string {
  const { y, m } = parseMonth(iso.slice(0, 7));
  const d = Number(iso.slice(8, 10));
  return d >= daysInMonth(y, m) ? monthStart(addMonths(iso.slice(0, 7), 1)) : fmtDate(y, m, d + 1);
}

// ---------------------------------------------------------------------------------------------
// Compliance calendar

export interface ComplianceItem {
  /** ISO due date, or null when the rates JSON gives no parseable date (see `note`). */
  date: string | null;
  code: string;
  item: string;
  authority: 'Employer' | 'Income Tax' | 'EPFO' | 'ESIC' | 'State PT' | 'State LWF';
  state?: string;
  form?: string;
  /** True when the date could not be derived from the source text. */
  generic?: boolean;
  note?: string;
}

/**
 * Due dates arising from the payroll of wage month `month` (YYYY-MM): wages by the 7th of the next
 * month; TDS deposit by the 7th (March: 30 April); PF ECR and ESI by the 15th; PT and LWF per state
 * (from the `due` notes in payroll-rates.json); Form 138 after each quarter (31 Jul / 31 Oct /
 * 31 Jan / 31 May) and Form 130 by 15 June after the year, when the month closes a quarter / the year.
 */
export function complianceCalendar(month: string, opts: { states: string[]; rates?: StatutoryRates }): ComplianceItem[] {
  const rates = opts.rates ?? defaultRates();
  const { y, m } = parseMonth(month);
  const next = addMonths(month, 1);
  const out: ComplianceItem[] = [];
  const payDay = RAW.wage_payment?.monthly_pay_by_day ?? 7;
  const pfDay = RAW.pf?.due_day?.value ?? 15;
  const esiDay = RAW.esi?.due_day ?? 15;

  out.push({ date: dayOfMonth(next, payDay), code: 'WAGES', item: `Pay wages for ${month}`, authority: 'Employer', note: 'Code on Wages: before the expiry of the 7th day of the following month' });
  out.push({
    date: m === 3 ? fmtDate(y, 4, 30) : dayOfMonth(next, 7),
    code: 'TDS_DEPOSIT',
    item: `Deposit TDS on salary deducted in ${month}`,
    authority: 'Income Tax',
    note: m === 3 ? 'March deductions: 30 April' : '7th of the following month',
  });
  out.push({ date: dayOfMonth(next, pfDay), code: 'PF_ECR', item: `File PF ECR and pay challan for ${month}`, authority: 'EPFO', form: 'ECR 2.0' });
  out.push({ date: dayOfMonth(next, esiDay), code: 'ESI', item: `Pay ESI contribution and file monthly return for ${month}`, authority: 'ESIC', form: 'Form 2 (MC upload)' });

  // Form 138 (quarterly TDS statement) and Form 130 (annual certificate).
  const q: Record<number, [number, number, number]> = { 6: [y, 7, 31], 9: [y, 10, 31], 12: [y + 1, 1, 31], 3: [y, 5, 31] };
  if (q[m]) {
    const [qy, qm, qd] = q[m];
    const quarter = { 6: 'Q1', 9: 'Q2', 12: 'Q3', 3: 'Q4' }[m as 6 | 9 | 12 | 3];
    out.push({ date: fmtDate(qy, qm, qd), code: 'FORM_138', item: `File quarterly TDS statement (${quarter})`, authority: 'Income Tax', form: 'Form 138 (was 24Q)', note: m === 3 ? 'Q4 includes the annual salary annexure' : undefined });
  }
  if (m === 3) {
    out.push({ date: fmtDate(y, 6, 15), code: 'FORM_130', item: 'Issue Form 130 (was Form 16) to employees', authority: 'Income Tax', form: 'Form 130' });
  }

  for (const raw of opts.states) {
    const st = normaliseState(rates, raw);
    out.push(...ptItems(rates, st, month));
    out.push(...lwfItems(rates, st, month));
  }

  return out.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.code.localeCompare(b.code) || (a.state ?? '').localeCompare(b.state ?? ''));
}

function ptItems(rates: StatutoryRates, st: string, month: string): ComplianceItem[] {
  if (rates.noPtStates.includes(st)) return [];
  const params = tryPickVersion(rates.professionalTax[st], monthEnd(month));
  if (!params) return [];
  const { m } = parseMonth(month);
  const next = addMonths(month, 1);
  const text = ptDueText(st) ?? '';
  const base = { code: 'PT', authority: 'State PT' as const, state: st, item: `Pay professional tax (${params.name}) for ${month}`, note: text || undefined };
  // A monthly payment rule in the note applies whatever the slab period (annual-slab states such as
  // MP collect monthly instalments).
  const n = nthOfFollowingMonth(text);
  if (n != null) return [{ ...base, date: dayOfMonth(next, n) }];
  if (params.period === 'monthly') return [{ ...base, date: null, generic: true }];
  const qn = daysAfterQuarterEnd(text);
  if (qn != null) {
    if (![3, 6, 9, 12].includes(m)) return [];
    return [{ ...base, item: `Pay professional tax (${params.name}) for the quarter ending ${month}`, date: dayOfMonth(next, qn) }];
  }
  if (params.period === 'half_yearly') {
    const h = halfYearOf(month);
    if (!(params.deductionMonths ?? [9, 3]).includes(m)) return [];
    const d = text ? nextTokenDate(text, monthStart(month)) : null;
    return [{ ...base, item: `Pay professional tax (${params.name}) for ${h.label} ${h.start}..${h.end}`, date: d, generic: d == null || undefined }];
  }
  // Annual: list under the wage month whose following month holds a parsed due date; with no
  // parseable date, list once under March.
  const d = text ? nextTokenDate(text, monthStart(next)) : null;
  if (d && d <= monthEnd(next)) return [{ ...base, item: `Pay annual professional tax (${params.name})`, date: d }];
  if (parseDayMonthTokens(text).length === 0 && /\bmonthly\b/i.test(text)) return [{ ...base, date: null, generic: true }];
  if (!d && m === 3) return [{ ...base, item: `Pay annual professional tax (${params.name})`, date: null, generic: true }];
  return [];
}

function lwfItems(rates: StatutoryRates, st: string, month: string): ComplianceItem[] {
  const params = tryPickVersion(rates.lwf[st], monthEnd(month));
  if (!params || !params.deductionMonths.includes(parseMonth(month).m)) return [];
  const raw = RAW.lwf?.states?.[st];
  const text = raw?.due ?? '';
  const p = lwfPeriodOf(month, params.frequency, text);
  // Monthly-accrual states paid per period: list once, in the period's last month.
  if (p.to !== month && params.frequency !== 'half_yearly' && params.frequency !== 'annual') return [];
  // Monthly deposit with no parseable monthly rule (e.g. Haryana): no date.
  const perMonth = p.from === p.to && params.frequency !== 'half_yearly' && params.frequency !== 'annual';
  const d = text && !perMonth ? nextTokenDate(text, nextDay(monthEnd(p.to))) : null;
  return [{
    date: d,
    code: 'LWF',
    authority: 'State LWF',
    state: st,
    item: `Pay labour welfare fund (${params.name}) for ${p.period}`,
    form: raw?.forms?.[0],
    generic: d == null || undefined,
    note: text || undefined,
  }];
}
