// The compute worker (recomputeRange) end to end for one employee: machine punches in, AttendanceDay rows out.
// Runs against the in-memory fake client (./fake-db), passed as recomputeRange's db argument.
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { recomputeRange } from "@/lib/services/attendance/compute";
import { createFakeDb, type FakeDb } from "./fake-db";

const T = "tenant_1";
const E = "emp_1";
const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
/** IST wall clock stored as UTC components, like RawPunch.punchLocal. */
const wall = (s: string) => new Date(`${s.replace(" ", "T")}:00.000Z`);
/** The real instant for an IST wall clock. */
const utc = (s: string) => new Date(wall(s).getTime() - 330 * 60_000);

let n = 0;
function machinePunch(at: string) {
  n++;
  return {
    id: `raw_${n}`, tenantId: T, dedupeKey: `k${n}`, source: "WEBHOOK", ebioCode: "101", employeeId: null, deviceSerial: "SN1", deviceId: "dev_1",
    deviceName: "Reception", punchLocal: wall(at), punchUtc: utc(at), downloadLocal: null, direction: null, deviceDirection: null, workCode: null,
    verificationType: null, gpsLat: null, gpsLng: null, ebioLogId: null, isIllegal: false, flags: [], payload: {}, deliveryId: null,
  };
}

function setup(punches: string[]): FakeDb {
  return createFakeDb({
    employee: [{ id: E, tenantId: T, status: "ACTIVE", branchId: null, departmentId: null, dateOfJoining: d("2025-01-01"), dateOfExit: null, branch: null }],
    shift: [{
      id: "gen", tenantId: T, code: "GEN", name: "General", type: "FIXED", startTime: "09:30", endTime: "18:30", crossesMidnight: false, breakMinutes: 30,
      requiredMinutes: null, bandStart: null, bandEnd: null, coreStart: null, coreEnd: null, graceInMin: 10, graceOutMin: 10, fullDayMinMinutes: 450,
      halfDayMinMinutes: 240, veryLateAfterMin: 120, otAfterMin: 30, windowBeforeMin: 240, windowAfterMin: 360, isActive: true, deletedAt: null,
    }],
    weeklyOffPattern: [{ id: "wo", tenantId: T, name: "Sundays", rule: { days: [0] } }],
    employeeShiftPlan: [{ id: "plan", tenantId: T, employeeId: E, validFrom: d("2025-01-01"), validTo: null, shiftId: "gen", rotationId: null, rotationStartDate: null, weeklyOffPatternId: "wo", autoDetectShift: false }],
    employeeBiometricIdentity: [{ id: "bio", tenantId: T, employeeId: E, ebioCode: "101", validFrom: d("2025-01-01"), validTo: null }],
    biometricDevice: [{ id: "dev_1", tenantId: T, serialNumber: "SN1", isAttendanceDevice: true }],
    rawPunch: punches.map(machinePunch),
  });
}

const run = (db: FakeDb, from: string, to: string) => recomputeRange(T, { from, to, employeeIds: [E], realTime: false }, db as unknown as PrismaClient);
const day = (db: FakeDb, date: string) => db.tables.attendanceDay?.find((r) => (r.attendanceDate as Date).getTime() === d(date).getTime()) as Record<string, unknown> | undefined;

describe("recomputeRange (one employee, General shift 09:30 to 18:30, 10 min grace)", () => {
  // 1 Dec 2026 is a Tuesday; 6 Dec a Sunday.
  const db = setup([
    "2026-12-01 09:25", "2026-12-01 18:40", // on time
    "2026-12-02 10:07", "2026-12-02 19:06", // 37 min late
    "2026-12-03 09:28", //                     no out punch
  ]);

  it("writes one row per day and reports the stats", async () => {
    const s = await run(db, "2026-12-01", "2026-12-06");
    expect(s).toMatchObject({ employees: 1, days: 6, skippedLocked: 0 });
    expect(db.tables.attendanceDay).toHaveLength(6);
  });

  it("marks a full day with both punches PRESENT and not late", () => {
    const r = day(db, "2026-12-01")!;
    expect(r.status).toBe("PRESENT");
    expect(r.isLate).toBe(false);
    expect(r.isMissedPunch).toBe(false);
    expect(r.punchCount).toBe(2);
    expect((r.firstInLocal as Date).toISOString()).toBe("2026-12-01T09:25:00.000Z");
    expect((r.lastOutLocal as Date).toISOString()).toBe("2026-12-01T18:40:00.000Z");
    expect(Number(r.payableValue)).toBe(1);
  });

  it("marks a day in after the grace as late, still present", () => {
    const r = day(db, "2026-12-02")!;
    expect(r.status).toBe("PRESENT");
    expect(r.isLate).toBe(true);
    expect(r.lateInMinutes).toBe(37);
  });

  it("marks a day with only the in punch MISSED_PUNCH", () => {
    const r = day(db, "2026-12-03")!;
    expect(r.status).toBe("MISSED_PUNCH");
    expect(r.isMissedPunch).toBe(true);
    expect(r.isInProgress).toBe(false);
  });

  it("marks a working day with no punches absent and Sunday as the weekly off", () => {
    expect(day(db, "2026-12-04")!.status).toBe("ABSENT");
    expect(day(db, "2026-12-06")!.status).toBe("WEEKLY_OFF");
  });

  it("is repeatable: a second run updates the same rows", async () => {
    await run(db, "2026-12-01", "2026-12-06");
    expect(db.tables.attendanceDay).toHaveLength(6);
    expect(day(db, "2026-12-02")!.lateInMinutes).toBe(37);
  });

  it("ignores punches from a door machine", async () => {
    const door = setup(["2026-12-01 09:25", "2026-12-01 18:40"]);
    door.tables.biometricDevice[0].isAttendanceDevice = false;
    await run(door, "2026-12-01", "2026-12-01");
    expect(day(door, "2026-12-01")!.status).toBe("ABSENT");
  });
});
