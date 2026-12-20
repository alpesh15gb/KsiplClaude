// Dependency-free .xlsx writer for sheets people fill in and send back
// (employee template, export and error report). On top of the plain export
// writer it adds what a fill-in sheet needs: a coloured group band over the
// header, required headers in their own colour, Text-formatted columns (so
// Excel keeps leading zeros and long account numbers), date columns, drop-down
// lists fed from a hidden "Lists" sheet through defined names, frozen panes and
// a filter on the header row.
//
// Pure Node (no Next.js, no DB): safe in route handlers and tests.
import { zip, type ZipEntry } from "@/lib/export/xlsx";

export type CellStyle = "default" | "bold" | "title" | "wrap" | "problem" | "ok" | "muted";
export type WCell = string | number | Date | null | undefined | { v: string | number; style: CellStyle };

export type WColumn = {
  header: string;
  width?: number;
  /** text = General, code = Text format, date = dd-mmm-yyyy. */
  kind?: "text" | "code" | "date";
  /** Header colour: required (orange) or normal. */
  required?: boolean;
  /** Group name for the band above the header; consecutive equal groups merge. */
  group?: string;
  /** Drop-down: name of a list in `lists`. */
  list?: string;
  /** Let people type values that aren't in the list (shows a warning instead of blocking). */
  listAllowOther?: boolean;
};

export type WSheet = {
  name: string;
  columns?: WColumn[];
  rows: WCell[][];
  /** Rows below the data that still get drop-downs and column formats (empty template rows). */
  blankRows?: number;
  hidden?: boolean;
  /** Freeze this many columns on the left (the header is always frozen when columns are given). */
  freezeColumns?: number;
  /** Plain sheets (instructions, lists): no header styling, widths only. */
  plainWidths?: number[];
};

export type WorkbookInput = { sheets: WSheet[]; lists?: Record<string, string[]>; title?: string };

const GROUP_FILLS = ["FFDCEBF7", "FFE2EFDA", "FFFFF2CC", "FFEDE1F5", "FFDDEBEB", "FFF2F2F2"];

// cellXfs indexes
const X = {
  default: 0,
  headReq: 1,
  headOpt: 2,
  date: 3,
  code: 4,
  title: 5,
  bold: 6,
  wrap: 7,
  problem: 8,
  ok: 9,
  muted: 10,
  groupBase: 11, // + group colour index
} as const;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yyyy"/></numFmts>
<fonts count="6">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font>
<font><sz val="11"/><color rgb="FFC00000"/><name val="Calibri"/><family val="2"/></font>
<font><sz val="11"/><color rgb="FF5F6B7A"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="${4 + GROUP_FILLS.length}">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFC65911"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF44546A"/><bgColor indexed="64"/></patternFill></fill>
${GROUP_FILLS.map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join("\n")}
</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${11 + GROUP_FILLS.length}">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
${GROUP_FILLS.map((_, i) => `<xf numFmtId="0" fontId="1" fillId="${4 + i}" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center"/></xf>`).join("\n")}
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const STYLE_OF: Record<CellStyle, number> = { default: X.default, bold: X.bold, title: X.title, wrap: X.wrap, problem: X.problem, ok: X.ok, muted: X.muted };

// ─── Helpers ──────────────────────────────────────────────────────────────

const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
export function xmlEscape(s: string): string {
  return s.replace(INVALID_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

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

const DAY_MS = 86_400_000;
/** Excel serial (1900 system) of a calendar date stored as UTC midnight. */
export function excelSerial(d: Date): number {
  return Math.floor(d.getTime() / DAY_MS) + 25569;
}

function cleanSheetName(raw: string, used: Set<string>, i: number): string {
  const base = (raw.replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim() || `Sheet${i + 1}`).slice(0, 31);
  let name = base;
  let n = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${n++})`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}

const quoteSheet = (name: string) => `'${name.replace(/'/g, "''")}'`;
const listName = (key: string) => `list_${key.replace(/[^A-Za-z0-9_]/g, "_")}`;

function textCell(ref: string, text: string, style: number): string {
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xmlEscape(text)}</t></is></c>`;
}

function cellXml(ref: string, v: WCell, col: WColumn | undefined): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "object" && !(v instanceof Date)) {
    const st = STYLE_OF[v.style];
    if (typeof v.v === "number") return `<c r="${ref}"${st ? ` s="${st}"` : ""}><v>${v.v}</v></c>`;
    return textCell(ref, v.v, st);
  }
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return "";
    return `<c r="${ref}" s="${X.date}"><v>${excelSerial(v)}</v></c>`;
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return "";
    if (col?.kind === "code") return textCell(ref, String(v), X.code);
    return `<c r="${ref}"><v>${v}</v></c>`;
  }
  return textCell(ref, v, col?.kind === "code" ? X.code : X.default);
}

// ─── Sheets ───────────────────────────────────────────────────────────────

type Built = { xml: string; filterRef?: string };

function tableSheetXml(sheet: WSheet, groupColour: Map<string, number>, listNames: Set<string>): Built {
  const cols = sheet.columns ?? [];
  const hasGroups = cols.some((c) => c.group);
  const headerRow = hasGroups ? 2 : 1;
  const firstData = headerRow + 1;
  const lastData = headerRow + sheet.rows.length + (sheet.blankRows ?? 0);
  const rowsXml: string[] = [];
  const merges: string[] = [];

  if (hasGroups) {
    const cells: string[] = [];
    let i = 0;
    while (i < cols.length) {
      const g = cols[i].group ?? "";
      let j = i;
      while (j + 1 < cols.length && (cols[j + 1].group ?? "") === g) j++;
      if (!groupColour.has(g)) groupColour.set(g, groupColour.size % GROUP_FILLS.length);
      const st = X.groupBase + groupColour.get(g)!;
      for (let k = i; k <= j; k++) cells.push(k === i ? textCell(`${columnName(k)}1`, g, st) : `<c r="${columnName(k)}1" s="${st}"/>`);
      if (j > i) merges.push(`${columnName(i)}1:${columnName(j)}1`);
      i = j + 1;
    }
    rowsXml.push(`<row r="1" ht="20" customHeight="1">${cells.join("")}</row>`);
  }
  rowsXml.push(
    `<row r="${headerRow}" ht="32" customHeight="1">${cols.map((c, i) => textCell(`${columnName(i)}${headerRow}`, c.required ? `${c.header} *` : c.header, c.required ? X.headReq : X.headOpt)).join("")}</row>`,
  );
  sheet.rows.forEach((row, ri) => {
    const r = firstData + ri;
    rowsXml.push(`<row r="${r}">${cols.map((c, i) => cellXml(`${columnName(i)}${r}`, row[i], c)).join("")}</row>`);
  });

  const lastCol = columnName(Math.max(0, cols.length - 1));
  const colXml = cols.length
    ? `<cols>${cols
        .map((c, i) => {
          const style = c.kind === "date" ? X.date : c.kind === "code" ? X.code : 0;
          return `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? 14}" customWidth="1"${style ? ` style="${style}"` : ""}/>`;
        })
        .join("")}</cols>`
    : "";

  const validations: string[] = [];
  if (lastData >= firstData) {
    cols.forEach((c, i) => {
      const range = `${columnName(i)}${firstData}:${columnName(i)}${lastData}`;
      if (c.list && listNames.has(c.list)) {
        const style = c.listAllowOther ? ` errorStyle="warning"` : "";
        validations.push(
          `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1"${style} errorTitle="Pick from the list" error="${xmlEscape(c.listAllowOther ? "This isn't in the list. Keep it only if it's an Employee ID." : "Pick a value from the drop-down list.")}" sqref="${range}"><formula1>${listName(c.list)}</formula1></dataValidation>`,
        );
      } else if (c.kind === "date") {
        validations.push(
          `<dataValidation type="date" operator="between" allowBlank="1" showErrorMessage="1" errorStyle="warning" errorTitle="Enter a date" error="Enter a date like 01-Apr-2024." sqref="${range}"><formula1>1</formula1><formula2>73051</formula2></dataValidation>`,
        );
      }
    });
  }

  const freezeCols = sheet.freezeColumns ?? 0;
  const topLeft = `${columnName(freezeCols)}${firstData}`;
  const pane = freezeCols
    ? `<pane xSplit="${freezeCols}" ySplit="${headerRow}" topLeftCell="${topLeft}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="${topLeft}" sqref="${topLeft}"/>`
    : `<pane ySplit="${headerRow}" topLeftCell="A${firstData}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${firstData}" sqref="A${firstData}"/>`;
  const filterRef = cols.length ? `A${headerRow}:${lastCol}${Math.max(headerRow, headerRow + sheet.rows.length)}` : undefined;

  const xml = [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`,
    `<dimension ref="A1:${lastCol}${Math.max(headerRow, headerRow + sheet.rows.length)}"/>`,
    `<sheetViews><sheetView workbookViewId="0">${cols.length ? pane : ""}</sheetView></sheetViews>`,
    `<sheetFormatPr defaultRowHeight="15"/>`,
    colXml,
    `<sheetData>${rowsXml.join("")}</sheetData>`,
    filterRef ? `<autoFilter ref="${filterRef}"/>` : "",
    merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "",
    validations.length ? `<dataValidations count="${validations.length}">${validations.join("")}</dataValidations>` : "",
    `<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>`,
    `</worksheet>`,
  ].join("");
  return { xml, filterRef };
}

function plainSheetXml(sheet: WSheet): Built {
  const rowsXml = sheet.rows.map((row, ri) => `<row r="${ri + 1}">${row.map((v, ci) => cellXml(`${columnName(ci)}${ri + 1}`, v, undefined)).join("")}</row>`);
  const widths = sheet.plainWidths ?? [];
  const xml = [
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`,
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`,
    `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`,
    `<sheetFormatPr defaultRowHeight="15"/>`,
    widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "",
    `<sheetData>${rowsXml.join("")}</sheetData>`,
    `<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>`,
    `</worksheet>`,
  ].join("");
  return { xml };
}

// ─── Workbook ─────────────────────────────────────────────────────────────

/** Builds the .xlsx bytes. `lists` become columns of a hidden "Lists" sheet plus defined names. */
export function writeWorkbook(input: WorkbookInput): Buffer {
  const lists = Object.entries(input.lists ?? {}).filter(([, v]) => v.length > 0);
  const listNames = new Set(lists.map(([k]) => k));
  const sheets: WSheet[] = [...input.sheets];
  let listsSheetIndex = -1;
  if (lists.length) {
    const height = Math.max(...lists.map(([, v]) => v.length));
    const rows: WCell[][] = [lists.map(([k]) => ({ v: k, style: "bold" as const }))];
    for (let r = 0; r < height; r++) rows.push(lists.map(([, v]) => v[r] ?? null));
    listsSheetIndex = sheets.length;
    sheets.push({ name: "Lists", rows, hidden: true, plainWidths: lists.map(() => 28) });
  }
  const used = new Set<string>();
  const names = sheets.map((s, i) => cleanSheetName(s.name, used, i));
  const groupColour = new Map<string, number>();
  const built = sheets.map((s) => (s.columns ? tableSheetXml(s, groupColour, listNames) : plainSheetXml(s)));

  const defined: string[] = [];
  built.forEach((b, i) => {
    if (b.filterRef) {
      const [a, z] = b.filterRef.split(":");
      const abs = (ref: string) => ref.replace(/^([A-Z]+)(\d+)$/, "$$$1$$$2");
      defined.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xmlEscape(`${quoteSheet(names[i])}!${abs(a)}:${abs(z)}`)}</definedName>`);
    }
  });
  if (listsSheetIndex >= 0) {
    lists.forEach(([k, v], ci) => {
      const col = columnName(ci);
      defined.push(`<definedName name="${listName(k)}">${xmlEscape(`${quoteSheet(names[listsSheetIndex])}!$${col}$2:$${col}$${v.length + 1}`)}</definedName>`);
    });
  }
  // The first visible sheet opens; hidden sheets are never the active tab.
  const active = Math.max(0, sheets.findIndex((s) => !s.hidden));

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
          sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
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
          (input.title ? `<dc:title>${xmlEscape(input.title)}</dc:title>` : "") +
          `<dc:creator>PeopleNexa</dc:creator>` +
          `<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}</dcterms:created>` +
          `</cp:coreProperties>`,
      ),
    },
    {
      name: "xl/workbook.xml",
      data: xml(
        head +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<bookViews><workbookView activeTab="${active}" firstSheet="0"/></bookViews><sheets>` +
          names.map((n, i) => `<sheet name="${xmlEscape(n)}" sheetId="${i + 1}"${sheets[i].hidden ? ` state="hidden"` : ""} r:id="rId${i + 1}"/>`).join("") +
          `</sheets>` +
          (defined.length ? `<definedNames>${defined.join("")}</definedNames>` : "") +
          `</workbook>`,
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: xml(
        head +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
          `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
          `</Relationships>`,
      ),
    },
    { name: "xl/styles.xml", data: xml(STYLES) },
    ...built.map((b, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml(b.xml) })),
  ];
  return zip(files);
}
