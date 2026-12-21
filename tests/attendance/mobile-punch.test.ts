// Phone punch decisions (src/lib/attendance/mobile-punch.ts) with the database replaced by the in-memory fake:
// faked location refused with an HR alert, or kept and sent to the manager and HR; inside / outside a location.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { AppContext } from "@/lib/auth/session";
import type { MobilePunchRequest } from "@/shared/attendance";
import { createFakeDb, type FakeDb } from "./fake-db";

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    return holder.db;
  },
}));

const { PunchError, recordMobilePunch } = await import("@/lib/attendance/mobile-punch");

const T = "tenant_1";
const E = "emp_1";
// Pune HO fence: 18.5204, 73.8567, radius 200 m.
const IN = { lat: 18.5205, lng: 73.8568 };
const OUT = { lat: 18.5304, lng: 73.8567 }; // about 1.1 km north

let db: FakeDb;
const ctx = { tenant: { id: T, outsidePunchApproval: "ANY_ONE" }, user: { id: "user_1", employeeId: E } } as unknown as AppContext;

function seed(opts: { mock?: "REFUSE_AND_ALERT" | "RECORD_FOR_APPROVAL"; assigned?: boolean; outside?: "BLOCK" | "FLAG"; suspect?: "RECORD_FOR_APPROVAL" | "FLAG_ONLY"; offlineDays?: number } = {}) {
  db = createFakeDb({
    tenant: [{ id: T, outsidePunchApproval: "ANY_ONE" }],
    employee: [
      {
        id: E, tenantId: T, fullName: "Arjun Deshmukh", status: "ACTIVE", attendanceSource: null, reportingManagerId: "mgr", branchId: "br",
        branch: { id: "br", name: "Pune HO", attendanceSource: "BOTH", geofenceOutside: opts.outside ?? "BLOCK", selfieRequired: false },
      },
      { id: "mgr", tenantId: T, fullName: "Deepa", status: "ACTIVE" },
    ],
    geofence: [{ id: "gf", tenantId: T, branchId: "br", name: "Pune HO", lat: 18.5204, lng: 73.8567, radiusM: 200, isActive: true }],
    employeePunchLocation: opts.assigned
      ? [{ id: "epl", tenantId: T, employeeId: E, validFrom: new Date("2026-01-01T00:00:00Z"), validTo: null, geofence: { id: "site", name: "Hinjewadi site", lat: 18.5913, lng: 73.7389, radiusM: 300 } }]
      : [],
    userRole: [{ tenantId: T, role: "HR_ADMIN", revokedAt: null, user: { employeeId: "hr" } }],
    attendanceSettings: opts.mock || opts.suspect || opts.offlineDays
      ? [{ tenantId: T, mockLocationAction: opts.mock ?? "REFUSE_AND_ALERT", regularisationWindowDays: 7, regularisationMonthlyLimit: 3, lateEveryN: 3, hoursMode: "GROSS", otEnabled: true, otRoundingMin: 15, offDayWorkEarns: "COMP_OFF", unresolvedMpAtLock: "A", suspectPunchAction: opts.suspect ?? "RECORD_FOR_APPROVAL", offlinePunchDays: opts.offlineDays ?? 7, updatedAt: new Date() }]
      : [],
  }, { approvalRequest: { status: "PENDING" } });
  holder.db = db;
}

const body = (p: Partial<MobilePunchRequest> = {}): MobilePunchRequest => ({
  clientMutationId: randomUUID(),
  ...IN,
  accuracyM: 12,
  clientAt: new Date(Date.now() - 60_000).toISOString(),
  direction: "IN",
  ...p,
});

async function refusal(p: Promise<unknown>) {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(PunchError);
  return e as InstanceType<typeof PunchError>;
}

beforeEach(() => seed());

describe("faked location", () => {
  it("is refused with 422 mock_location by default, nothing stored, and HR gets an alert", async () => {
    const e = await refusal(recordMobilePunch(ctx, body({ isMockLocation: true })));
    expect(e.status).toBe(422);
    expect(e.code).toBe("mock_location");
    expect(db.tables.rawPunch ?? []).toHaveLength(0);
    expect(db.tables.attendanceAlert).toHaveLength(1);
    expect(db.tables.attendanceAlert[0]).toMatchObject({ kind: "MOCK_LOCATION", employeeId: E, title: "Phone punch refused: faked location" });
    expect((db.tables.attendanceAlert[0].details as { refused: boolean }).refused).toBe(true);
  });

  it("each attempt is its own alert", async () => {
    await refusal(recordMobilePunch(ctx, body({ isMockLocation: true })));
    await refusal(recordMobilePunch(ctx, body({ isMockLocation: true })));
    expect(db.tables.attendanceAlert).toHaveLength(2);
  });

  it("with RECORD_FOR_APPROVAL is stored and sent to the manager and HR, even inside the location", async () => {
    seed({ mock: "RECORD_FOR_APPROVAL" });
    const r = await recordMobilePunch(ctx, body({ isMockLocation: true }));
    expect(r.status).toBe(201);
    expect(r.data.status).toBe("PENDING_APPROVAL");
    expect(r.data.insideGeofence).toBe(true);
    expect(r.data.flags).toContain("MOCK_LOCATION");
    expect(r.data.approvalRequestId).toBeTruthy();
    const appr = db.tables.approvalRequest[0];
    expect(appr).toMatchObject({ module: "attendance", requestType: "MOBILE_PUNCH_OUTSIDE", requesterEmployeeId: E });
    expect((appr.summary as { mockLocation: boolean }).mockLocation).toBe(true);
    expect(db.tables.approvalStep.map((s) => s.approverEmployeeId).sort()).toEqual(["hr", "mgr"]);
    expect(db.tables.mobilePunchDetail[0]).toMatchObject({ isMockLocation: true, approvalRequestId: r.data.approvalRequestId });
    expect(db.tables.attendanceAlert[0]).toMatchObject({ kind: "MOCK_LOCATION", title: "Phone punch with a faked location sent for approval" });
    expect(db.tables.attendanceRecomputeJob).toHaveLength(1);
  });
});

describe("locations", () => {
  it("inside the branch location: stored and approved straight away", async () => {
    const r = await recordMobilePunch(ctx, body());
    expect(r.status).toBe(201);
    expect(r.data).toMatchObject({ result: "APPLIED", status: "AUTO_APPROVED", insideGeofence: true, approvalRequestId: null, geofence: { id: "gf", name: "Pune HO" } });
    expect(db.tables.approvalRequest ?? []).toHaveLength(0);
    expect(db.tables.rawPunch[0]).toMatchObject({ source: "MOBILE", employeeId: E, direction: "IN" });
  });

  it("outside the branch location when the branch refuses: 422 outside_geofence, nothing stored", async () => {
    const e = await refusal(recordMobilePunch(ctx, body(OUT)));
    expect(e.status).toBe(422);
    expect(e.code).toBe("outside_geofence");
    expect(e.message).toMatch(/outside Pune HO/);
    expect(db.tables.rawPunch ?? []).toHaveLength(0);
  });

  it("outside the assigned locations: stored and sent to the reporting manager and HR", async () => {
    seed({ assigned: true });
    const r = await recordMobilePunch(ctx, body({ ...OUT, note: "Client meeting" }));
    expect(r.data.status).toBe("PENDING_APPROVAL");
    expect(r.data.insideGeofence).toBe(false);
    expect(r.data.flags).toContain("OUTSIDE_GEOFENCE");
    expect(r.data.message).toMatch(/manager and HR/);
    expect(db.tables.approvalStep.map((s) => s.approverEmployeeId).sort()).toEqual(["hr", "mgr"]);
    expect((db.tables.approvalRequest[0].summary as { reason: string }).reason).toBe("Client meeting");
  });

  it("a retry with the same clientMutationId returns the stored punch (200, DUPLICATE)", async () => {
    const b = body();
    const first = await recordMobilePunch(ctx, b);
    const again = await recordMobilePunch(ctx, b);
    expect(again.status).toBe(200);
    expect(again.data.result).toBe("DUPLICATE");
    expect(again.data.rawPunchId).toBe(first.data.rawPunchId);
    expect(db.tables.rawPunch).toHaveLength(1);
  });

  it("refuses a phone time more than 7 days old", async () => {
    const e = await refusal(recordMobilePunch(ctx, body({ clientAt: new Date(Date.now() - 8 * 86400_000).toISOString() })));
    expect(e.code).toBe("invalid_punch_time");
  });
});

describe("punches saved offline and checks for a faked clock or GPS", () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

  it("accepts a punch saved offline hours ago, at its own time, and marks it sent later", async () => {
    const r = await recordMobilePunch(ctx, body({ clientAt: ago(5 * 3600_000), savedOffline: true, elapsedAtTapMs: 1_000_000, elapsedAtSendMs: 1_000_000 + 5 * 3600_000 }));
    expect(r.status).toBe(201);
    expect(r.data.status).toBe("AUTO_APPROVED");
    expect(r.data.flags).toContain("LATE_SYNC");
    expect(r.data.flags).not.toContain("CLOCK_CHANGED");
  });

  it("records the real time and sends it for approval when the phone clock was moved back", async () => {
    // The tap really was 10 minutes ago, but the phone clock was set to say 3 hours ago.
    const r = await recordMobilePunch(ctx, body({ clientAt: ago(3 * 3600_000), savedOffline: true, elapsedAtTapMs: 50_000, elapsedAtSendMs: 50_000 + 10 * 60_000 }));
    expect(r.data.flags).toContain("CLOCK_CHANGED");
    expect(r.data.status).toBe("PENDING_APPROVAL");
    const raw = db.tables.rawPunch[0] as { punchUtc: Date };
    expect(Math.abs(raw.punchUtc.getTime() - (Date.now() - 10 * 60_000))).toBeLessThan(5_000);
    expect(db.tables.attendanceAlert.some((a) => (a as { kind: string }).kind === "SUSPECT_PUNCH")).toBe(true);
    expect(db.tables.approvalRequest).toHaveLength(1);
  });

  it("flags a punch too far from the person's other punch to have travelled", async () => {
    await recordMobilePunch(ctx, body({ clientAt: ago(30 * 60_000) }));
    seedFence(18.5913, 73.7389); // add a far fence so the second punch is still inside a location
    const r = await recordMobilePunch(ctx, body({ lat: 18.5913, lng: 73.7389, clientAt: ago(27 * 60_000) }));
    expect(r.data.flags).toContain("IMPOSSIBLE_TRAVEL");
    expect(r.data.status).toBe("PENDING_APPROVAL");
  });

  it("flags exactly the same coordinates as another day, and 0 m accuracy", async () => {
    await recordMobilePunch(ctx, body({ clientAt: ago(2 * 86400_000), lat: 18.520512, lng: 73.856834 }));
    const r = await recordMobilePunch(ctx, body({ lat: 18.520512, lng: 73.856834, accuracyM: 0 }));
    expect(r.data.flags).toEqual(expect.arrayContaining(["SAME_SPOT", "ZERO_ACCURACY"]));
  });

  it("with FLAG_ONLY keeps a punch that looks wrong as approved and still alerts HR", async () => {
    seed({ suspect: "FLAG_ONLY" });
    const r = await recordMobilePunch(ctx, body({ accuracyM: 0 }));
    expect(r.data.status).toBe("AUTO_APPROVED");
    expect(r.data.flags).toContain("ZERO_ACCURACY");
    expect(db.tables.approvalRequest ?? []).toHaveLength(0);
    expect(db.tables.attendanceAlert).toHaveLength(1);
  });

  it("refuses a punch saved offline longer than the company allows", async () => {
    seed({ offlineDays: 2 });
    const e = await refusal(recordMobilePunch(ctx, body({ clientAt: ago(3 * 86400_000), savedOffline: true })));
    expect(e.code).toBe("invalid_punch_time");
    expect(e.message).toContain("2 days");
  });

  it("returns the same answer for a retry of a punch sent for checking", async () => {
    const b = body({ accuracyM: 0 });
    await recordMobilePunch(ctx, b);
    const again = await recordMobilePunch(ctx, b);
    expect(again.data.result).toBe("DUPLICATE");
    expect(again.data.status).toBe("PENDING_APPROVAL");
  });
});

function seedFence(lat: number, lng: number) {
  (db.tables.geofence as unknown[]).push({ id: "gf2", tenantId: T, branchId: "br", name: "Hinjewadi site", lat, lng, radiusM: 300, isActive: true });
}
