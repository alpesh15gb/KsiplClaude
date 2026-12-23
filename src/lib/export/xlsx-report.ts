// Excel writer for printable attendance reports: like ./xlsx.ts (and built on its ZIP and XML helpers), plus
// what a register needs on paper: thin borders on every table cell, a dark header that repeats on every
// printed page, status cells coloured like the app (P green, A red, HD amber, leave blue, off grey,
// on duty orange), frozen name columns, A4 landscape or portrait, fitted to the page width.
//
// Pure: no Next.js, no database. Safe in route handlers, jobs and tests.
import type { Tone } from "@/shared/attendance-report";
import { columnName, sheetNames, xmlEscape, zip, type ZipEntry } from "./xlsx";

export type { Tone };
export type RCell = string | number | null | undefined;
export type RColumn = { header: string; kind?: "text" | "int" | "decimal" | "center"; width?: number };
export type RSheet = {
  name: string;
  /** First line is the big title; the rest are smaller lines under it. */
  title?: string[];
  columns: RColumn[];
  rows: RCell[][];
  /** Colour for a cell, by [row][column]; null = plain. */
  tones?: (Tone | null)[][];
  totals?: RCell[];
  /** Columns kept in view while scrolling sideways (e.g. code and name). */
  freezeColumns?: number;
  orientation?: "landscape" | "portrait";
  /** Lines under the table (legend, notes). */
  footer?: string[];
};

export const XLSX_REPORT_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const TONES: Tone[] = ["present", "absent", "half", "leave", "off", "duty", "missed"];
const TONE_FILL: Record<Tone, string> = {
  present: "FFC6EFCE", absent: "FFFFC7CE", half: "FFFFEB9C", leave: "FFDDEBF7", off: "FFEDEDED", duty: "FFFCE4D6", missed: "FFFFF2CC",
};
const TONE_FONT: Record<Tone, string> = {
  present: "FF006100", absent: "FF9C0006", half: "FF9C5700", leave: "FF1F4E78", off: "FF595959", duty: "FFC65911", missed: "FF9C0006",
};

// cellXfs indexes
const S = { title: 1, sub: 2, header: 3, text: 4, int: 5, dec: 6, center: 7, totText: 8, totNum: 9, tone0: 10 } as const;

const STYLES = (() => {
  const fonts = [
    `<font><sz val="10"/><name val="Calibri"/><family val="2"/></font>`,
    `<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>`,
    `<font><sz val="10"/><color rgb="FF595959"/><name val="Calibri"/><family val="2"/></font>`,
    `<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>`,
    `<font><b/><sz val="10"/><name val="Calibri"/><family val="2"/></font>`,
    ...TONES.map((t) => `<font><b/><sz val="10"/><color rgb="${TONE_FONT[t]}"/><name val="Calibri"/><family val="2"/></font>`),
  ];
  const fills = [
    `<fill><patternFill patternType="none"/></fill>`,
    `<fill><patternFill patternType="gray125"/></fill>`,
    `<fill><patternFill patternType="solid"><fgColor rgb="FF1F2A44"/><bgColor indexed="64"/></patternFill></fill>`,
    `<fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>`,
    ...TONES.map((t) => `<fill><patternFill patternType="solid"><fgColor rgb="${TONE_FILL[t]}"/><bgColor indexed="64"/></patternFill></fill>`),
  ];
  const thin = `<left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/>`;
  const xf = (font: number, fill: number, border: number, numFmt: number, align?: string) =>
    `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${numFmt ? ` applyNumberFormat="1"` : ""}${font ? ` applyFont="1"` : ""}${fill ? ` applyFill="1"` : ""}${border ? ` applyBorder="1"` : ""}${align ? ` applyAlignment="1"><alignment ${align}/></xf>` : "/>"}`;
  const xfs = [
    xf(0, 0, 0, 0),
    xf(1, 0, 0, 0),
    xf(2, 0, 0, 0),
    xf(3, 2, 1, 0, `horizontal="center" vertical="center" wrapText="1"`),
    xf(0, 0, 1, 0, `vertical="center"`),
    xf(0, 0, 1, 3, `vertical="center"`),
    xf(0, 0, 1, 164, `vertical="center"`),
    xf(0, 0, 1, 0, `horizontal="center" vertical="center"`),
    xf(4, 3, 1, 0, `vertical="center"`),
    xf(4, 3, 1, 164, `vertical="center"`),
    ...TONES.map((_, i) => xf(5 + i, 4 + i, 1, 0, `horizontal="center" vertical="center"`)),
  ];
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="1"><numFmt numFmtId="164" formatCode="0.##"/></numFmts>` +
    `<fonts count="${fonts.length}">${fonts.join("")}</fonts>` +
    `<fills count="${fills.length}">${fills.join("")}</fills>` +
    `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${thin}</border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`
  );
})();

function textCell(ref: string, text: string, style: number): string {
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
}

function cell(ref: string, v: RCell, col: RColumn, tone: Tone | null, total: boolean): string {
  const toneStyle = tone ? S.tone0 + TONES.indexOf(tone) : null;
  const empty = v === null || v === undefined || v === "";
  if (empty) {
    // Keep the border (and colour) on empty cells, so the printed grid has no holes.
    const s = toneStyle ?? (total ? S.totText : col.kind === "center" ? S.center : S.text);
    return `<c r="${ref}" s="${s}"/>`;
  }
  if (typeof v === "number" && Number.isFinite(v) && !toneStyle) {
    const s = total ? S.totNum : col.kind === "int" ? S.int : S.dec;
    return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
  }
  return textCell(ref, String(v), toneStyle ?? (total ? S.totText : col.kind === "center" || col.kind === "int" || col.kind === "decimal" ? S.center : S.text));
}

function widths(sheet: RSheet): number[] {
  return sheet.columns.map((c, i) => {
    if (c.width) return c.width;
    let max = Math.max(...c.header.split("\n").map((l) => l.length));
    for (const r of sheet.rows) max = Math.max(max, String(r[i] ?? "").length);
    if (sheet.totals) max = Math.max(max, String(sheet.totals[i] ?? "").length);
    return Math.min(40, Math.max(5, max + 2));
  });
}

function sheetXml(sheet: RSheet): { xml: string; headerRow: number } {
  const cols = sheet.columns;
  const out: string[] = [];
  let r = 0;
  const lastCol = columnName(Math.max(0, cols.length - 1));
  (sheet.title ?? []).forEach((line, i) => {
    r++;
    out.push(`<row r="${r}"${i === 0 ? ` ht="20" customHeight="1"` : ""}>${textCell(`A${r}`, line, i === 0 ? S.title : S.sub)}</row>`);
  });
  if (sheet.title?.length) r++;
  r++;
  const headerRow = r;
  const tall = cols.some((c) => c.header.includes("\n"));
  out.push(`<row r="${r}"${tall ? ` ht="28" customHeight="1"` : ""}>${cols.map((c, i) => textCell(`${columnName(i)}${r}`, c.header, S.header)).join("")}</row>`);
  sheet.rows.forEach((row, ri) => {
    r++;
    out.push(`<row r="${r}">${cols.map((c, i) => cell(`${columnName(i)}${r}`, row[i], c, sheet.tones?.[ri]?.[i] ?? null, false)).join("")}</row>`);
  });
  if (sheet.totals) {
    r++;
    out.push(`<row r="${r}">${cols.map((c, i) => cell(`${columnName(i)}${r}`, sheet.totals![i], c, null, true)).join("")}</row>`);
  }
  if (sheet.footer?.length) {
    r++;
    for (const line of sheet.footer) {
      r++;
      out.push(`<row r="${r}">${textCell(`A${r}`, line, S.sub)}</row>`);
    }
  }
  const fc = Math.min(sheet.freezeColumns ?? 0, cols.length);
  const topLeft = `${columnName(fc)}${headerRow + 1}`;
  const pane = fc
    ? `<pane xSplit="${fc}" ySplit="${headerRow}" topLeftCell="${topLeft}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="${topLeft}" sqref="${topLeft}"/>`
    : `<pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/>`;
  const merges = (sheet.title ?? []).map((_, i) => `<mergeCell ref="A${i + 1}:${lastCol}${i + 1}"/>`);
  const xml = [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`,
    `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>`,
    `<dimension ref="A1:${lastCol}${Math.max(r, 1)}"/>`,
    `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>`,
    `<sheetFormatPr defaultRowHeight="15"/>`,
    cols.length ? `<cols>${widths(sheet).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "",
    `<sheetData>${out.join("")}</sheetData>`,
    cols.length > 1 && merges.length ? `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>` : "",
    `<printOptions horizontalCentered="1"/>`,
    `<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>`,
    `<pageSetup paperSize="9" orientation="${sheet.orientation ?? "landscape"}" fitToWidth="1" fitToHeight="0"/>`,
    `<headerFooter><oddFooter>&amp;L&amp;8&amp;A&amp;R&amp;8Page &amp;P of &amp;N</oddFooter></headerFooter>`,
    `</worksheet>`,
  ].join("");
  return { xml, headerRow };
}

export function writeReportXlsx(sheets: RSheet[], opts: { title?: string; when?: Date } = {}): Buffer {
  const list: RSheet[] = sheets.length ? sheets : [{ name: "Sheet 1", columns: [], rows: [] }];
  const names = sheetNames(list.map((s) => s.name));
  const when = opts.when ?? new Date();
  const iso = when.toISOString().replace(/\.\d{3}Z$/, "Z");
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
  const xml = (s: string) => Buffer.from(s, "utf8");
  const built = list.map(sheetXml);
  // The header row repeats at the top of every printed page.
  const printTitles = built
    .map((b, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${names[i].replace(/'/g, "''")}'!$${b.headerRow}:$${b.headerRow}</definedName>`)
    .join("");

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
          `</sheets>` +
          (list.some((s) => s.columns.length) ? `<definedNames>${printTitles}</definedNames>` : "") +
          `</workbook>`,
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
    ...built.map((b, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml(b.xml) })),
  ];
  return zip(files, when);
}
