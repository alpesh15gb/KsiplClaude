// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
/**
 * @hrms/payroll-engine: Indian payroll calculation engine (FY 2026-27 rules).
 * Pure functions, no I/O. See README.md for the API surface.
 */
export * from './types';
export * from './settings';
export * from './money';
export * from './dates';
export type * from './rates/types';
export { fromRulesJson, HALF_YEARLY_PT_MONTHS } from './rates/fromRulesJson';
export { defaultRates, researchedRatesJson } from './rates/default';
export { pickVersion, tryPickVersion, versionSegments, normaliseState, checkContinuity, RateNotFoundError } from './rates/resolve';
export { buildCatalog, type ComponentCatalog } from './components';
export { labourCodeWages } from './wages';
export { periodDays, employedWindow, earnedComponents, normaliseSegments, currentRates, stateDays, stateForMonth } from './proration';
export { computePf, pfAdminForEstablishment, pfJoinerCheck, pfOptionFor, pfNewlyCoveredFrom, type PfInput, type PfEligibilityCheck } from './statutory/pf';
export { computeEsi, esiCoverageForPeriod, isEsiPeriodStart, type EsiInput } from './statutory/esi';
export { computePt, findSlab, ptCoverage, type PtInput } from './statutory/pt';
export { computeLwf } from './statutory/lwf';
export { computeTds, annualTax, taxableIncome, hraExemption, isMetroCity, compareRegimes, progressiveTax, monthsLeftInTaxYear, taxAge, type TdsInput, type RegimeComparison } from './tax/tds';
export { applyDeductionCap, type CapResult } from './deductions';
export { computeMonthlyPay, computeMonthlyPayWith, computePayrollRun, resolveContext, overtimeRate } from './monthly';
export { computeArrears, type ArrearsInput, type ArrearsResult, type ArrearsMonthResult } from './arrears';
export { computeFullAndFinal, addWorkingDays, leaveEncashmentExemption, type FnfInput, type FnfResult, type LeaveEncashmentTaxInputs, type LeaveEncashmentExemption } from './fnf';
export { computeGratuity, type GratuityInput, type GratuityResult } from './gratuity';
export { computeStatutoryBonus, type BonusInput, type BonusResult } from './bonus';
export * from './tax/declarations';
export * from './reports/index';
