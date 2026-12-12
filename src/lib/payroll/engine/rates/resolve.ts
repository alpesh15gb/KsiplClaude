// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { addDays, dayNumber, daysInclusive, maxDate, minDate, type IsoDate } from '../dates';
import type { Dated, StatutoryRates, Versions } from './types';

export class RateNotFoundError extends Error {
  constructor(what: string, date: string) {
    super(`No ${what} rate version in force on ${date}`);
    this.name = 'RateNotFoundError';
  }
}

function covers(v: Dated, date: IsoDate): boolean {
  return v.effectiveFrom <= date && (v.effectiveTo == null || date <= v.effectiveTo);
}

/** The version in force on a date. When versions overlap, the latest effectiveFrom wins. */
export function pickVersion<T>(versions: Versions<T>, date: IsoDate, what = 'rate'): T & Dated {
  let best: (T & Dated) | undefined;
  for (const v of versions) {
    if (covers(v, date) && (!best || v.effectiveFrom >= best.effectiveFrom)) best = v;
  }
  if (!best) throw new RateNotFoundError(what, date);
  return best;
}

export function tryPickVersion<T>(versions: Versions<T> | undefined, date: IsoDate): (T & Dated) | undefined {
  if (!versions) return undefined;
  try {
    return pickVersion(versions, date);
  } catch {
    return undefined;
  }
}

export interface VersionSegment<T> {
  version: T & Dated;
  from: IsoDate;
  to: IsoDate;
  days: number;
}

/**
 * Split a date range into segments by the versions in force, so that a rate
 * that changes mid-month (the PF ceiling on 17 Sep 2026) can be applied day-wise.
 */
export function versionSegments<T>(versions: Versions<T>, from: IsoDate, to: IsoDate, what = 'rate'): VersionSegment<T>[] {
  const out: VersionSegment<T>[] = [];
  let cur = from;
  while (cur <= to) {
    const v = pickVersion(versions, cur, what);
    // segment ends at the earlier of `to`, the version's end, or the day before a later version starts
    let end = v.effectiveTo ? minDate(v.effectiveTo, to) : to;
    for (const o of versions) {
      if (o.effectiveFrom > cur && o.effectiveFrom <= end && o.effectiveFrom > v.effectiveFrom) {
        end = minDate(end, addDays(o.effectiveFrom, -1));
      }
    }
    out.push({ version: v, from: cur, to: end, days: daysInclusive(cur, end) });
    cur = addDays(end, 1);
  }
  return out;
}

export function normaliseState(rates: StatutoryRates, state: string): string {
  const s = state.trim().toUpperCase();
  return rates.stateAliases[s] ?? s;
}

/** Check that a version list has no gaps or overlaps between two dates. Returns problems found. */
export function checkContinuity<T>(versions: Versions<T>, from: IsoDate, to: IsoDate, what: string): string[] {
  const problems: string[] = [];
  const sorted = [...versions].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const next = sorted[i];
    if (prev.effectiveTo == null) problems.push(`${what}: version from ${prev.effectiveFrom} has no end but a later version starts ${next.effectiveFrom}`);
    else if (dayNumber(next.effectiveFrom) - dayNumber(prev.effectiveTo) !== 1)
      problems.push(`${what}: gap or overlap between ${prev.effectiveTo} and ${next.effectiveFrom}`);
  }
  if (!sorted.some((v) => covers(v, maxDate(from, sorted[0]?.effectiveFrom ?? from)))) problems.push(`${what}: nothing in force on ${from}`);
  if (!sorted.some((v) => covers(v, to))) problems.push(`${what}: nothing in force on ${to}`);
  return problems;
}
