// CSV writer for report exports (spec §11.4). RFC 4180 quoting, CRLF line ends and a
// UTF-8 byte-order mark so Excel opens ₹ signs and Hindi names correctly.
//
// Pure: no Next.js, no database. Safe in route handlers, jobs and tests.

export type CsvCell = string | number | boolean | Date | null | undefined;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "10 Dec 2026" from a calendar date (UTC midnight, how Prisma returns @db.Date). */
export function exportDate(d: Date): string {
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * One cell as CSV text. Strings that start like a formula (= + - @, tab, CR) get a
 * leading apostrophe so a spreadsheet never runs them (CSV injection). Real numbers
 * are written as they are, so a negative amount stays a number.
 */
export function csvCell(v: CsvCell): string {
  let s: string;
  if (v === null || v === undefined) s = "";
  else if (v instanceof Date) s = exportDate(v);
  else if (typeof v === "number") s = Number.isFinite(v) ? String(v) : "";
  else if (typeof v === "boolean") s = v ? "Yes" : "No";
  else s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Whole file: BOM + rows joined with CRLF, ending in CRLF. */
export function toCsv(rows: CsvCell[][]): string {
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
