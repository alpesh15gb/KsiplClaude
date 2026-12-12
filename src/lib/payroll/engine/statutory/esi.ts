// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { monthEnd } from '../dates';
import { ceilRupee } from '../money';
import { pickVersion } from '../rates/resolve';
import type { StatutoryRates } from '../rates/types';
import type { EmployeeProfile, EsiResult } from '../types';

export interface EsiInput {
  month: string;
  employee: EmployeeProfile;
  /** Contribution base for the month (Code wages or gross earned, per the company setting). */
  baseEarned: number;
  /** Full-month wages on the same basis, without OT or variable pay (coverage and low-wage tests). */
  coverageWages: number;
}

/**
 * ESI (rules Chapter 4). Coverage is decided at the start of the contribution period or at joining:
 * pass `employee.esiCovered` when already decided (continuation), otherwise the month's full-rate
 * wages are tested against the ceiling (21,000; 25,000 for persons with disability).
 * Employee 0.75% and employer 3.25%, each rounded up to the next rupee; employee share nil when the
 * average daily wage is at or below the threshold (176). No cap once covered.
 */
export function computeEsi(rates: StatutoryRates, input: EsiInput): EsiResult {
  const { employee: emp } = input;
  const e = pickVersion(rates.esi, monthEnd(input.month), 'ESI');
  const ceiling = emp.disabled ? e.wageCeilingDisabled : e.wageCeiling;
  let coverageBasis: EsiResult['coverageBasis'];
  let covered: boolean;
  if (emp.esiApplicable === false) {
    covered = false;
    coverageBasis = 'input';
  } else if (emp.esiCovered !== undefined) {
    covered = emp.esiCovered;
    coverageBasis = 'input';
  } else if (emp.esiPeriodStartWages !== undefined) {
    covered = emp.esiPeriodStartWages <= ceiling;
    coverageBasis = 'period_start';
  } else {
    covered = input.coverageWages <= ceiling;
    coverageBasis = 'current_month';
  }
  const lowWage = input.coverageWages / e.avgDailyWageDivisorMonthly <= e.lowWageDailyThreshold;
  if (!covered || input.baseEarned <= 0) {
    return { covered, esiWages: 0, ee: 0, er: 0, lowWageExempt: false, coverageWages: input.coverageWages, coverageBasis };
  }
  return {
    coverageBasis,
    covered: true,
    esiWages: input.baseEarned,
    ee: lowWage ? 0 : ceilRupee(e.employeeRate * input.baseEarned),
    er: ceilRupee(e.employerRate * input.baseEarned),
    lowWageExempt: lowWage,
    coverageWages: input.coverageWages,
  };
}

/** Is a month the first of an ESI contribution period (April or October)? Coverage is re-tested then. */
export function isEsiPeriodStart(month: string): boolean {
  const m = Number(month.slice(5, 7));
  return m === 4 || m === 10;
}

/**
 * Coverage decision for a contribution period: covered if the full-month wages at the period start
 * (or at joining) are within the ceiling. Stays fixed for the period (continuation rule).
 */
export function esiCoverageForPeriod(rates: StatutoryRates, onDate: string, fullMonthWages: number, disabled = false): boolean {
  const e = pickVersion(rates.esi, onDate, 'ESI');
  return fullMonthWages <= (disabled ? e.wageCeilingDisabled : e.wageCeiling);
}
