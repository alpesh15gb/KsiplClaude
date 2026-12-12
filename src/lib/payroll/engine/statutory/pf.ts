// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { ageOn, daysInclusive, maxDate, monthEnd, monthStart, daysInMonth, parseMonth } from '../dates';
import { roundHalfUp } from '../money';
import { pickVersion, versionSegments } from '../rates/resolve';
import type { StatutoryRates } from '../rates/types';
import type { CompanySettings } from '../settings';
import type { EmployeeProfile, PfOption, PfResult } from '../types';

export interface PfInput {
  month: string;
  employee: EmployeeProfile;
  /** Labour Code wages earned in the month (post-LOP), excluding arrears of earlier months. */
  lcWages: number;
  lopDays: number;
  paidDays: number;
  /** Full-month Labour Code wages at the current rate (used to spot newly covered excluded employees). */
  lcWagesFullRate?: number;
}

/**
 * Start date of PF coverage for an employee who was not a member: the explicit `pfCoveredFrom`, or, for an
 * excluded employee who joined before the latest ceiling increase and whose full-rate PF wages are above the old
 * ceiling and within the new one, the date of that increase (17 Sep 2026: rules Ch.3 s.3, FAQ Q28-Q31).
 */
export function pfNewlyCoveredFrom(rates: StatutoryRates, emp: EmployeeProfile, monthEndDate: string, lcWagesFullRate?: number): string | undefined {
  if (emp.pfApplicable === false) return undefined;
  if (emp.pfCoveredFrom) return emp.pfCoveredFrom;
  if (emp.pfOption !== 'excluded' || lcWagesFullRate === undefined || emp.internationalWorker) return undefined;
  const sorted = [...rates.pf].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  for (let i = sorted.length - 1; i >= 1; i--) {
    const v = sorted[i];
    if (v.effectiveFrom > monthEndDate) continue;
    const prev = sorted[i - 1];
    if (v.wageCeiling <= prev.wageCeiling) return undefined;
    const inBand = lcWagesFullRate > prev.wageCeiling && lcWagesFullRate <= v.wageCeiling;
    return emp.doj < v.effectiveFrom && inBand ? v.effectiveFrom : undefined;
  }
  return undefined;
}

export function pfOptionFor(emp: EmployeeProfile, settings: CompanySettings): PfOption {
  if (emp.pfApplicable === false) return 'excluded';
  if (emp.pfOption) return emp.pfOption;
  return settings.pfWageBasis === 'full' ? (settings.pfEmployerOnFullWagesToo ? 'full_wages' : 'full_wages_employee_only') : 'ceiling';
}

const ZERO = (option: PfOption, ncp: number): PfResult => ({
  applicable: false,
  option,
  pfWages: 0,
  epsWages: 0,
  edliWages: 0,
  ee: 0,
  vpf: 0,
  erEps: 0,
  erEpf: 0,
  edli: 0,
  admin: 0,
  ncpDays: ncp,
  ceilingSegments: [],
});

/**
 * EPF / EPS / EDLI for one employee-month (rules Chapter 3; B1 step 6).
 *
 * - PF wages = Labour Code wages, capped at the ceiling unless the employee (or company) has the
 *   full-wages option; international workers have no ceiling on EPF.
 * - EPS = 8.33% of wages up to the EPS ceiling, only for EPS members below 58; employer EPF = employer total - EPS.
 * - EDLI 0.5% and admin 0.5% (admin minimum is per establishment: see pfAdminForEstablishment).
 * - When the ceiling changes inside the month (17 Sep 2026) and the company setting is on, the
 *   capped wage is the day-weighted sum of each segment's min(wages, ceiling) (EPFO FAQ Q7/Q9).
 */
export function computePf(rates: StatutoryRates, settings: CompanySettings, input: PfInput): PfResult {
  const { month, employee: emp, lcWages } = input;
  let option = pfOptionFor(emp, settings);
  const { y, m } = parseMonth(month);
  const dim = daysInMonth(y, m);
  const ncp = input.paidDays <= 0 ? dim : Math.round(input.lopDays);
  const start = monthStart(month);
  const end = monthEnd(month);
  const coveredFrom = pfNewlyCoveredFrom(rates, emp, end, input.lcWagesFullRate);
  if (coveredFrom) {
    if (coveredFrom > end) return ZERO(option, ncp);
    if (option === 'excluded') option = 'ceiling';
  } else if (option === 'excluded') return ZERO(option, ncp);

  const p = pickVersion(rates.pf, end, 'PF');
  const segs = versionSegments(rates.pf, start, end, 'PF');
  const ceilingSegments = segs.map((s) => ({ from: s.from, to: s.to, ceiling: s.version.wageCeiling, days: s.days }));
  const distinct = new Set(segs.map((s) => s.version.wageCeiling)).size > 1;
  const split = distinct && settings.pfCeilingDaySplit;
  const partial = !!coveredFrom && coveredFrom > start;

  // Capped wages. When the ceiling changes inside the month (17 Sep 2026) and the company setting is on, the
  // capped wage is the day-weighted sum of each segment's min(wages, ceiling) (EPFO FAQ Q7/Q9). A newly covered
  // employee counts only the days from the coverage date (EPS wages for earlier days nil).
  let capped: number;
  let epsCapped: number;
  let edliCapped: number;
  let full: number;
  if (split || partial) {
    const wsegs = split ? segs : [{ version: p, from: start, to: end, days: dim }];
    const basis = split && settings.pfCeilingSplitDayBasis === 30 ? 30 : dim;
    let used = 0;
    const fr = wsegs.map((s, i) => {
      let f: number;
      if (i < wsegs.length - 1) {
        f = Math.min(s.days, basis - used);
        used += f;
        f /= basis;
      } else f = Math.max(0, basis - used) / basis;
      if (partial) {
        const coveredDays = coveredFrom! > s.to ? 0 : daysInclusive(maxDate(s.from, coveredFrom!), s.to);
        f *= coveredDays / s.days;
      }
      return f;
    });
    const w = (ceil: (v: typeof segs[number]['version']) => number) =>
      wsegs.reduce((acc, s, i) => acc + Math.min(lcWages * fr[i], ceil(s.version) * fr[i]), 0);
    capped = roundHalfUp(w((v) => v.wageCeiling));
    epsCapped = roundHalfUp(w((v) => v.epsWageCeiling));
    edliCapped = roundHalfUp(w((v) => v.edliWageCeiling));
    full = roundHalfUp(lcWages * fr.reduce((a, b) => a + b, 0));
  } else {
    capped = roundHalfUp(Math.min(lcWages, p.wageCeiling));
    epsCapped = roundHalfUp(Math.min(lcWages, p.epsWageCeiling));
    edliCapped = roundHalfUp(Math.min(lcWages, p.edliWageCeiling));
    full = roundHalfUp(lcWages);
  }

  const eeFull = option === 'full_wages' || option === 'full_wages_employee_only' || !!emp.internationalWorker;
  const erFull = option === 'full_wages' || !!emp.internationalWorker;
  const pfWages = eeFull ? full : capped;
  const erBase = erFull ? full : capped;

  const age = ageOn(emp.dob, start);
  const epsMember = emp.epsMember !== false && age < p.epsAgeLimit;
  let epsWages = 0;
  let eps = 0;
  const eeRate = emp.pfReducedRate ? p.reducedRate : p.employeeRate;
  const erRate = emp.pfReducedRate ? p.reducedRate : p.employerRate;
  const ee = roundHalfUp(eeRate * pfWages);
  const erTotal = roundHalfUp(erRate * erBase);
  if (epsMember) {
    if (emp.higherPension) {
      epsWages = full;
      const pivot = p.govtEpsSubsidyWageCap ?? 15000;
      eps = roundHalfUp(p.epsRate * full) + roundHalfUp((p.govtEpsSubsidyRate ?? 0.0116) * Math.max(0, full - pivot));
    } else {
      epsWages = Math.min(pfWages, epsCapped);
      eps = roundHalfUp(p.epsRate * epsWages);
    }
    eps = Math.min(eps, erTotal);
  }
  const edliWages = edliCapped;
  const vpf = emp.vpf ? roundHalfUp((emp.vpf.pct ?? 0) * pfWages + (emp.vpf.amount ?? 0)) : 0;
  return {
    applicable: true,
    option,
    pfWages,
    epsWages,
    edliWages,
    ee,
    vpf,
    erEps: eps,
    erEpf: erTotal - eps,
    edli: roundHalfUp(p.edliRate * edliWages),
    admin: roundHalfUp(p.adminChargeRate * pfWages),
    ncpDays: ncp,
    ...(partial ? { coveredFrom } : {}),
    ceilingSegments,
  };
}

/** Establishment-level admin charge for a month: 0.5% of total EPF wages, at least the minimum. */
export function pfAdminForEstablishment(rates: StatutoryRates, month: string, totalEpfWages: number, contributingMembers: number): number {
  const p = pickVersion(rates.pf, monthEnd(month), 'PF');
  if (contributingMembers <= 0) return p.adminChargeMinNoMember;
  return Math.max(p.adminChargeMin, roundHalfUp(p.adminChargeRate * totalEpfWages));
}

export interface PfEligibilityCheck {
  /** Must be enrolled (PF wages at or below the ceiling, or existing member). */
  mandatory: boolean;
  /** May be treated as an excluded employee (joined above the ceiling, never a member). */
  mayBeExcluded: boolean;
  /** EPS membership allowed (wages at joining within the ceiling, not a pensioner, under 58). */
  epsAllowed: boolean;
  reasons: string[];
}

/**
 * New-joiner PF check (rules Chapter 3, section 3): an employee whose PF wages at joining exceed
 * the ceiling and who was never a PF member (no UAN with contributions) is an "excluded employee"
 * and need not be enrolled; anyone else must be. EPS membership also needs wages within the ceiling at joining.
 */
export function pfJoinerCheck(
  rates: StatutoryRates,
  args: { doj: string; dob: string; lcWagesMonthly: number; hasEarlierPfMembership: boolean; isEpsPensioner?: boolean; internationalWorker?: boolean },
): PfEligibilityCheck {
  const p = pickVersion(rates.pf, args.doj, 'PF');
  const above = args.lcWagesMonthly > p.wageCeiling;
  const reasons: string[] = [];
  if (args.internationalWorker) reasons.push('International worker: covered from the first day whatever the wages (unless an SSA certificate of coverage applies).');
  const mayBeExcluded = above && !args.hasEarlierPfMembership && !args.internationalWorker;
  if (mayBeExcluded) reasons.push(`PF wages ${args.lcWagesMonthly} exceed the ceiling ${p.wageCeiling} at joining and there is no earlier membership: may be treated as an excluded employee.`);
  if (above && args.hasEarlierPfMembership) reasons.push('Existing PF member: membership continues; contributions on wages up to the ceiling (or full wages by joint option).');
  const age = ageOn(args.dob, args.doj);
  const epsAllowed = !args.isEpsPensioner && age < p.epsAgeLimit && (!above || args.hasEarlierPfMembership);
  if (!epsAllowed) reasons.push(args.isEpsPensioner ? 'EPS pensioner: no EPS.' : age >= p.epsAgeLimit ? 'Aged 58 or more: no EPS.' : 'Wages above the ceiling at joining for a new member: no EPS (post-2014 rule).');
  return { mandatory: !mayBeExcluded, mayBeExcluded, epsAllowed, reasons };
}
