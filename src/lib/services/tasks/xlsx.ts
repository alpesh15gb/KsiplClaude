// Tiny dependency-free spreadsheet writers for exports (spec §7.8, §8 exports).
//
// writeXlsx builds a real Office Open XML workbook: the zip container is put
// together by hand (deflateRawSync + CRC-32), with shared strings, a bold
// frozen header row, numbers as numbers and dates as proper date cells.
// toCsv writes RFC 4180 CSV with a UTF-8 BOM so Excel opens it with the right
// encoding.
//
// Dates: a Date that is exactly 00:00 UTC is treated as a calendar date
// (how Prisma returns @db.Date columns) and shown as "10-Dec-2026". Any other
// Date is an instant and is shown in IST wall-clock time as "10-Dec-2026 18:30".
//
// Pure Node (no Next.js, no DB), so it is safe to import from route handlers,
// jobs and tests.
import { deflateRawSync } from "node:zlib";

export type Cell = string | number | null | Date;
export type SheetInput = { name: string; rows: Cell[][]; widths?: number[] };

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ─── Date helpers ─────────────────────────────────────────────────────────

const isValidDate = (d: Date) => !Number.isNaN(d.getTime());
const isCalendarDate = (d: Date) => d.getTime() % DAY_MS === 0;

/** Wall-clock milliseconds to write: UTC midnight stays as is, instants move to IST. */
function wallClockMs(d: Date): number {
  return isCalendarDate(d) ? d.getTime() : d.getTime() + IST_OFFSET_MS;
}

/** "10-Dec-2026" or "10-Dec-2026 18:30" (IST), same rule as the xlsx cells. */
export function formatExportDate(d: Date): string {
  if (!isValidDate(d)) return "";
  const w = new Date(wallClockMs(d));
  const date = `${String(w.getUTCDate()).padStart(2, "0")}-${MONTHS[w.getUTCMonth()]}-${w.getUTCFullYear()}`;
  if (isCalendarDate(d)) return date;
  return `${date} ${String(w.getUTCHours()).padStart(2, "0")}:${String(w.getUTCMinutes()).padStart(2, "0")}`;
}

/** Excel serial number (1900 date system) of the wall-clock value. */
function excelSerial(d: Date): number {
  return wallClockMs(d) / DAY_MS + 25569;
}

// ─── XML helpers ──────────────────────────────────────────────────────────

// Characters XML 1.0 does not allow at all (control characters other than tab, LF, CR).
 
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

function xmlEscape(s: string): string {
  return s.replace(INVALID_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function columnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Excel sheet names: up to 31 characters, none of []:*?/\, unique, not blank. */
function sheetNames(inputs: string[]): string[] {
  const used = new Set<string>();
  return inputs.map((raw, i) => {
    const base = (raw.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim() || `Sheet${i + 1}`).slice(0, 31);
    let name = base;
    let n = 2;
    while (used.has(name.toLowerCase())) {
      const suffix = ` (${n++})`;
      name = base.slice(0, 31 - suffix.length) + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

// Style indexes in styles.xml cellXfs.
const STYLE = { normal: 0, header: 1, date: 2, dateTime: 3, headerDate: 4, headerDateTime: 5 } as const;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yyyy"/><numFmt numFmtId="165" formatCode="dd\\-mmm\\-yyyy hh:mm"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

class SharedStrings {
  private index = new Map<string, number>();
  private list: string[] = [];
  count = 0;
  id(s: string): number {
    this.count++;
    let i = this.index.get(s);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(s);
      this.index.set(s, i);
    }
    return i;
  }
  xml(): string {
    const items = this.list
      .map((s) => {
        const preserve = /^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : "";
        return `<si><t${preserve}>${xmlEscape(s)}</t></si>`;
      })
      .join("");
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.count}" uniqueCount="${this.list.length}">${items}</sst>`;
  }
}

function displayLength(c: Cell): number {
  if (c === null || c === undefined) return 0;
  if (c instanceof Date) return isCalendarDate(c) ? 11 : 17;
  if (typeof c === "number") return String(Math.round(c * 100) / 100).length;
  return Math.max(...String(c).split("\n").map((l) => l.length));
}

function sheetXml(sheet: SheetInput, sst: SharedStrings): string {
  const rows = sheet.rows;
  const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const widths: number[] = [];
  for (let c = 0; c < colCount; c++) {
    const given = sheet.widths?.[c];
    if (given && given > 0) widths.push(Math.min(255, given));
    else {
      let max = 6;
      for (let r = 0; r < Math.min(rows.length, 500); r++) max = Math.max(max, displayLength(rows[r][c] ?? null));
      widths.push(Math.min(60, max + 2));
    }
  }
  const cols = colCount
    ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const body = rows
    .map((row, r) => {
      const header = r === 0;
      const cells = row
        .map((v, c) => {
          const ref = `${columnName(c)}${r + 1}`;
          if (v === null || v === undefined) return "";
          if (v instanceof Date) {
            if (!isValidDate(v)) return "";
            const s = isCalendarDate(v) ? (header ? STYLE.headerDate : STYLE.date) : header ? STYLE.headerDateTime : STYLE.dateTime;
            return `<c r="${ref}" s="${s}"><v>${excelSerial(v)}</v></c>`;
          }
          if (typeof v === "number") {
            if (!Number.isFinite(v)) return "";
            return `<c r="${ref}"${header ? ` s="${STYLE.header}"` : ""}><v>${v}</v></c>`;
          }
          const s = String(v);
          if (s === "") return "";
          return `<c r="${ref}" t="s"${header ? ` s="${STYLE.header}"` : ""}><v>${sst.id(s)}</v></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const freeze =
    rows.length > 1
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${freeze}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${body}</sheetData></worksheet>`;
}

// ─── Zip (stored as deflate, no data descriptors) ─────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: { name: string; data: Buffer }[], when = new Date()): Buffer {
  // DOS date/time of the local (IST) wall clock; only cosmetic.
  const w = new Date(when.getTime() + IST_OFFSET_MS);
  const dosTime = ((w.getUTCHours() & 0x1f) << 11) | ((w.getUTCMinutes() & 0x3f) << 5) | (Math.floor(w.getUTCSeconds() / 2) & 0x1f);
  const dosDate = (((w.getUTCFullYear() - 1980) & 0x7f) << 9) | (((w.getUTCMonth() + 1) & 0x0f) << 5) | (w.getUTCDate() & 0x1f);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const compressed = deflateRawSync(f.data, { level: 6 });
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + compressed.length;
  }
  const centralSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

// ─── Public API ───────────────────────────────────────────────────────────

/**
 * Builds an .xlsx workbook. The first row of every sheet is the bold, frozen
 * header. Numbers stay numbers, Dates become date cells (see the note at the
 * top), null leaves the cell empty. `widths` are column widths in characters;
 * columns without one are sized from their content.
 */
export function writeXlsx(sheets: { name: string; rows: (string | number | null | Date)[][]; widths?: number[] }[]): Buffer {
  const list = sheets.length ? sheets : [{ name: "Sheet1", rows: [] }];
  const names = sheetNames(list.map((s) => s.name));
  const sst = new SharedStrings();
  const sheetFiles = list.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: Buffer.from(sheetXml(s, sst), "utf8") }));

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${list
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const app = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>HRMS</Application></Properties>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names
    .map((n, i) => `<sheet name="${xmlEscape(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("")}</sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join("")}<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${list.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;

  return zip([
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes, "utf8") },
    { name: "_rels/.rels", data: Buffer.from(rootRels, "utf8") },
    { name: "docProps/app.xml", data: Buffer.from(app, "utf8") },
    { name: "xl/workbook.xml", data: Buffer.from(workbook, "utf8") },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRels, "utf8") },
    { name: "xl/styles.xml", data: Buffer.from(STYLES_XML, "utf8") },
    ...sheetFiles,
    { name: "xl/sharedStrings.xml", data: Buffer.from(sst.xml(), "utf8") },
  ]);
}

/**
 * RFC 4180 CSV with CRLF line ends and a UTF-8 BOM (so Excel reads ₹ and
 * Hindi names correctly). Text that Excel would run as a formula (starting
 * with = + - @ or a tab) gets a leading apostrophe. Dates follow the rule at
 * the top of this file.
 */
export function toCsv(rows: (string | number | null | Date)[][]): string {
  const field = (v: string | number | null | Date): string => {
    if (v === null || v === undefined) return "";
    let s: string;
    if (v instanceof Date) s = formatExportDate(v);
    else if (typeof v === "number") s = Number.isFinite(v) ? String(v) : "";
    else {
      s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    }
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + rows.map((r) => r.map(field).join(",")).join("\r\n") + (rows.length ? "\r\n" : "");
}
