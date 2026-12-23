// Pure helpers behind the attendance reports (src/shared/attendance-report.ts) and the styled Excel writer.
import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { dayCode, hm, monthWeeks, resolvePeriod, t12, toneFor, weekStart } from "@/shared/attendance-report";
import { crc32 } from "@/lib/export/xlsx";
import { writeReportXlsx } from "@/lib/export/xlsx-report";

const TODAY = "2026-12-23";

describe("resolvePeriod", () => {
  it("a day is just that date", () => {
    const r = resolvePeriod({ period: "day", date: "2026-12-21" }, TODAY);
    expect(r.ok && r.value).toMatchObject({ period: "day", from: "2026-12-21", to: "2026-12-21", label: "Mon, 21 Dec 2026", slug: "2026-12-21" });
  });
  it("a week runs Monday to Sunday around the date", () => {
    const r = resolvePeriod({ period: "week", date: "2026-12-23" }, TODAY);
    expect(r.ok && r.value).toMatchObject({ from: "2026-12-21", to: "2026-12-27", label: "Week of 21 – 27 Dec 2026" });
    const across = resolvePeriod({ period: "week", date: "2026-12-31" }, TODAY);
    expect(across.ok && across.value.label).toBe("Week of 28 Dec 2026 – 3 Jan 2027");
    expect(weekStart("2026-11-01")).toBe("2026-10-26"); // a Sunday belongs to the week before
  });
  it("a month takes a day or YYYY-MM, and old ?month= links still work", () => {
    const a = resolvePeriod({ period: "month", date: "2026-02-14" }, TODAY);
    expect(a.ok && a.value).toMatchObject({ from: "2026-02-01", to: "2026-02-28", label: "February 2026", slug: "2026-02" });
    const b = resolvePeriod({ month: "2026-11" }, TODAY);
    expect(b.ok && b.value).toMatchObject({ period: "month", from: "2026-11-01", to: "2026-11-30" });
    const leap = resolvePeriod({ period: "month", date: "2028-02" }, TODAY);
    expect(leap.ok && leap.value.dates).toHaveLength(29);
  });
  it("fixed reports ignore the picked period", () => {
    const r = resolvePeriod({ period: "day", date: "2026-11-18" }, TODAY, "month");
    expect(r.ok && r.value.from).toBe("2026-11-01");
    const w = resolvePeriod({ period: "month", date: "2026-11" }, TODAY, "week");
    expect(w.ok && w.value.from).toBe("2026-10-26");
  });
  it("ranges are checked", () => {
    expect(resolvePeriod({ period: "range", from: "2026-12-01", to: "2026-12-10" }, TODAY).ok).toBe(true);
    expect(resolvePeriod({ period: "range", from: "2026-12-10", to: "2026-12-01" }, TODAY).ok).toBe(false);
    expect(resolvePeriod({ period: "range", from: "2026-01-01", to: "2026-06-01" }, TODAY).ok).toBe(false);
    expect(resolvePeriod({ period: "day", date: "2026-02-30" }, TODAY).ok).toBe(false);
    expect(resolvePeriod({ period: "year", date: "2026-02-01" }, TODAY).ok).toBe(false);
    expect(resolvePeriod({}, TODAY).ok && resolvePeriod({}, TODAY)).toMatchObject({ value: { from: TODAY } });
  });
});

describe("codes, colours and formatting", () => {
  it("maps statuses to colours and register codes", () => {
    expect(toneFor("PRESENT")).toBe("present");
    expect(toneFor("WEEKLY_OFF_WORKED")).toBe("present");
    expect(toneFor("ABSENT")).toBe("absent");
    expect(toneFor("HALF_DAY")).toBe("half");
    expect(toneFor("ON_LEAVE")).toBe("leave");
    expect(toneFor("HOLIDAY")).toBe("off");
    expect(toneFor(null)).toBeNull();
    expect(dayCode("ON_LEAVE", "CL")).toBe("CL");
    expect(dayCode("NOT_JOINED", "NJ")).toBe("–");
    expect(dayCode(undefined)).toBe("");
  });
  it("formats hours and wall-clock times", () => {
    expect(hm(497)).toBe("8:17");
    expect(hm(0)).toBe("");
    expect(t12(new Date("2026-12-01T09:05:00Z"))).toBe("9:05 AM");
    expect(t12(new Date("2026-12-01T00:30:00Z"))).toBe("12:30 AM");
    expect(t12(new Date("2026-12-01T18:40:00Z"))).toBe("6:40 PM");
  });
  it("lays a month out Monday to Sunday", () => {
    const weeks = monthWeeks("2026-11"); // 1 Nov 2026 is a Sunday
    expect(weeks).toHaveLength(6);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2026-11-01"]);
    expect(weeks[5][0]).toBe("2026-11-30");
    expect(weeks.flat().filter(Boolean)).toHaveLength(30);
  });
});

function unzip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = method === 8 ? inflateRawSync(buf.subarray(start, start + size)) : buf.subarray(start, start + size);
    expect(crc32(data)).toBe(crc);
    out.set(name, data.toString("utf8"));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("writeReportXlsx", () => {
  const book = unzip(
    writeReportXlsx([
      {
        name: "Muster",
        title: ["Test Constructions", "Monthly muster, November 2026"],
        columns: [{ header: "Code" }, { header: "Name" }, { header: "01\nSu", kind: "center" }, { header: "P", kind: "decimal" }],
        rows: [["T1", "Ravi & Sons <x>", "P", 1.5], ["T2", "=cmd", "", 0]],
        tones: [[null, null, "present", null], [null, null, null, null]],
        totals: ["", "Present each day", 1, 1.5],
        freezeColumns: 2,
        footer: ["Half days count 0.5."],
      },
      { name: "Muster", columns: [{ header: "A" }], rows: [] },
    ], { title: "Muster", when: new Date("2026-12-01T00:00:00Z") }),
  );
  it("writes two sheets with unique names, print titles and A4 landscape", () => {
    const wb = book.get("xl/workbook.xml")!;
    expect(wb).toContain('name="Muster"');
    expect(wb).toContain('name="Muster (2)"');
    expect(wb).toContain("_xlnm.Print_Titles");
    const s1 = book.get("xl/worksheets/sheet1.xml")!;
    expect(s1).toContain('paperSize="9" orientation="landscape" fitToWidth="1"');
    expect(s1).toContain('xSplit="2" ySplit="4"'); // two title lines, a gap, then the header on row 4
    expect(s1).toContain('<mergeCell ref="A1:D1"/>');
  });
  it("escapes text, colours status cells and keeps numbers numeric", () => {
    const s1 = book.get("xl/worksheets/sheet1.xml")!;
    expect(s1).toContain("Ravi &amp; Sons &lt;x&gt;");
    expect(s1).toMatch(/<c r="C5" t="inlineStr" s="10">/); // first tone style = present
    expect(s1).toContain('<c r="D5" s="6"><v>1.5</v></c>');
    expect(s1).toContain('<c r="C6" s="7"/>'); // empty cells keep their border
    expect(book.get("xl/styles.xml")).toContain("FFC6EFCE");
  });
});
