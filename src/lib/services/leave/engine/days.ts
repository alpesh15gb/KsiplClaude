// Turns a date range into day lines: which days count, which are weekly
// offs or holidays, half-days at the ends, and the sandwich rule (spec §6.1, §6.3).
import { eachDay, type ISODate } from "./dates";
import type { DayLine, OffKind, Portion } from "./types";

export type OffLookup = (date: ISODate) => { kind: OffKind; label: string } | null;

export type DayInput = {
  from: ISODate;
  to: ISODate;
  fromPortion: Portion;
  toPortion: Portion;
  off: OffLookup;
  sandwich: boolean;
  /** Maternity: every calendar day counts */
  countsOffDays?: boolean;
};

export type DayResult = { lines: DayLine[]; total: number; workingDays: number; offDays: number; sandwichDays: number };

export function portionValue(p: Portion): number {
  return p === "FULL" ? 1 : 0.5;
}

export function computeDays(input: DayInput): DayResult {
  const { from, to } = input;
  if (to < from) return { lines: [], total: 0, workingDays: 0, offDays: 0, sandwichDays: 0 };
  const dates = eachDay(from, to);
  const lines: DayLine[] = dates.map((date, i) => {
    const off = input.off(date);
    let portion: Portion = "FULL";
    if (dates.length === 1) portion = input.fromPortion;
    else if (i === 0) portion = input.fromPortion;
    else if (i === dates.length - 1) portion = input.toPortion;
    if (off && !input.countsOffDays) {
      return { date, portion: "FULL", countedDays: 0, isOff: true, offKind: off.kind, offLabel: off.label, isSandwich: false };
    }
    return { date, portion, countedDays: portionValue(portion), isOff: !!off, offKind: off?.kind, offLabel: off?.label, isSandwich: false };
  });

  if (input.sandwich && !input.countsOffDays) {
    // An off day with a counted leave day somewhere before AND after it in the range becomes leave.
    const counted = lines.map((l) => l.countedDays > 0);
    const firstIdx = counted.indexOf(true);
    const lastIdx = counted.lastIndexOf(true);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].isOff && i > firstIdx && i < lastIdx && firstIdx >= 0) {
        lines[i] = { ...lines[i], countedDays: 1, isSandwich: true };
      }
    }
  }

  const total = lines.reduce((a, l) => a + l.countedDays, 0);
  return {
    lines,
    total,
    workingDays: lines.filter((l) => !l.isOff).reduce((a, l) => a + l.countedDays, 0),
    offDays: lines.filter((l) => l.isOff && !l.isSandwich && !input.countsOffDays).length,
    sandwichDays: lines.filter((l) => l.isSandwich).length,
  };
}

/** "3 working days (excludes Sun 14 Dec)" style note for the live summary. */
export function excludedNote(lines: DayLine[]): string | null {
  const ex = lines.filter((l) => l.isOff && l.countedDays === 0);
  if (!ex.length) return null;
  const short = (d: string) => {
    const dt = new Date(d + "T00:00:00Z");
    return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getUTCDay()]} ${dt.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][dt.getUTCMonth()]}`;
  };
  const shown = ex.slice(0, 3).map((l) => (l.offKind === "HOLIDAY" && l.offLabel ? `${short(l.date)} ${l.offLabel}` : short(l.date)));
  return `excludes ${shown.join(", ")}${ex.length > 3 ? ` and ${ex.length - 3} more` : ""}`;
}
