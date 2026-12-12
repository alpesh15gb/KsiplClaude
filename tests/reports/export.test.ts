import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { csvCell, exportDate, toCsv } from "@/lib/export/csv";
import { columnName, crc32, excelDate, sheetNames, writeXlsx, xmlEscape } from "@/lib/export/xlsx";

/** Minimal unzip: walks the central directory, checks each local header and CRC, inflates. */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = buf.readUInt16LE(eocd + 10);
  expect(buf.readUInt16LE(eocd + 8)).toBe(count);
  const cdSize = buf.readUInt32LE(eocd + 12);
  let p = buf.readUInt32LE(eocd + 16);
  expect(p + cdSize).toBe(eocd);
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    expect(flags & 0x0800).toBe(0x0800); // names are UTF-8
    expect([0, 8]).toContain(method);
    // Local header agrees with the central directory.
    expect(buf.readUInt32LE(localOffset)).toBe(0x04034b50);
    expect(buf.readUInt32LE(localOffset + 14)).toBe(crc);
    expect(buf.readUInt32LE(localOffset + 18)).toBe(csize);
    const lName = buf.readUInt16LE(localOffset + 26);
    const lExtra = buf.readUInt16LE(localOffset + 28);
    expect(buf.subarray(localOffset + 30, localOffset + 30 + lName).toString("utf8")).toBe(name);
    const start = localOffset + 30 + lName + lExtra;
    const raw = buf.subarray(start, start + csize);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    expect(data.length).toBe(usize);
    expect(crc32(data)).toBe(crc);
    out.set(name, data.toString("utf8"));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("xlsx writer", () => {
  it("crc32 matches the standard check value", () => {
    expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926);
    expect(crc32(Buffer.alloc(0))).toBe(0);
  });

  it("names columns like Excel", () => {
    expect([0, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  });

  it("turns a calendar date into an Excel serial", () => {
    expect(excelDate(new Date("1970-01-01T00:00:00Z"))).toBe(25569);
    expect(excelDate(new Date("2026-12-10T00:00:00Z"))).toBe(46366);
  });

  it("escapes XML and drops characters XML can't hold", () => {
    expect(xmlEscape(`A & B <c> "d"`)).toBe("A &amp; B &lt;c&gt; &quot;d&quot;");
    expect(xmlEscape("a\u0001b\u000bc\td\ne")).toBe("abc\td\ne");
  });

  it("makes sheet names Excel accepts: short, no banned characters, unique", () => {
    const names = sheetNames(["By branch", "by branch", "Q1/Q2: [draft]?", "A very long sheet name that goes past thirty-one characters", ""]);
    expect(names[0]).toBe("By branch");
    expect(names[1]).toBe("by branch (2)");
    expect(names[2]).not.toMatch(/[[\]:*?/\\]/);
    for (const n of names) expect(n.length).toBeGreaterThan(0);
    for (const n of names) expect(n.length).toBeLessThanOrEqual(31);
    expect(names[4]).toBe("Sheet 5");
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
  });

  it("writes a valid workbook: every part present, CRCs right, typed cells, frozen bold header", () => {
    const when = new Date("2026-12-11T10:00:00Z");
    const buf = writeXlsx(
      [
        {
          name: "Salary register",
          title: ["Salary register summary", "December 2026 · Whole company"],
          columns: [
            { header: "Employee" },
            { header: "Joined", kind: "date" },
            { header: "Paid days", kind: "decimal" },
            { header: "Net pay", kind: "money" },
            { header: "Count", kind: "int" },
          ],
          rows: [
            ["Ramesh & Sons <Pvt>", new Date("2026-12-10T00:00:00Z"), 29.5, 123456.75, 3],
            ["सुनीता शर्मा", null, 0, -500, 0],
          ],
          totals: ["Total", null, 29.5, 122956.75, 3],
        },
        { name: "Salary register", columns: [{ header: "Only" }], rows: [] },
      ],
      { title: "Salary & register", author: "Priya Nair", when },
    );
    expect(buf.subarray(0, 4).readUInt32LE(0)).toBe(0x04034b50);
    const files = unzip(buf);
    expect([...files.keys()].sort()).toEqual(
      ["[Content_Types].xml", "_rels/.rels", "docProps/core.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"].sort(),
    );
    const types = files.get("[Content_Types].xml")!;
    expect(types).toContain('PartName="/xl/worksheets/sheet2.xml"');
    const book = files.get("xl/workbook.xml")!;
    expect(book).toContain('<sheet name="Salary register" sheetId="1" r:id="rId1"/>');
    expect(book).toContain('<sheet name="Salary register (2)" sheetId="2" r:id="rId2"/>');
    expect(files.get("xl/_rels/workbook.xml.rels")).toContain('Target="worksheets/sheet2.xml"');
    expect(files.get("docProps/core.xml")).toContain("<dc:title>Salary &amp; register</dc:title>");

    const s1 = files.get("xl/worksheets/sheet1.xml")!;
    // Two title lines, a blank row, then the header on row 4, frozen below it.
    expect(s1).toContain('<pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/>');
    expect(s1).toMatch(/<c r="A4" t="inlineStr" s="1"><is><t xml:space="preserve">Employee<\/t>/);
    // Text is escaped inline text; Hindi survives.
    expect(s1).toContain("Ramesh &amp; Sons &lt;Pvt&gt;");
    expect(s1).toContain("सुनीता शर्मा");
    // Numbers and dates are real numbers, not text.
    expect(s1).toMatch(/<c r="B5" s="\d+"><v>46366<\/v><\/c>/);
    expect(s1).toMatch(/<c r="D5" s="\d+"><v>123456.75<\/v><\/c>/);
    expect(s1).toMatch(/<c r="D6" s="\d+"><v>-500<\/v><\/c>/);
    expect(s1).toMatch(/<c r="E5" s="\d+"><v>3<\/v><\/c>/);
    expect(s1).not.toContain('r="B6"'); // empty cell left out
    // Totals row is bold (a different style from the body rows).
    const body = /<c r="D5" s="(\d+)">/.exec(s1)![1];
    const total = /<c r="D7" s="(\d+)">/.exec(s1)![1];
    expect(total).not.toBe(body);
    expect(s1).toContain('<dimension ref="A1:E7"/>');
    expect(s1).toMatch(/<cols><col min="1" max="1" width="\d+(\.\d+)?" customWidth="1"\/>/);

    const styles = files.get("xl/styles.xml")!;
    expect(styles).toContain('formatCode="dd mmm yyyy"');
    expect(styles).toMatch(/<font><b\/>/);
  });

  it("writes an empty workbook that still opens", () => {
    const files = unzip(writeXlsx([]));
    expect(files.get("xl/workbook.xml")).toContain('name="Sheet 1"');
  });
});

describe("csv writer", () => {
  it("starts with a byte-order mark and ends rows with CRLF", () => {
    const out = toCsv([
      ["Name", "Net pay"],
      ["Asha", 1234.5],
    ]);
    expect(out.charCodeAt(0)).toBe(0xfeff);
    expect(out.slice(1)).toBe("Name,Net pay\r\nAsha,1234.5\r\n");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("Pune, Head Office")).toBe('"Pune, Head Office"');
    expect(csvCell('He said "ok"')).toBe('"He said ""ok"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell("plain")).toBe("plain");
  });

  it("guards against formulas in text but keeps real numbers", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+91 98200")).toBe("'+91 98200");
    expect(csvCell("-x")).toBe("'-x");
    expect(csvCell("@sum")).toBe("'@sum");
    expect(csvCell("=a,b")).toBe(`"'=a,b"`);
    expect(csvCell(-500)).toBe("-500");
  });

  it("writes dates as DD Mon YYYY and blanks for empty values", () => {
    expect(exportDate(new Date("2026-04-01T00:00:00Z"))).toBe("01 Apr 2026");
    expect(csvCell(new Date("2026-12-10T00:00:00Z"))).toBe("10 Dec 2026");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(true)).toBe("Yes");
  });

  it("keeps ₹ and Hindi text intact", () => {
    expect(toCsv([["₹ लाख"]])).toBe("﻿₹ लाख\r\n");
  });
});
