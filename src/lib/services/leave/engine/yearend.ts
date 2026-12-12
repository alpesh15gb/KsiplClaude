// Year-end proposal per employee and leave type (spec §6.10).
import { floorHalf } from "./dates";
import type { PolicyRules } from "./types";

export type YearEndProposal = { closing: number; carryForward: number; lapse: number; encash: number; exception?: string };

export function proposeYearEnd(closing: number, rules: Pick<PolicyRules, "carryForwardMax" | "lapseAtYearEnd" | "encashYearly" | "encashAboveDays" | "encashMaxPerYear">): YearEndProposal {
  const c = Math.round(closing * 100) / 100;
  if (c < 0) return { closing: c, carryForward: 0, lapse: 0, encash: 0, exception: "Negative balance: recover or adjust before closing" };
  if (c === 0) return { closing: 0, carryForward: 0, lapse: 0, encash: 0 };
  // How much may move to next year
  const cfCap = rules.carryForwardMax ?? (rules.lapseAtYearEnd ? 0 : Number.POSITIVE_INFINITY);
  let encash = 0;
  if (rules.encashYearly) {
    const above = rules.encashAboveDays ?? (Number.isFinite(cfCap) ? cfCap : 0);
    encash = Math.max(0, c - above);
    if (rules.encashMaxPerYear !== null && rules.encashMaxPerYear !== undefined) encash = Math.min(encash, rules.encashMaxPerYear);
    encash = floorHalf(encash);
  }
  const afterEncash = c - encash;
  const carryForward = Math.min(afterEncash, cfCap);
  const lapse = Math.round((afterEncash - carryForward) * 100) / 100;
  return { closing: c, carryForward: Math.round(carryForward * 100) / 100, lapse, encash };
}
