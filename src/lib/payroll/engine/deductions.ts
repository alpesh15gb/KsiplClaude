// VENDORED from packages/payroll-engine by src/lib/payroll/sync-engine.mjs. Do not edit here.
import { roundHalfUp } from './money';
import type { OtherDeduction } from './types';

export interface CapResult {
  lines: Array<OtherDeduction & { deducted: number; carried: number }>;
  carryForward: OtherDeduction[];
  capAmount: number;
}

/**
 * Code on Wages s.18(3): all deductions in a wage period together may not exceed
 * `capPct` (50%) of wages. Statutory deductions (PF, ESI, PT, LWF, TDS) come first and are never
 * held back; other deductions (loans, advances, recoveries, fines) are applied in the order given
 * until the cap is reached. The rest is carried to the next month (rule 13) unless the line says
 * `carryForward: false`, in which case it is dropped and must be recovered another way.
 */
export function applyDeductionCap(args: { wages: number; statutory: number; others: OtherDeduction[]; capPct: number }): CapResult {
  const capAmount = roundHalfUp(args.capPct * args.wages, 2);
  let room = Math.max(0, capAmount - args.statutory);
  const lines: CapResult['lines'] = [];
  const carryForward: OtherDeduction[] = [];
  for (const d of args.others) {
    const want = Math.max(0, d.amount);
    // Whole rupees, and never above the room left under the cap (rounding up could breach it).
    const deducted = Math.max(0, Math.min(roundHalfUp(want), Math.floor(room + 1e-9)));
    room -= deducted;
    const left = roundHalfUp(want - deducted);
    lines.push({ ...d, deducted, carried: d.carryForward === false ? 0 : left });
    if (left > 0 && d.carryForward !== false) carryForward.push({ ...d, amount: left });
  }
  return { lines, carryForward, capAmount };
}
