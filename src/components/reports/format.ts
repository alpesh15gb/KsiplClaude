// Display formats for report cells (ui-guide §11): ₹ with lakh grouping, 10 Dec 2026, one-decimal days.
import type { ColumnKind, ReportCell } from "@/lib/services/reports/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const int = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const dec = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });

export function formatCell(v: ReportCell | undefined, kind: ColumnKind = "text"): string {
  if (v === null || v === undefined || v === "") return kind === "text" ? "" : "–";
  if (typeof v === "number") {
    if (kind === "money") return `${v < 0 ? "-" : ""}₹${money.format(Math.abs(v))}`;
    if (kind === "int") return int.format(v);
    if (kind === "percent") return `${dec.format(v)}%`;
    return dec.format(v);
  }
  if (kind === "date" && /^\d{4}-\d{2}-\d{2}/.test(v)) {
    const [y, m, d] = v.slice(0, 10).split("-").map(Number);
    return `${String(d).padStart(2, "0")} ${MONTHS[m - 1]} ${y}`;
  }
  return v;
}

export const isNumeric = (kind?: ColumnKind) => kind === "int" || kind === "decimal" || kind === "money" || kind === "percent";
