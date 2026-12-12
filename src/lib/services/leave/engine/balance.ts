// Balance arithmetic from ledger entries (spec §6: append-only ledger, cached balance).
// Pending days are not in the ledger; they come from pending request days.

export type LedgerKind =
  | "OPENING" | "ACCRUAL" | "DEBIT" | "REVERSAL" | "CARRY_FORWARD" | "LAPSE" | "ENCASH"
  | "ADJUSTMENT" | "COMP_OFF_CREDIT" | "COMP_OFF_EXPIRY" | "EXIT_RECOVERY";

export type LedgerLite = { entryType: LedgerKind; days: number };

export type BalanceNumbers = {
  opening: number;
  accrued: number;
  used: number;
  pending: number;
  lapsed: number;
  encashed: number;
  carriedOut: number;
  adjusted: number;
  available: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function aggregateLedger(entries: LedgerLite[], pending = 0): BalanceNumbers {
  const b = { opening: 0, accrued: 0, used: 0, pending: r2(pending), lapsed: 0, encashed: 0, carriedOut: 0, adjusted: 0, available: 0 };
  for (const e of entries) {
    const d = e.days;
    switch (e.entryType) {
      case "OPENING": b.opening += d; break;
      case "CARRY_FORWARD": if (d >= 0) b.opening += d; else b.carriedOut += -d; break;
      case "ACCRUAL": case "COMP_OFF_CREDIT": b.accrued += d; break;
      case "DEBIT": case "REVERSAL": b.used += -d; break; // debit negative, reversal positive
      case "LAPSE": case "COMP_OFF_EXPIRY": b.lapsed += -d; break;
      case "ENCASH": b.encashed += -d; break;
      case "ADJUSTMENT": case "EXIT_RECOVERY": b.adjusted += d; break;
    }
  }
  const total = b.opening + b.accrued + b.adjusted - b.used - b.lapsed - b.encashed - b.carriedOut;
  return {
    opening: r2(b.opening), accrued: r2(b.accrued), used: r2(b.used), pending: b.pending, lapsed: r2(b.lapsed),
    encashed: r2(b.encashed), carriedOut: r2(b.carriedOut), adjusted: r2(b.adjusted), available: r2(total - b.pending),
  };
}

/** Closing balance before pending reservations (what year-end works on). */
export function closingOf(b: BalanceNumbers): number {
  return r2(b.available + b.pending);
}

/** Plain-words line for a ledger row: "credited 8", "used 1", "2 lapsed". */
export function ledgerWords(kind: LedgerKind, days: number): string {
  const n = Math.abs(days);
  const v = Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
  switch (kind) {
    case "OPENING": return `Opening balance ${days < 0 ? "-" : ""}${v}`;
    case "ACCRUAL": return `Credited ${v}`;
    case "COMP_OFF_CREDIT": return `Comp-off credited ${v}`;
    case "DEBIT": return `Used ${v}`;
    case "REVERSAL": return `${v} given back`;
    case "CARRY_FORWARD": return days >= 0 ? `Carried forward ${v}` : `${v} carried to next year`;
    case "LAPSE": return `${v} lapsed`;
    case "COMP_OFF_EXPIRY": return `${v} comp-off expired`;
    case "ENCASH": return `${v} encashed`;
    case "ADJUSTMENT": return days >= 0 ? `Adjusted +${v}` : `Adjusted -${v}`;
    case "EXIT_RECOVERY": return `${v} recovered on exit`;
  }
}
