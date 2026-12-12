// Shipped defaults (spec §6.2): leave types and the "Standard" policy.
// Every number here is a starting point HR Admin can change.
import type { Category, PolicyRules } from "./types";

export type DefaultType = { code: string; name: string; category: Category; isPaid: boolean; colour: string; description: string; sortOrder: number };

export const DEFAULT_TYPES: DefaultType[] = [
  { code: "CL", name: "Casual leave", category: "CASUAL", isPaid: true, colour: "#0B6E73", sortOrder: 10, description: "Short personal needs. 8 days a year, credited on 1 Jan." },
  { code: "SL", name: "Sick leave", category: "SICK", isPaid: true, colour: "#C2410C", sortOrder: 20, description: "When you're unwell. Medical certificate for more than 2 days." },
  { code: "EL", name: "Earned leave", category: "EARNED", isPaid: true, colour: "#3B5CCC", sortOrder: 30, description: "1 day for every 20 days worked, after 180 days worked in the year (OSH Code)." },
  { code: "CO", name: "Comp-off", category: "COMP_OFF", isPaid: true, colour: "#7C3AED", sortOrder: 40, description: "Earned by working on a weekly off or holiday. Expires 60 days after the day worked." },
  { code: "LOP", name: "Loss of pay", category: "LOP", isPaid: false, colour: "#55616E", sortOrder: 50, description: "Unpaid leave. No balance needed." },
  { code: "ML", name: "Maternity leave", category: "MATERNITY", isPaid: true, colour: "#DB2777", sortOrder: 60, description: "26 weeks per event (12 weeks from the third child or for adoption)." },
  { code: "PTL", name: "Paternity leave", category: "PATERNITY", isPaid: true, colour: "#0891B2", sortOrder: 70, description: "5 working days within 3 months of birth or adoption." },
  { code: "BL", name: "Bereavement leave", category: "BEREAVEMENT", isPaid: true, colour: "#4B5563", sortOrder: 80, description: "3 days on the death of an immediate family member." },
  { code: "MRL", name: "Marriage leave", category: "MARRIAGE", isPaid: true, colour: "#E9A23B", sortOrder: 90, description: "3 days, once during employment." },
  { code: "OH", name: "Optional holiday", category: "OPTIONAL_HOLIDAY", isPaid: true, colour: "#B7791F", sortOrder: 100, description: "Pick 2 of your branch's optional holidays each year." },
];

export const BASE_RULES: PolicyRules = {
  accrualMethod: "NONE", accrualDays: 0, perDaysWorked: null, minDaysWorkedBeforeAccrual: null, maxBalance: null,
  carryForwardMax: null, lapseAtYearEnd: true, encashOnExit: false, encashOnExitMax: null, encashYearly: false,
  encashAboveDays: null, encashMaxPerYear: null, halfDayAllowed: true, minPerRequest: 0.5, maxPerRequest: null,
  maxRequestsPerMonth: null, noticeDays: 0, noticeAppliesAboveDays: null, backdateDays: 3, postFactoDays: null,
  docRequiredAboveDays: null, docRequiredAlways: false, docGraceDays: 3, reasonRequired: true, genders: [],
  employmentTypeIds: [], allowedInProbation: true, branchIds: [], minServiceDays: 0, sandwichRule: false,
  cannotClubWith: [], advanceAllowedDays: 0, useUpcomingAccrual: false, proRataJoiners: true, recoverOnExit: false,
  longLeaveThresholdDays: 3, expiryDays: null, optionalQuota: null, perEventDays: null, oncePerEmployment: false,
  countsOffDays: false, hrApproves: false,
};

/** Standard policy rules per type code. cannotClubWith holds type CODES here; the seed maps them to ids. */
export const STANDARD_RULES: Record<string, Partial<PolicyRules> & { clubCodes?: string[] }> = {
  CL: { accrualMethod: "YEARLY_UPFRONT", accrualDays: 8, maxPerRequest: 3, backdateDays: 3, reasonRequired: false, recoverOnExit: true, clubCodes: ["EL", "SL"] },
  SL: { accrualMethod: "YEARLY_UPFRONT", accrualDays: 8, carryForwardMax: 24, lapseAtYearEnd: true, backdateDays: 7, postFactoDays: 7, docRequiredAboveDays: 2, recoverOnExit: true, clubCodes: ["CL"] },
  EL: { accrualMethod: "PER_DAYS_WORKED", accrualDays: 1, perDaysWorked: 20, minDaysWorkedBeforeAccrual: 180, maxBalance: 45, carryForwardMax: 30, encashYearly: true, encashAboveDays: 30, encashOnExit: true, minPerRequest: 1, maxPerRequest: 30, noticeDays: 7, noticeAppliesAboveDays: 3, allowedInProbation: false, clubCodes: ["CL"] },
  CO: { accrualMethod: "ON_EVENT", expiryDays: 60, noticeDays: 1, reasonRequired: false, lapseAtYearEnd: false },
  LOP: { accrualMethod: "NONE", backdateDays: 7, reasonRequired: true },
  ML: { accrualMethod: "ON_EVENT", perEventDays: 182, halfDayAllowed: false, minPerRequest: 1, noticeDays: 56, docRequiredAlways: true, genders: ["FEMALE"], countsOffDays: true, hrApproves: true, longLeaveThresholdDays: null, backdateDays: 0 },
  PTL: { accrualMethod: "ON_EVENT", perEventDays: 5, halfDayAllowed: false, minPerRequest: 1, noticeDays: 7, postFactoDays: 7, docRequiredAlways: true, genders: ["MALE"], hrApproves: true, longLeaveThresholdDays: null },
  BL: { accrualMethod: "ON_EVENT", perEventDays: 3, halfDayAllowed: false, minPerRequest: 1, backdateDays: 7, longLeaveThresholdDays: null },
  MRL: { accrualMethod: "ON_EVENT", perEventDays: 3, halfDayAllowed: false, minPerRequest: 1, noticeDays: 15, oncePerEmployment: true },
  OH: { accrualMethod: "NONE", optionalQuota: 2, halfDayAllowed: false, minPerRequest: 1, maxPerRequest: 1, noticeDays: 3, reasonRequired: false, longLeaveThresholdDays: null },
};

export function standardRules(code: string): PolicyRules {
  const { clubCodes: _c, ...rest } = STANDARD_RULES[code] ?? {};
  void _c;
  return { ...BASE_RULES, ...rest };
}

/** Types whose balance is tracked through the ledger (credits and debits). */
export function tracksBalance(category: Category, rules: PolicyRules): boolean {
  if (category === "LOP" || category === "OPTIONAL_HOLIDAY") return false;
  if (rules.perEventDays !== null) return false;
  return true;
}
