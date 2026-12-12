import { describe, expect, it } from "vitest";
import {
  attendanceDateForPunch,
  describeRule,
  formatTimings,
  isOffByRule,
  parseRotationSteps,
  parseWeeklyOffRule,
  resolveRoster,
  shiftInstance,
  shiftPreview,
  validateShiftRules,
  weekStart,
  type PatternLite,
  type PlanLite,
  type RotationLite,
  type ShiftLite,
  type ShiftRulesInput,
} from "@/lib/services/shifts-core";

const shift = (id: string, startTime: string, endTime: string): ShiftLite => ({
  id,
  code: id.toUpperCase(),
  name: id,
  type: "FIXED",
  startTime,
  endTime,
  crossesMidnight: endTime < startTime,
  colour: null,
  isActive: true,
  breakMinutes: 30,
  windowBeforeMin: 240,
  windowAfterMin: 360,
});

const office: PatternLite = { id: "wo-office", rule: { days: [0], saturdays: [2, 4] }, halfDayOffs: null };
const plan = (p: Partial<PlanLite> & { employeeId: string }): PlanLite => ({
  id: `plan-${p.employeeId}`,
  validFrom: "2026-01-01",
  validTo: null,
  shiftId: "gen",
  rotationId: null,
  rotationStartDate: null,
  weeklyOffPatternId: null,
  ...p,
});
const maps = (patterns: PatternLite[] = [], rotations: RotationLite[] = []) => ({
  patterns: new Map(patterns.map((p) => [p.id, p])),
  rotations: new Map(rotations.map((r) => [r.id, r])),
});

describe("weekly offs", () => {
  it("marks Sundays and only the 2nd and 4th Saturdays (December 2026)", () => {
    // Saturdays in Dec 2026: 5 (1st), 12 (2nd), 19 (3rd), 26 (4th)
    expect(isOffByRule(office.rule, "2026-12-05")).toBe(false);
    expect(isOffByRule(office.rule, "2026-12-12")).toBe(true);
    expect(isOffByRule(office.rule, "2026-12-19")).toBe(false);
    expect(isOffByRule(office.rule, "2026-12-26")).toBe(true);
    expect(isOffByRule(office.rule, "2026-12-13")).toBe(true); // Sunday
    expect(isOffByRule(office.rule, "2026-12-14")).toBe(false); // Monday
  });

  it("resolves a plan with the pattern into WO days", () => {
    const r = resolveRoster(["e1"], "2026-12-07", "2026-12-13", { plans: [plan({ employeeId: "e1", weeklyOffPatternId: "wo-office" })], overrides: [], ...maps([office]) });
    const days = r.get("e1")!;
    expect(days.map((d) => (d.isWeeklyOff ? "WO" : d.shiftId))).toEqual(["gen", "gen", "gen", "gen", "gen", "WO", "WO"]);
  });

  it("parses and describes rules tolerantly", () => {
    expect(parseWeeklyOffRule({ days: [0, "6", 9], saturdays: [2] })).toEqual({ days: [0, 6], saturdays: [] });
    expect(parseWeeklyOffRule({ days: [], saturdays: [] })).toBeNull();
    expect(describeRule({ days: [0], saturdays: [2, 4] })).toBe("Sunday + 2nd and 4th Saturday");
  });

  it("flags half-day offs without removing the shift", () => {
    const p: PatternLite = { id: "p", rule: { days: [0], saturdays: [] }, halfDayOffs: { days: [6], saturdays: [] } };
    const [sat] = resolveRoster(["e1"], "2026-12-05", "2026-12-05", { plans: [plan({ employeeId: "e1", weeklyOffPatternId: "p" })], overrides: [], ...maps([p]) }).get("e1")!;
    expect(sat).toMatchObject({ isWeeklyOff: false, isHalfDayOff: true, shiftId: "gen" });
  });
});

describe("rotations", () => {
  const rot: RotationLite = {
    id: "r",
    cycleDays: 4,
    steps: parseRotationSteps([{ day: 0, shiftId: "am" }, { day: 1, shiftId: "am" }, { day: 2, shiftId: "pm" }, { day: 3, weeklyOff: true }], 4),
  };

  it("cycles from the rotation start date, before and after it", () => {
    const r = resolveRoster(["e1"], "2026-12-08", "2026-12-17", {
      plans: [plan({ employeeId: "e1", validFrom: "2026-01-01", shiftId: null, rotationId: "r", rotationStartDate: "2026-12-10" })],
      overrides: [],
      ...maps([], [rot]),
    });
    expect(r.get("e1")!.map((d) => (d.isWeeklyOff ? "WO" : d.shiftId))).toEqual(["pm", "WO", "am", "am", "pm", "WO", "am", "am", "pm", "WO"]);
    expect(r.get("e1")![0].source).toBe("ROTATION");
  });

  it("pads missing steps as weekly offs", () => {
    expect(parseRotationSteps([{ day: 0, shiftId: "x" }], 3)).toEqual([{ day: 0, shiftId: "x" }, { day: 1, weeklyOff: true }, { day: 2, weeklyOff: true }]);
  });
});

describe("overrides and plan history", () => {
  it("lets a roster row win over the plan, and closed plans hand over cleanly", () => {
    const plans = [
      plan({ id: "old", employeeId: "e1", validFrom: "2026-01-01", validTo: "2026-12-09", shiftId: "gen", weeklyOffPatternId: "wo-office" }),
      plan({ id: "new", employeeId: "e1", validFrom: "2026-12-10", shiftId: "site", weeklyOffPatternId: "wo-office" }),
    ];
    const r = resolveRoster(["e1", "e2"], "2026-12-09", "2026-12-13", {
      plans,
      overrides: [
        { employeeId: "e1", date: "2026-12-11", shiftId: "ngt", isWeeklyOff: false, source: "MANUAL" },
        { employeeId: "e1", date: "2026-12-13", shiftId: null, isWeeklyOff: false, source: "MANUAL" },
        { employeeId: "e1", date: "2026-12-10", shiftId: "site", isWeeklyOff: true, source: "MANUAL" },
      ],
      ...maps([office]),
    });
    const d = r.get("e1")!;
    expect(d[0]).toMatchObject({ shiftId: "gen", planId: "old", source: "PLAN" });
    expect(d[1]).toMatchObject({ isWeeklyOff: true, shiftId: null, source: "MANUAL" });
    expect(d[2]).toMatchObject({ shiftId: "ngt", source: "MANUAL" });
    expect(d[3]).toMatchObject({ isWeeklyOff: true }); // 12 Dec = 2nd Saturday
    expect(d[4]).toMatchObject({ isWeeklyOff: false, shiftId: null, source: "MANUAL" }); // Sunday turned into a working day with no shift
    expect(r.get("e2")!.every((x) => x.source === "NONE" && x.shiftId === null)).toBe(true);
  });
});

describe("night shift", () => {
  const ngt = shift("ngt", "22:00", "06:00");

  it("counts on the day it starts and ends the next morning", () => {
    expect(shiftInstance("2026-12-09", ngt)).toEqual({
      date: "2026-12-09",
      start: "2026-12-09T22:00",
      end: "2026-12-10T06:00",
      windowOpen: "2026-12-09T18:00",
      windowClose: "2026-12-10T12:00",
      endsNextDay: true,
    });
    expect(formatTimings("22:00", "06:00")).toBe("10:00 PM – 6:00 AM (next day)");
  });

  it("puts the 06:00 out-punch on the start date", () => {
    const r = resolveRoster(["e1"], "2026-12-08", "2026-12-11", { plans: [plan({ employeeId: "e1", shiftId: "ngt" })], overrides: [], ...maps() });
    const days = new Map(r.get("e1")!.map((d) => [d.date, d]));
    const shifts = new Map([["ngt", ngt]]);
    expect(attendanceDateForPunch("2026-12-10T06:02", days, shifts)).toBe("2026-12-09");
    expect(attendanceDateForPunch("2026-12-10T21:55", days, shifts)).toBe("2026-12-10");
  });
});

describe("shift rules", () => {
  const base: ShiftRulesInput = {
    type: "FIXED",
    startTime: "09:30",
    endTime: "18:30",
    breakMinutes: 60,
    requiredMinutes: null,
    bandStart: null,
    bandEnd: null,
    coreStart: null,
    coreEnd: null,
    graceInMin: 10,
    graceOutMin: 10,
    fullDayMinMinutes: 450,
    halfDayMinMinutes: 240,
    veryLateAfterMin: 120,
    otAfterMin: 30,
    windowBeforeMin: 240,
    windowAfterMin: 360,
  };

  it("accepts the General shift and previews it", () => {
    expect(validateShiftRules(base).errors).toEqual({});
    expect(shiftPreview(base)).toContain("Late after 9:40 AM · First half absent after 11:30 AM · Half day under 4 h · Full day from 7 h 30 m");
  });

  it("rejects same start/end, half ≥ full, and full above net hours", () => {
    expect(validateShiftRules({ ...base, endTime: "09:30" }).errors.endTime).toBeTruthy();
    expect(validateShiftRules({ ...base, halfDayMinMinutes: 450 }).errors.halfDayMinMinutes).toBeTruthy();
    expect(validateShiftRules({ ...base, fullDayMinMinutes: 500 }).errors.fullDayMinMinutes).toBeTruthy();
  });

  it("finds Monday of the week", () => {
    expect(weekStart("2026-12-10")).toBe("2026-12-07");
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
  });
});
