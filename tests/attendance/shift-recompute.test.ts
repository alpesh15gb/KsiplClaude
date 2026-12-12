// Recalculating attendance after shift changes (src/lib/services/attendance/shift-recompute.ts) with the in-memory
// database: which days get queued (never locked months, never the future), and who is affected by a change.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb, type FakeDb } from "./fake-db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    return holder.db;
  },
}));

const R = await import("@/lib/services/attendance/shift-recompute");

const T = "tenant_1";
const TODAY = "2026-12-12";
const d = (s: string) => new Date(`${s}T00:00:00Z`);
const ymd = (x: unknown) => (x as Date).toISOString().slice(0, 10);

let db: FakeDb;
beforeEach(() => {
  db = createFakeDb({
    attendancePeriodLock: [],
    attendanceRecomputeJob: [],
    employeeShiftPlan: [],
    shiftAssignment: [],
    shiftRotation: [],
  });
  holder.db = db;
});

const jobs = () => (db.tables.attendanceRecomputeJob ?? []).map((j) => `${j.employeeId}|${ymd(j.attendanceDate)}`).sort();

describe("open period", () => {
  it("with no locked month, reaches back 62 days", async () => {
    expect(await R.openPeriodStart(T, undefined, TODAY)).toBe("2026-10-11");
  });

  it("starts the day after the latest locked month", async () => {
    db.tables.attendancePeriodLock = [
      { tenantId: T, status: "LOCKED", periodStart: d("2026-10-01"), periodEnd: d("2026-10-31") },
      { tenantId: T, status: "LOCKED", periodStart: d("2026-11-01"), periodEnd: d("2026-11-30") },
      { tenantId: T, status: "UNLOCKED", periodStart: d("2026-12-01"), periodEnd: d("2026-12-31") },
    ];
    expect(await R.openPeriodStart(T, undefined, TODAY)).toBe("2026-12-01");
  });

  it("an old lock doesn't stretch the reach past 62 days", async () => {
    db.tables.attendancePeriodLock = [{ tenantId: T, status: "LOCKED", periodStart: d("2026-06-01"), periodEnd: d("2026-06-30") }];
    expect(await R.openPeriodStart(T, undefined, TODAY)).toBe("2026-10-11");
  });
});

describe("queueing days", () => {
  it("queues each person for each day from the change to today, due now", async () => {
    const q = await R.queueRecomputeRange(T, ["a", "b", "a"], { from: "2026-12-10" }, "shift.plan.assign", undefined, TODAY);
    expect(q).toEqual({ employees: 2, days: 6, from: "2026-12-10", to: TODAY });
    expect(jobs()).toEqual(["a|2026-12-10", "a|2026-12-11", "a|2026-12-12", "b|2026-12-10", "b|2026-12-11", "b|2026-12-12"]);
    expect(db.tables.attendanceRecomputeJob.every((j) => (j.notBefore as Date).getTime() <= Date.now() && j.reason === "shift.plan.assign")).toBe(true);
  });

  it("a plan starting in the future queues nothing (those days are computed when they come)", async () => {
    const q = await R.queueRecomputeRange(T, ["a"], { from: "2026-12-20" }, "shift.plan.assign", undefined, TODAY);
    expect(q.days).toBe(0);
    expect(jobs()).toEqual([]);
  });

  it("never reaches into a locked month", async () => {
    db.tables.attendancePeriodLock = [{ tenantId: T, status: "LOCKED", periodStart: d("2026-11-01"), periodEnd: d("2026-12-10") }];
    const q = await R.queueRecomputeRange(T, ["a"], { from: "2026-11-15" }, "x", undefined, TODAY);
    expect(q.from).toBe("2026-12-11");
    expect(jobs()).toEqual(["a|2026-12-11", "a|2026-12-12"]);
  });

  it("a range ending in the future stops at today", async () => {
    await R.queueRecomputeRange(T, ["a"], { from: "2026-12-11", to: "2026-12-13" }, "roster.set", undefined, TODAY);
    expect(jobs()).toEqual(["a|2026-12-11", "a|2026-12-12"]);
  });

  it("a day already waiting (for example a punch in its one-minute wait) becomes due now, without a second job", async () => {
    const later = new Date(Date.now() + 60_000);
    db.tables.attendanceRecomputeJob = [{ id: "j1", tenantId: T, employeeId: "a", attendanceDate: d("2026-12-12"), reason: "MOBILE_PUNCH", notBefore: later }];
    await R.queueRecomputeRange(T, ["a"], { from: "2026-12-12" }, "roster.set", undefined, TODAY);
    expect(db.tables.attendanceRecomputeJob).toHaveLength(1);
    expect(db.tables.attendanceRecomputeJob[0].reason).toBe("roster.set");
    expect((db.tables.attendanceRecomputeJob[0].notBefore as Date).getTime()).toBeLessThan(later.getTime());
  });

  it("nobody affected means nothing queued", async () => {
    expect((await R.queueRecomputeRange(T, [], { from: "2026-12-01" }, "x", undefined, TODAY)).days).toBe(0);
  });

  it("the confirmation says from when", () => {
    expect(R.recalculatingNote({ employees: 3, days: 9, from: "2026-11-03", to: TODAY })).toBe(" Attendance from 3 Nov is being recalculated.");
    expect(R.recalculatingNote({ employees: 0, days: 0, from: null, to: null })).toBe("");
  });
});

describe("who a change affects", () => {
  beforeEach(() => {
    db.tables.shiftRotation = [
      { id: "rot1", tenantId: T, steps: [{ day: 0, shiftId: "gen" }, { day: 1, weeklyOff: true }] },
      { id: "rot2", tenantId: T, steps: [{ day: 0, shiftId: "night" }] },
    ];
    db.tables.employeeShiftPlan = [
      { tenantId: T, employeeId: "on-gen", shiftId: "gen", rotationId: null, weeklyOffPatternId: "wo-sun", validFrom: d("2026-01-01"), validTo: null },
      { tenantId: T, employeeId: "left-gen", shiftId: "gen", rotationId: null, weeklyOffPatternId: "wo-sun", validFrom: d("2026-01-01"), validTo: d("2026-09-30") },
      { tenantId: T, employeeId: "on-rot1", shiftId: null, rotationId: "rot1", weeklyOffPatternId: null, validFrom: d("2026-01-01"), validTo: null },
      { tenantId: T, employeeId: "on-rot2", shiftId: null, rotationId: "rot2", weeklyOffPatternId: null, validFrom: d("2026-01-01"), validTo: null },
      { tenantId: T, employeeId: "on-night", shiftId: "night", rotationId: null, weeklyOffPatternId: "wo-sat-sun", validFrom: d("2026-01-01"), validTo: null },
    ];
    db.tables.shiftAssignment = [
      { tenantId: T, employeeId: "rostered", shiftId: "gen", date: d("2026-12-05") },
      { tenantId: T, employeeId: "rostered-long-ago", shiftId: "gen", date: d("2026-08-05") },
    ];
  });

  it("a shift: people on it by plan, through a rotation, or rostered onto it in the open period", async () => {
    const ids = (await R.employeesUsingShift(T, "gen", "2026-10-11")).sort();
    expect(ids).toEqual(["on-gen", "on-rot1", "rostered"]);
  });

  it("a weekly-off pattern and a rotation: people whose current plan uses it", async () => {
    expect(await R.employeesUsingPattern(T, "wo-sun", "2026-10-11")).toEqual(["on-gen"]);
    expect(await R.employeesUsingRotation(T, "rot2", "2026-10-11")).toEqual(["on-rot2"]);
  });

  it("an edit to a shift's rules queues the open period for those people", async () => {
    const q = await R.queueForRulesEdit(T, { shiftId: "night" }, "shift.update", undefined, TODAY);
    // The night shift is used directly and inside rotation 2.
    expect(q).toMatchObject({ employees: 2, from: "2026-10-11", to: TODAY, days: 2 * 63 });
    expect(new Set(db.tables.attendanceRecomputeJob.map((j) => j.employeeId))).toEqual(new Set(["on-night", "on-rot2"]));
  });
});
