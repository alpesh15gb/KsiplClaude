import { describe, expect, it } from "vitest";
import { emptyToNull, formatDate, formatINR, initials, maskTail, toDateInput } from "@/lib/utils";

describe("formatINR", () => {
  it.each([
    [0, "₹0"],
    [999, "₹999"],
    [1000, "₹1,000"],
    [125000, "₹1,25,000"],
    [1234567, "₹12,34,567"],
    [10000000, "₹1,00,00,000"],
    [1250.5, "₹1,250.5"],
    [99.999, "₹100"],
  ])("formats %d as %s", (n, want) => {
    expect(formatINR(n)).toBe(want);
  });

  it("can drop the symbol", () => {
    expect(formatINR(125000, false)).toBe("1,25,000");
  });
});

describe("formatDate", () => {
  it("uses the '10 Dec 2026' style", () => {
    expect(formatDate(new Date("2026-12-10T00:00:00Z"))).toBe("10 Dec 2026");
    expect(formatDate("2026-01-05")).toBe("05 Jan 2026");
  });
  it("treats dates as UTC calendar dates", () => {
    expect(formatDate(new Date("2026-12-10T23:30:00Z"))).toBe("10 Dec 2026");
  });
  it("returns a dash for missing or invalid input", () => {
    expect(formatDate(null)).toBe("—");
    expect(formatDate(undefined)).toBe("—");
    expect(formatDate("not a date")).toBe("—");
  });
});

describe("maskTail", () => {
  it("masks all but the last 4", () => {
    expect(maskTail("123456789012")).toBe("••••9012");
    expect(maskTail("ABCPM1234K")).toBe("••••234K");
  });
  it("supports a custom keep and short values", () => {
    expect(maskTail("123456789012", 2)).toBe("••••12");
    expect(maskTail("1234")).toBe("1234");
    expect(maskTail("")).toBe("—");
    expect(maskTail(null)).toBe("—");
  });
});

describe("small helpers", () => {
  it("initials", () => {
    expect(initials("Anil Mehta")).toBe("AM");
    expect(initials("Priya Nair Menon")).toBe("PM");
    expect(initials("ravi")).toBe("RA");
    expect(initials("  ")).toBe("?");
  });
  it("toDateInput", () => {
    expect(toDateInput(new Date("2026-12-10T00:00:00Z"))).toBe("2026-12-10");
    expect(toDateInput(null)).toBe("");
  });
  it("emptyToNull", () => {
    expect(emptyToNull({ a: "", b: "  ", c: "x", d: 0 })).toEqual({ a: null, b: null, c: "x", d: 0 });
  });
});
