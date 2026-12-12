import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32, formatExportDate, toCsv, writeXlsx } from "@/lib/services/tasks/xlsx";

/** Minimal unzip: reads the central directory and inflates each entry. */
function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  expect(eocd).toBeGreaterThanOrEqual(0);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    expect(buf.readUInt32LE(localOffset)).toBe(0x04034b50);
    const lName = buf.readUInt16LE(localOffset + 26);
    const lExtra = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lName + lExtra;
    const data = method === 8 ? inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size);
    expect(crc32(data)).toBe(crc);
    out.set(name, data.toString("utf8"));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("writeXlsx", () => {
  const book = writeXlsx([
    {
      name: "Summary by person",
      rows: [
        ["Person", "Assigned", "Done", "On-time %"],
        ["Priya Sharma", 5, 4, 75],
        ["A & B <C>", 0, 0, null],
      ],
      widths: [24, 10, 10, 10],
    },
    {
      name: "Tasks: list/all?",
      rows: [
        ["Title", "Due", "Work date"],
        ["BOQ for Block C", new Date("2026-12-10T13:00:00Z"), new Date("2026-12-10T00:00:00Z")],
      ],
    },
  ]);
  const files = unzip(book);

  it("is a zip with every workbook part", () => {
    expect(book.subarray(0, 2).toString()).toBe("PK");
    for (const part of [
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/sharedStrings.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]) {
      expect(files.has(part), part).toBe(true);
    }
  });

  it("names sheets safely and registers them", () => {
    const wb = files.get("xl/workbook.xml")!;
    expect(wb).toContain('name="Summary by person"');
    expect(wb).toContain('name="Tasks  list all"');
    expect(files.get("[Content_Types].xml")).toContain("/xl/worksheets/sheet2.xml");
  });

  it("writes numbers as numbers, text as escaped shared strings and a bold header", () => {
    const s1 = files.get("xl/worksheets/sheet1.xml")!;
    expect(s1).toContain('<c r="B2"><v>5</v></c>');
    expect(s1).toContain('<c r="A1" t="s" s="1">');
    expect(s1).toContain('state="frozen"');
    expect(s1).toContain('width="24"');
    expect(s1).not.toContain('r="D3"'); // null stays empty
    const sst = files.get("xl/sharedStrings.xml")!;
    expect(sst).toContain("A &amp; B &lt;C&gt;");
    expect(sst).toContain("Priya Sharma");
  });

  it("writes instants in IST and calendar dates as dates", () => {
    const s2 = files.get("xl/worksheets/sheet2.xml")!;
    // 13:00 UTC = 18:30 IST on 10 Dec 2026 -> serial 46366.770833…
    expect(s2).toMatch(/<c r="B2" s="3"><v>46366\.7708/);
    expect(s2).toContain('<c r="C2" s="2"><v>46366</v></c>');
    expect(formatExportDate(new Date("2026-12-10T13:00:00Z"))).toBe("10-Dec-2026 18:30");
    expect(formatExportDate(new Date("2026-12-10T00:00:00Z"))).toBe("10-Dec-2026");
  });
});

describe("toCsv", () => {
  it("quotes per RFC 4180, adds a BOM and guards formulas", () => {
    const csv = toCsv([
      ["Title", "Count", "Due"],
      ['Say "hi", then go', 3, new Date("2026-12-10T13:00:00Z")],
      ["=SUM(A1)", -2, null],
      ["two\nlines", 1.5, new Date("2026-12-10T00:00:00Z")],
    ]);
    expect(csv.startsWith("﻿")).toBe(true);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Title,Count,Due");
    expect(lines[1]).toBe('"Say ""hi"", then go",3,10-Dec-2026 18:30');
    expect(lines[2]).toBe("'=SUM(A1),-2,");
    expect(csv).toContain('"two\nlines",1.5,10-Dec-2026');
  });
});
