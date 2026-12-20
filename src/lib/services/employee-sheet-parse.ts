// Cell parsing for the employee sheet: dates, yes/no, fixed choices, codes and
// masked values. Pure (no DB), so it is unit-tested on its own.
import type { RCell, RSheet } from "@/lib/excel/read";
import { INDIAN_STATES } from "@/lib/constants/india";
import { keyForHeader, normHeader, type SheetKey } from "./employee-sheet-columns";

const DAY_MS = 86_400_000;
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/** Plain text of a cell: trimmed, inner spaces collapsed; "" when blank. */
export function cellText(v: RCell | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") {
    if (Number.isInteger(v) && Math.abs(v) < 1e21) return BigInt(v).toString();
    return String(v);
  }
  return v.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** Lower-case, single-spaced, no trailing dots: how master names are compared. */
export function normName(s: string): string {
  return s.toLowerCase().replace(/\u00a0/g, " ").replace(/\s+/g, " ").replace(/\.+$/, "").trim();
}

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * A date cell as YYYY-MM-DD. Accepts Excel date numbers, 2024-04-01,
 * 01-04-2024 / 01/04/2024 / 01.04.2024 (day first, as in India),
 * 01-Apr-2024, 1 Apr 2024 and 01-Apr-24. Returns null when it isn't a date.
 */
export function parseDate(v: RCell | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") {
    if (v < 1 || v > 73051) return null;
    const dt = new Date(Math.round((Math.floor(v) - 25569) * DAY_MS));
    return dt.toISOString().slice(0, 10);
  }
  const s = cellText(v).replace(/(\d)(st|nd|rd|th)\b/gi, "$1");
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(s);
  if (m) return isoOf(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(s);
  if (m) return isoOf(fullYear(+m[3], m[3].length), +m[2], +m[1]);
  m = /^(\d{1,2})[-/. ]?([A-Za-z]{3,9})[-/., ]*(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 3)];
    return mon ? isoOf(fullYear(+m[3], m[3].length), mon, +m[1]) : null;
  }
  m = /^([A-Za-z]{3,9})[ -](\d{1,2}),? (\d{4})$/.exec(s);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase().slice(0, 3)];
    return mon ? isoOf(+m[3], mon, +m[2]) : null;
  }
  return null;
}

/** Two-digit years: 00-29 are 2000s, 30-99 are 1900s (dates of birth and joining). */
function fullYear(y: number, digits: number) {
  if (digits === 4) return y;
  return y < 30 ? 2000 + y : 1900 + y;
}

/** UTC midnight Date of a YYYY-MM-DD string. */
export const dayDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

export function parseYesNo(s: string): boolean | null {
  const n = s.toLowerCase();
  if (["yes", "y", "true", "1", "applicable"].includes(n)) return true;
  if (["no", "n", "false", "0", "not applicable", "na", "n/a"].includes(n)) return false;
  return null;
}

/** Picks a fixed choice by any of its spellings. */
export function pick<T extends string>(s: string, options: Record<T, string[]>): T | null {
  const n = normName(s).replace(/[_-]/g, " ");
  for (const [value, names] of Object.entries(options) as [T, string[]][]) if (names.some((x) => x === n)) return value;
  return null;
}

export const GENDER_NAMES = { MALE: ["male", "m"], FEMALE: ["female", "f"], OTHER: ["other", "transgender", "t", "o", "others"] };
export const MARITAL_NAMES = { SINGLE: ["single", "unmarried"], MARRIED: ["married"], DIVORCED: ["divorced"], WIDOWED: ["widowed", "widow", "widower"] };
export const WORK_MODE_NAMES = { OFFICE: ["office", "in office"], ON_SITE: ["on site", "onsite", "site"], FIELD: ["field"] };
export const PAYMENT_MODE_NAMES = { BANK_TRANSFER: ["bank transfer", "bank", "transfer", "neft", "online", "account transfer"], CHEQUE: ["cheque", "check", "chq"], CASH: ["cash"] };
export const ACCOUNT_TYPE_NAMES = { SAVINGS: ["savings", "saving", "sb"], CURRENT: ["current", "ca"], SALARY: ["salary"] };
export const ATTENDANCE_NAMES = { BRANCH: ["as per branch", "branch", "default", "branch default"], BIOMETRIC: ["biometric", "device", "machine", "biometric device"], MOBILE: ["mobile app", "mobile", "app", "selfie"], BOTH: ["both", "biometric and mobile"] };
export const STATUS_NAMES = { ACTIVE: ["active"], DRAFT: ["draft"], INVITED: ["invited"], ON_NOTICE: ["on notice", "notice"], EXITED: ["exited", "exit", "left", "resigned", "inactive"] };

/** State code from a name or a code ("Telangana", "TG", "telangana"). */
export function parseState(s: string): string | null {
  const n = normName(s);
  const hit = INDIAN_STATES.find((x) => x.code.toLowerCase() === n || normName(x.name) === n || normName(x.name).replace(/ and /g, " & ") === n);
  if (hit) return hit.code;
  if (n === "orissa") return "OR";
  if (n === "pondicherry") return "PY";
  if (n === "telengana") return "TG";
  return null;
}

/** True when a value is a masked placeholder from an export (XXXXXX1234, XXXX XXXX 1234, ****1234). */
export function isMasked(s: string): boolean {
  return /[xX*•]{3,}/.test(s.replace(/\s/g, ""));
}

/** Digits only (spaces, dashes and dots removed). */
export const digitsOf = (s: string) => s.replace(/[\s\-.]/g, "");

/** 10-digit mobile: drops +91, 91 or 0 in front, spaces and dashes. */
export function normMobile(s: string): string {
  let d = s.replace(/[\s\-()]/g, "");
  if (d.startsWith("+91")) d = d.slice(3);
  else if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

/** A long number Excel kept as a number and may have rounded (16+ digits). */
export function lostDigits(v: RCell | undefined): boolean {
  return typeof v === "number" && (Math.abs(v) >= 1e15 || !Number.isInteger(v));
}

/** "Name [CODE]" → CODE, otherwise the text itself. */
export function managerCodeOf(s: string): string {
  const m = /\[\s*([^\]]+?)\s*\]\s*$/.exec(s);
  return (m ? m[1] : s).trim();
}

// ─── Finding the table in a workbook ───────────────────────────────────────

export type SheetTable = {
  sheetName: string;
  /** 1-based row number of the header row in the sheet. */
  headerRow: number;
  /** Column index → field (null for columns we don't read). */
  keys: (SheetKey | null)[];
  headers: string[];
  /** Data rows with their 1-based sheet row number; fully blank rows are left out. */
  rows: { rowNumber: number; cells: RCell[] }[];
};

/** The first visible sheet with an "Employee ID" header in its first 10 rows. */
export function findTable(sheets: RSheet[]): SheetTable | null {
  const ordered = [...sheets.filter((s) => !s.hidden), ...sheets.filter((s) => s.hidden)];
  for (const sheet of ordered) {
    for (let r = 0; r < Math.min(10, sheet.rows.length); r++) {
      const row = sheet.rows[r] ?? [];
      const keys = row.map((c) => (typeof c === "string" ? keyForHeader(c) : null));
      if (!keys.includes("code")) continue;
      if (keys.filter(Boolean).length < 2) continue;
      // A header named twice: the first one wins.
      const seen = new Set<SheetKey>();
      const uniq = keys.map((k) => (k && !seen.has(k) ? (seen.add(k), k) : null));
      const rows: SheetTable["rows"] = [];
      for (let i = r + 1; i < sheet.rows.length; i++) {
        const cells = sheet.rows[i] ?? [];
        if (cells.every((c) => c === null || c === undefined || cellText(c) === "")) continue;
        rows.push({ rowNumber: i + 1, cells });
      }
      return { sheetName: sheet.name, headerRow: r + 1, keys: uniq, headers: row.map((c) => cellText(c)), rows };
    }
  }
  return null;
}

/** Headers in the sheet that aren't read (shown so people know they were skipped). */
export function unknownHeaders(t: SheetTable): string[] {
  const skip = new Set(["importresult", "importproblems", ""]);
  return t.headers.filter((h, i) => !t.keys[i] && !skip.has(normHeader(h)));
}
