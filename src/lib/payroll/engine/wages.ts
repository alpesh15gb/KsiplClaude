// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { roundHalfUp } from './money';
import type { ComponentCatalog } from './components';
import type { CompanySettings } from './settings';
import type { LabourCodeWages } from './types';

/** Code on Wages s.2(y) clauses whose amounts can enter "total remuneration" when setting 2 is on. */
const GRATUITY_CLAUSES = new Set(['j', 'k']);

/**
 * Labour Code wages (Code on Wages s.2(y) = SS Code s.2(88)) with the 50% add-back.
 *
 *   included   = sum of WAGE components
 *   exclusions = sum of EXCL_ADDBACK components (HRA, conveyance, LTA, OT, commission, statutory bonus ...)
 *   total      = included + exclusions (+ gratuity / retrenchment when the company setting says so)
 *   addback    = max(0, exclusions - capPct x total)
 *   wages      = round_half_up(included + addback)
 *
 * Components whose class is INHERIT (arrears, LOP reversal) should be passed under
 * their source component's code.
 */
export function labourCodeWages(
  earned: Record<string, number>,
  catalog: ComponentCatalog,
  settings: CompanySettings,
  capPct = 0.5,
): LabourCodeWages {
  let included = 0;
  let excl = 0;
  let extraTotal = 0;
  for (const [code, amt] of Object.entries(earned)) {
    // Employer PF/ESI/NPS contributions (s.2(88)(c)) stay outside "total remuneration" (rules B1 step 5).
    if (catalog.get(code).type === 'employer_contribution') continue;
    const cls = catalog.lcClass(code);
    if (cls === 'WAGE') included += amt;
    else if (cls === 'EXCL_ADDBACK') excl += amt;
    else if (settings.includeGratuityInTotalFor50PctTest && cls === 'EXCL_NEVER') {
      const clause = catalog.get(code).lcClause;
      if (clause && GRATUITY_CLAUSES.has(clause)) extraTotal += amt;
    }
  }
  const total = included + excl + extraTotal;
  const addback = Math.max(0, excl - capPct * total);
  return {
    totalRemuneration: roundHalfUp(total, 2),
    included: roundHalfUp(included, 2),
    exclusions: roundHalfUp(excl, 2),
    addback: roundHalfUp(addback, 2),
    wages: roundHalfUp(included + addback),
  };
}
