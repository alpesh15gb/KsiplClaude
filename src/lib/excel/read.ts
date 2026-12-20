// Dependency-free reader for .xlsx (and .csv) files people upload.
//
// .xlsx: reads the ZIP central directory, inflates the parts we need
// (workbook, its relationships, shared strings and the worksheets) and pulls
// the cell values out of the sheet XML. Values come back as strings, numbers
// or booleans: dates stay Excel serial numbers, and the caller decides per
// column whether a number is a date. Works with files saved by Excel,
// LibreOffice and Google Sheets (shared strings, inline strings, rich text).
//
// Limits keep a bad file from using up the server: 20 MB upload, 120 MB of
// unpacked XML, and the caller caps the row count.
//
// Pure Node: safe in route handlers and tests.
import { inflateRawSync } from "node:zlib";

export type RCell = string | number | boolean | null;
export type RSheet = { name: string; hidden: boolean; rows: RCell[][] };

export class SheetReadError extends Error {}

const MAX_FILE = 20 * 1024 * 1024;
const MAX_PART = 120 * 1024 * 1024;

// ─── ZIP ──────────────────────────────────────────────────────────────────

type ZipItem = { name: string; method: number; compSize: number; size: number; offset: number };

function listZip(buf: Buffer): ZipItem[] {
  // End of central directory: last 22 bytes plus an optional comment of up to 64 KB.
  const from = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new SheetReadError("This isn't a valid Excel file. Save it as .xlsx and try again.");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const items: ZipItem[] = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new SheetReadError("This Excel file looks damaged. Open it in Excel, save it again and retry.");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    items.push({ name, method, compSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return items;
}

function readPart(buf: Buffer, item: ZipItem): Buffer {
  const p = item.offset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw new SheetReadError("This Excel file looks damaged. Open it in Excel, save it again and retry.");
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + item.compSize);
  if (item.method === 0) return Buffer.from(data);
  if (item.method !== 8) throw new SheetReadError("This Excel file uses a packing method we can't read. Save it again as .xlsx from Excel.");
  try {
    return inflateRawSync(data, { maxOutputLength: MAX_PART });
  } catch {
    throw new SheetReadError("This Excel file is too large or damaged to read.");
  }
}

// ─── XML ──────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function xmlDecode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[e];
  });
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? xmlDecode(m[2] ?? m[3] ?? "") : null;
}

/** Text of an <si> or <is>: all <t> runs, without phonetic (<rPh>) runs. */
function runText(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let out = "";
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean))) out += xmlDecode(m[1] ?? "");
  return out;
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

function parseSheet(xml: string, shared: string[]): RCell[][] {
  const rows: RCell[][] = [];
  const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? "";
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let rm: RegExpExecArray | null;
  let nextRow = 0;
  while ((rm = rowRe.exec(data))) {
    const rAttr = attr(rm[1], "r");
    const rowIdx = rAttr ? Number(rAttr) - 1 : nextRow;
    nextRow = rowIdx + 1;
    const body = rm[2] ?? "";
    const row: RCell[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let nextCol = 0;
    while ((cm = cellRe.exec(body))) {
      const ref = attr(cm[1], "r");
      const ci = ref ? colIndex(ref) : nextCol;
      nextCol = ci + 1;
      const inner = cm[2] ?? "";
      const t = attr(cm[1], "t") ?? "n";
      const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value: RCell = null;
      if (t === "s") value = v !== undefined ? (shared[Number(v)] ?? "") : null;
      else if (t === "inlineStr") value = runText(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? "");
      else if (t === "str") value = v !== undefined ? xmlDecode(v) : null;
      else if (t === "b") value = v === "1";
      else if (t === "e") value = null;
      else if (v !== undefined && v.trim() !== "") {
        const num = Number(v);
        value = Number.isFinite(num) ? num : xmlDecode(v);
      }
      if (value !== null && value !== "") row[ci] = value;
    }
    rows[rowIdx] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows.map((r) => Array.from(r, (x) => (x === undefined ? null : x)));
}

// ─── CSV ──────────────────────────────────────────────────────────────────

export function parseCsv(text: string): RCell[][] {
  const s = text.replace(/^\uFEFF/, "");
  const rows: RCell[][] = [];
  let row: RCell[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === ",") {
      row.push(cell === "" ? null : cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell === "" ? null : cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell === "" ? null : cell);
    rows.push(row);
  }
  return rows;
}

// ─── Workbook ─────────────────────────────────────────────────────────────

function looksLikeZip(buf: Buffer) {
  return buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
}

/** Reads every sheet of an .xlsx file, or the one table of a .csv file. */
export function readWorkbook(buf: Buffer, fileName = ""): RSheet[] {
  if (buf.length > MAX_FILE) throw new SheetReadError("This file is larger than 20 MB. Split it into smaller files.");
  if (!looksLikeZip(buf)) {
    if (/\.csv$/i.test(fileName) || !/\.xls[xm]?$/i.test(fileName)) {
      const text = buf.toString("utf8");
      if (text.includes("\u0000")) throw new SheetReadError("We can read .xlsx and .csv files. Old .xls files need to be saved as .xlsx first.");
      return [{ name: "CSV", hidden: false, rows: parseCsv(text) }];
    }
    throw new SheetReadError("We can read .xlsx and .csv files. If this is an old .xls file, open it in Excel and save it as .xlsx.");
  }
  const items = listZip(buf);
  const byName = new Map(items.map((i) => [i.name.replace(/^\//, ""), i]));
  const get = (name: string) => {
    const it = byName.get(name.replace(/^\//, ""));
    return it ? readPart(buf, it).toString("utf8") : null;
  };
  const wb = get("xl/workbook.xml");
  if (!wb) throw new SheetReadError("This file has no worksheet in it. Save it as .xlsx and try again.");
  const relsXml = get("xl/_rels/workbook.xml.rels") ?? "";
  const rels = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = attr(m[1], "Id");
    const target = attr(m[1], "Target");
    if (id && target) rels.set(id, target);
  }
  const sharedXml = get("xl/sharedStrings.xml");
  const shared: string[] = [];
  if (sharedXml) for (const m of sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\s*\/>/g)) shared.push(runText(m[1] ?? ""));

  const sheets: RSheet[] = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const name = attr(m[1], "name") ?? `Sheet${sheets.length + 1}`;
    const rid = attr(m[1], "r:id") ?? attr(m[1], "id");
    const state = attr(m[1], "state");
    let target = rid ? rels.get(rid) : undefined;
    if (!target) continue;
    target = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    const xml = get(target);
    if (xml === null) continue;
    sheets.push({ name, hidden: state === "hidden" || state === "veryHidden", rows: parseSheet(xml, shared) });
  }
  if (!sheets.length) throw new SheetReadError("This file has no worksheet in it. Save it as .xlsx and try again.");
  return sheets;
}
