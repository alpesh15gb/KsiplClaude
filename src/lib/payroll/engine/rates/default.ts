// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import rulesJson from '../data/payroll-rates.json';
import { fromRulesJson } from './fromRulesJson';
import type { StatutoryRates } from './types';

let cached: StatutoryRates | undefined;

/**
 * The researched FY 2026-27 rate set (payroll-rates.json, version in `_meta.version`),
 * normalised. Built once and cached; treat it as read-only.
 */
export function defaultRates(): StatutoryRates {
  if (!cached) cached = fromRulesJson(rulesJson);
  return cached;
}

/** The raw researched JSON, for screens that show sources and confidence labels. */
export const researchedRatesJson = rulesJson;
