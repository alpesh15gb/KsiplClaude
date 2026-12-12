// Pure helpers of the attendance services and screens.
import { describe, expect, it } from "vitest";
import { istNow, istToday, policyFromSettings, toEngineRotationSteps, toEngineWeeklyOff } from "@/lib/services/attendance/compute";
import { DEFAULT_ATTENDANCE_SETTINGS } from "@/lib/services/attendance/settings-read";
import { toCsv } from "@/lib/services/attendance/periods";
import { DEFAULT_POLICY_RECORD } from "@/lib/attendance/engine-pkg/index.js";
import { fmtDate, fmtMinutes, fmtMonth, fmtTime, shiftMonth, statusLetter } from "@/components/attendance/status";

describe("policyFromSettings", () => {
  it("starts from the engine defaults and applies the company settings", () => {
    const p = policyFromSettings({
      ...DEFAULT_ATTENDANCE_SETTINGS,
      hoursMode: "EFFECTIVE",
      otEnabled: false,
      otRoundingMin: 30,
      offDayWorkEarns: "OT",
      unresolvedMpAtLock: "HD",
      regularisationWindowDays: 10,
      regularisationMonthlyLimit: 5,
    });
    expect(p.id).toBe("__tenant__");
    expect(p).toMatchObject({ hoursMode: "EFFECTIVE", otEnabled: false, otRoundingMin: 30, offDayWorkEarns: "OT", unresolvedMpAtLock: "HD", regularisationWindowDays: 10, regularisationMonthlyLimit: 5 });
    // Everything the settings don't cover stays as the engine's default.
    for (const k of Object.keys(DEFAULT_POLICY_RECORD) as (keyof typeof DEFAULT_POLICY_RECORD)[]) {
      if (["id", "hoursMode", "otEnabled", "otRoundingMin", "offDayWorkEarns", "unresolvedMpAtLock", "regularisationWindowDays", "regularisationMonthlyLimit"].includes(k)) continue;
      expect(p[k], k).toEqual(DEFAULT_POLICY_RECORD[k]);
    }
  });

  it("with default settings keeps the default limits", () => {
    const p = policyFromSettings(DEFAULT_ATTENDANCE_SETTINGS);
    expect(p).toMatchObject({ hoursMode: "GROSS", otEnabled: true, regularisationWindowDays: 7, regularisationMonthlyLimit: 3 });
  });
});

describe("toEngineWeeklyOff", () => {
  it("maps Sundays plus 2nd and 4th Saturdays", () => {
    expect(toEngineWeeklyOff({ days: [0], saturdays: [2, 4] })).toEqual({ weekdays: [0], nthWeekdays: [{ weekday: 6, nth: [2, 4] }] });
  });
  it("maps plain weekly days with no Saturday rule", () => {
    expect(toEngineWeeklyOff({ days: [0, 6] })).toEqual({ weekdays: [0, 6], nthWeekdays: [] });
    expect(toEngineWeeklyOff({ days: [0], saturdays: [] })).toEqual({ weekdays: [0], nthWeekdays: [] });
  });
  it("passes an engine-shaped rule through", () => {
    const rule = { weekdays: [5], nthWeekdays: [{ weekday: 6, nth: [1, 3] }] };
    expect(toEngineWeeklyOff(rule)).toEqual(rule);
  });
  it("treats a missing rule as no weekly off", () => {
    expect(toEngineWeeklyOff(null)).toEqual({ weekdays: [], nthWeekdays: [] });
    expect(toEngineWeeklyOff(undefined)).toEqual({ weekdays: [], nthWeekdays: [] });
  });
});

describe("toEngineRotationSteps", () => {
  it("places shifts by day and fills the rest with weekly offs", () => {
    expect(toEngineRotationSteps(4, [{ day: 0, shiftId: "A" }, { day: 1, shiftId: "B" }, { day: 2, weeklyOff: true }])).toEqual(["A", "B", "WEEKLY_OFF", "WEEKLY_OFF"]);
  });
  it("ignores steps outside the cycle and steps without a shift", () => {
    expect(toEngineRotationSteps(2, [{ day: -1, shiftId: "X" }, { day: 2, shiftId: "Y" }, { day: 1, shiftId: null }, { day: 0, shiftId: "N" }])).toEqual(["N", "WEEKLY_OFF"]);
  });
  it("handles junk input", () => {
    expect(toEngineRotationSteps(3, "nope")).toEqual(["WEEKLY_OFF", "WEEKLY_OFF", "WEEKLY_OFF"]);
    expect(toEngineRotationSteps(0, [])).toEqual([]);
  });
});

describe("IST clock", () => {
  it("is UTC + 5:30 and rolls the date at 18:30 UTC", () => {
    expect(istNow(new Date("2026-12-10T04:12:30Z"))).toBe("2026-12-10T09:42:30");
    expect(istToday(new Date("2026-12-10T18:29:59Z"))).toBe("2026-12-10");
    expect(istToday(new Date("2026-12-10T18:30:00Z"))).toBe("2026-12-11");
  });
});

describe("toCsv", () => {
  const body = (csv: string) => csv.replace(/^﻿/, "");
  it("starts with a byte-order mark and ends rows with CRLF", () => {
    const csv = toCsv([["Code", "Name"], ["E1", "Arjun"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(body(csv)).toBe("Code,Name\r\nE1,Arjun\r\n");
  });
  it("neutralises spreadsheet formulas", () => {
    const csv = body(toCsv([["=HYPERLINK(\"http://x\")", "+91 98", "-5", "@SUM(A1)", "\tTab", "\rCR", "ok=1"]]));
    const cells = csv.trimEnd();
    expect(cells.startsWith(`"'=HYPERLINK(""http://x"")"`)).toBe(true);
    expect(cells).toContain(",'+91 98,");
    expect(cells).toContain(",'-5,");
    expect(cells).toContain(",'@SUM(A1),");
    expect(cells).toContain(",'\tTab,");
    expect(cells).toContain(`,"'\rCR",`);
    expect(cells.endsWith(",ok=1")).toBe(true); // "=" only matters at the start
  });
  it("quotes commas, quotes and new lines; empties null", () => {
    expect(body(toCsv([["a,b", 'say "hi"', "two\nlines", null, undefined, 0]]))).toBe(`"a,b","say ""hi""","two\nlines",,,0\r\n`);
  });
});

describe("status formatting", () => {
  it("formats dates the ui-guide way", () => {
    expect(fmtDate("2026-12-10")).toBe("10 Dec 2026");
    expect(fmtDate("2026-12-10", { weekday: true })).toBe("Thu, 10 Dec 2026");
    expect(fmtDate("2026-01-05", { year: false })).toBe("5 Jan");
    expect(fmtMonth("2026-12")).toBe("December 2026");
  });
  it("formats wall-clock times as 12-hour", () => {
    expect(fmtTime("2026-12-10 09:42:00")).toBe("9:42 AM");
    expect(fmtTime("2026-12-10 00:05:00")).toBe("12:05 AM");
    expect(fmtTime("12:30")).toBe("12:30 PM");
    expect(fmtTime("18:07")).toBe("6:07 PM");
    expect(fmtTime(null)).toBe("");
    expect(fmtTime(undefined)).toBe("");
  });
  it("formats minutes as hours and minutes", () => {
    expect(fmtMinutes(497)).toBe("8h 17m");
    expect(fmtMinutes(480)).toBe("8h");
    expect(fmtMinutes(45)).toBe("45m");
    expect(fmtMinutes(0)).toBe("—");
    expect(fmtMinutes(0, true)).toBe("0m");
  });
  it("moves months across the year end", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });
  it("shows the leave code for leave and the status letter otherwise", () => {
    expect(statusLetter("ON_LEAVE", "CL")).toBe("CL");
    expect(statusLetter("ON_LEAVE", null)).toBe("LV");
    expect(statusLetter("MISSED_PUNCH")).toBe("MP");
    expect(statusLetter(null)).toBe("");
  });
});
