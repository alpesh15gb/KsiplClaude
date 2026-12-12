// Comp-off credit for work on a weekly off or holiday (spec §6.6).
import { addDays, type ISODate } from "./dates";

/** 1 if worked >= shift length, 0.5 if >= half, else 0. */
export function compOffCreditFor(workedMinutes: number, shiftMinutes: number): 0 | 0.5 | 1 {
  if (shiftMinutes <= 0) return 0;
  if (workedMinutes >= shiftMinutes) return 1;
  if (workedMinutes >= shiftMinutes / 2) return 0.5;
  return 0;
}

export function compOffExpiry(workedDate: ISODate, expiryDays: number | null | undefined): ISODate {
  return addDays(workedDate, expiryDays ?? 60);
}

export type CreditLite = { id: string; days: number; usedDays: number; expiresOn: ISODate };

/** Oldest-expiring first; returns how much to take from each credit, or null if not enough. */
export function allocateCompOff(credits: CreditLite[], need: number, onDate: ISODate): { id: string; take: number }[] | null {
  const usable = credits.filter((c) => c.expiresOn >= onDate && c.days - c.usedDays > 0).sort((a, b) => (a.expiresOn < b.expiresOn ? -1 : a.expiresOn > b.expiresOn ? 1 : 0));
  const out: { id: string; take: number }[] = [];
  let left = need;
  for (const c of usable) {
    if (left <= 0) break;
    const take = Math.min(c.days - c.usedDays, left);
    out.push({ id: c.id, take });
    left = Math.round((left - take) * 10) / 10;
  }
  return left > 0 ? null : out;
}

export function compOffAvailable(credits: CreditLite[], onDate: ISODate): number {
  return credits.filter((c) => c.expiresOn >= onDate).reduce((a, c) => a + Math.max(0, c.days - c.usedDays), 0);
}
