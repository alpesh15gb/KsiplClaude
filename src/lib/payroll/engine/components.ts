// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import type { ComponentDef, LabourCodeClass, StatutoryRates } from './rates/types';
import type { CompanySettings } from './settings';

export interface ComponentCatalog {
  get(code: string): ComponentDef;
  has(code: string): boolean;
  lcClass(code: string): LabourCodeClass;
  prorates(code: string): boolean;
  all(): ComponentDef[];
}

/** Defaults for a code the catalogue does not know: a prorated earning counted as wages. */
function unknownComponent(code: string): ComponentDef {
  return {
    code,
    name: code,
    type: 'earning',
    labourCodeClass: 'WAGE',
    prorate: true,
    partOfGross: true,
    ptGross: true,
    taxableNew: true,
    taxableOld: true,
    payslipOrder: 500,
  };
}

export function buildCatalog(
  rates: StatutoryRates,
  settings: CompanySettings,
  overrides?: Array<Partial<ComponentDef>>,
): ComponentCatalog {
  const map = new Map<string, ComponentDef>();
  for (const c of rates.components) map.set(c.code, c);
  for (const o of overrides ?? []) {
    if (!o.code) continue;
    map.set(o.code, { ...(map.get(o.code) ?? unknownComponent(o.code)), ...o } as ComponentDef);
  }
  const get = (code: string) => map.get(code) ?? unknownComponent(code);
  return {
    get,
    has: (code) => map.has(code),
    lcClass(code) {
      const c = get(code);
      if (settings.unnamedAllowancesAs === 'exclusion' && c.labourCodeClassIfExclusion) return c.labourCodeClassIfExclusion;
      return c.labourCodeClass;
    },
    prorates: (code) => get(code).prorate,
    all: () => [...map.values()],
  };
}
