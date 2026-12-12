// Small dependency-free Excel (.xlsx) writer for report exports (spec §11.4).
//
// An .xlsx file is a ZIP of Office Open XML parts. We build the parts as strings
// (inline strings, so no shared-strings table), deflate them with node:zlib and
// write the ZIP local headers, central directory and end record by hand.
//
// Each sheet gets optional title lines, a bold header row that stays frozen
// while scrolling, column widths sized to the content, numbers as real numbers
// (Indian lakh grouping for amounts and counts), calendar dates as real Excel
// dates shown "10 Dec 2026", and an optional bold totals row.
//
// Pure: no Next.js, no database. Safe in route handlers, jobs and tests.
import { crc32 as zlibCrc32, deflateRawSync } from "node:zlib";

export type XlsxKind = "text" | "int" | "decimal" | "money" | "date";
export type XlsxCell = string | number | boolean | Date | null | undefined;
export type XlsxColumn = { header: string; kind?: XlsxKind; width?: number };
export type XlsxSheet = {
  name: string;
  /** Lines above the table (report name, period, filters). */
  title?: string[];
  columns: XlsxColumn[];
  rows: XlsxCell[][];
  /** Bold last row, e.g. ["Total", null, 12, 3450.5]. */
  totals?: XlsxCell[];
};

export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** CRC-32 (IEEE), as stored in ZIP headers. */
export function crc32(data: Uint8Array): number {
  return zlibCrc32(data) >>> 0;
}

// ─── XML helpers ───────────────────────────────────────────────────────────

// Control characters XML 1.0 does not allow (everything below 0x20 except tab, LF, CR).
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function xmlEscape(s: string): string {
  return s.replace(INVALID_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function columnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Excel sheet names: at most 31 characters, none of [ ] : * ? / \, unique in the book. */
export function sheetNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw, i) => {
    let base = raw.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim().replace(/^'+|'+$/g, "") || `Sheet ${i + 1}`;
    base = base.slice(0, 31).trim();
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`;
      name = base.slice(0, 31 - suffix.length).trim() + suffix;
    }
    used.add(name.toLowerCase());
    return name;
  });
}

// ─── Styles ────────────────────────────────────────────────────────────────

// Indian grouping (12,34,567) through conditional sections.
const LAKH_MONEY = "[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00";
const LAKH_INT = "[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0";

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/><numFmt numFmtId="165" formatCode="${xmlEscape(LAKH_MONEY)}"/><numFmt numFmtId="166" formatCode="${xmlEscape(LAKH_INT)}"/><numFmt numFmtId="167" formatCode="0.0"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="13"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F4F4"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA5B1"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const S = { text: 0, header: 1, date: 2, money: 3, int: 4, decimal: 5, title: 6, bold: 7 } as const;
const BOLD_OF: Record<number, number> = { 0: 7, 2: 8, 3: 9, 4: 10, 5: 11 };

function numberStyle(kind: XlsxKind | undefined): number {
  if (kind === "money") return S.money;
  if (kind === "int") return S.int;
  if (kind === "decimal") return S.decimal;
  return S.text; // General
}

// ─── Cells ─────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

/** Excel serial date (1900 system) of the calendar day of `d` (UTC). */
export function excelDate(d: Date): number {
  return Math.floor(d.getTime() / DAY_MS) + 25569;
}

function cellXml(ref: string, v: XlsxCell, kind: XlsxKind | undefined, bold: boolean): string {
  if (v === null || v === undefined || v === "") return "";
  const st = (base: number) => {
    const s = bold ? (BOLD_OF[base] ?? S.bold) : base;
    return s ? ` s="${s}"` : "";
  };
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return "";
    return `<c r="${ref}"${st(S.date)}><v>${excelDate(v)}</v></c>`;
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "";
    return `<c r="${ref}"${st(numberStyle(kind))}><v>${v}</v></c>`;
  }
  return textCell(ref, typeof v === "boolean" ? (v ? "Yes" : "No") : v, bold ? S.bold : S.text);
}

function textCell(ref: string, text: string, style: number): string {
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
}

function displayLength(v: XlsxCell, kind: XlsxKind | undefined): number {
  if (v === null || v === undefined) return 0;
  if (v instanceof Date) return 11;
  if (typeof v === "number") {
    const digits = String(Math.trunc(Math.abs(v))).length;
    return digits + Math.floor(digits / 2) + (kind === "money" ? 3 : kind === "decimal" ? 2 : 0) + (v < 0 ? 1 : 0);
  }
  const s = String(v);
  return Math.max(...s.split("\n").map((l) => l.length));
}

function widthsFor(sheet: XlsxSheet): number[] {
  return sheet.columns.map((c, i) => {
    if (c.width) return c.width;
    let max = c.header.length;
    for (const r of sheet.rows) max = Math.max(max, displayLength(r[i], c.kind));
    if (sheet.totals) max = Math.max(max, displayLength(sheet.totals[i], c.kind));
    return Math.min(50, Math.max(8, max + 2));
  });
}

function sheetXml(sheet: XlsxSheet): string {
  const cols = sheet.columns;
  const rowsXml: string[] = [];
  let r = 0;
  for (const line of sheet.title ?? []) {
    r++;
    rowsXml.push(`<row r="${r}">${textCell(`A${r}`, line, r === 1 ? S.title : S.text)}</row>`);
  }
  if (sheet.title?.length) r++; // one empty row between the title and the table
  r++;
  const headerRow = r;
  rowsXml.push(`<row r="${r}">${cols.map((c, i) => textCell(`${columnName(i)}${r}`, c.header, S.header)).join("")}</row>`);
  for (const row of sheet.rows) {
    r++;
    rowsXml.push(`<row r="${r}">${cols.map((c, i) => cellXml(`${columnName(i)}${r}`, row[i], c.kind, false)).join("")}</row>`);
  }
  if (sheet.totals) {
    r++;
    rowsXml.push(`<row r="${r}">${cols.map((c, i) => cellXml(`${columnName(i)}${r}`, sheet.totals![i], c.kind, true)).join("")}</row>`);
  }
  const last = `${columnName(Math.max(0, cols.length - 1))}${Math.max(r, 1)}`;
  const widths = widthsFor(sheet);
  return [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`,
    `<dimension ref="A1:${last}"/>`,
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/></sheetView></sheetViews>`,
    `<sheetFormatPr defaultRowHeight="15"/>`,
    cols.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "",
    `<sheetData>${rowsXml.join("")}</sheetData>`,
    `<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>`,
    `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>`,
    `</worksheet>`,
  ].join("");
}

// ─── ZIP ───────────────────────────────────────────────────────────────────

export type ZipEntry = { name: string; data: Buffer };

function dosDateTime(d: Date) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/** A plain ZIP archive (deflate, UTF-8 names, no ZIP64: fine below 4 GB). */
export function zip(entries: ZipEntry[], when = new Date()): Buffer {
  const { time, date } = dosDateTime(when);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const packed = deflateRawSync(e.data, { level: 6 });
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, packed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by
    central.writeUInt16LE(20, 6); // needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk
    central.writeUInt16LE(0, 36); // internal attributes
    central.writeUInt32LE(0, 38); // external attributes
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cd, end]);
}

// ─── Workbook ──────────────────────────────────────────────────────────────

/** Builds the .xlsx bytes. At least one sheet; an empty list gets one blank sheet. */
export function writeXlsx(sheets: XlsxSheet[], opts: { title?: string; author?: string; when?: Date } = {}): Buffer {
  const list = sheets.length ? sheets : [{ name: "Sheet 1", columns: [], rows: [] }];
  const names = sheetNames(list.map((s) => s.name));
  const when = opts.when ?? new Date();
  const iso = when.toISOString().replace(/\.\d{3}Z$/, "Z");
  const xml = (s: string) => Buffer.from(s, "utf8");
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;

  const files: ZipEntry[] = [
    {
      name: "[Content_Types].xml",
      data: xml(
        head +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
          `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
          `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
          `</Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      data: xml(
        head +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
          `</Relationships>`,
      ),
    },
    {
      name: "docProps/core.xml",
      data: xml(
        head +
          `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
          (opts.title ? `<dc:title>${xmlEscape(opts.title)}</dc:title>` : "") +
          (opts.author ? `<dc:creator>${xmlEscape(opts.author)}</dc:creator>` : "") +
          `<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created>` +
          `</cp:coreProperties>`,
      ),
    },
    {
      name: "xl/workbook.xml",
      data: xml(
        head +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<bookViews><workbookView/></bookViews><sheets>` +
          names.map((n, i) => `<sheet name="${xmlEscape(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
          `</sheets></workbook>`,
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: xml(
        head +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
          `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
          `</Relationships>`,
      ),
    },
    { name: "xl/styles.xml", data: xml(STYLES) },
    ...list.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml(sheetXml(s)) })),
  ];
  return zip(files, when);
}
