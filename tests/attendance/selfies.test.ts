// Phone punch selfies (src/lib/services/attendance/selfies.ts) with the in-memory database: what counts as a photo,
// one selfie per punch, only your own and only fresh, and who may see it afterwards.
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

const S = await import("@/lib/services/attendance/selfies");
const { PunchError, recordMobilePunch } = await import("@/lib/attendance/mobile-punch");

const T = "tenant_1";
const E = "emp_1";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(120).fill(7)]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(200).fill(1)]);
const WEBP = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP"), ...new Array(100).fill(2)]);

type Who = { employeeId: string | null; roles?: string[]; team?: string[] };
const ctxOf = (w: Who) =>
  ({
    tenant: { id: T, outsidePunchApproval: "ANY_ONE" },
    user: { id: `user_${w.employeeId ?? "x"}`, employeeId: w.employeeId },
    roles: w.roles ?? ["EMPLOYEE"],
    actor: { employeeId: w.employeeId, teamIds: new Set(w.team ?? []) },
  }) as unknown as AppContext;

const me = ctxOf({ employeeId: E });
let db: FakeDb;

function seed(selfieRequired = true) {
  db = createFakeDb(
    {
      tenant: [{ id: T, outsidePunchApproval: "ANY_ONE" }],
      employee: [
        {
          id: E, tenantId: T, fullName: "Santosh Shinde", status: "ACTIVE", attendanceSource: null, reportingManagerId: "mgr", branchId: "br",
          branch: { id: "br", name: "Pune HO", attendanceSource: "BOTH", geofenceOutside: "FLAG", selfieRequired },
        },
        { id: "mgr", tenantId: T, fullName: "Mahesh Jadhav", status: "ACTIVE" },
      ],
      geofence: [{ id: "gf", tenantId: T, branchId: "br", name: "Pune HO", lat: 18.5204, lng: 73.8567, radiusM: 200, isActive: true }],
      employeePunchLocation: [],
      userRole: [{ tenantId: T, role: "HR_ADMIN", revokedAt: null, user: { employeeId: "hr" } }],
    },
    { approvalRequest: { status: "PENDING" } },
  );
  holder.db = db;
}

const punch = (p: Partial<MobilePunchRequest> = {}): MobilePunchRequest => ({
  clientMutationId: randomUUID(),
  lat: 18.5205,
  lng: 73.8568,
  accuracyM: 12,
  clientAt: new Date(Date.now() - 30_000).toISOString(),
  direction: "IN",
  ...p,
});

async function caught<E>(p: Promise<unknown>): Promise<E> {
  return (await p.then(() => null, (x: unknown) => x)) as E;
}

beforeEach(() => seed());

describe("what counts as a selfie", () => {
  it("knows JPEG, PNG and WebP from their first bytes, whatever the declared type", () => {
    expect(S.sniffImage(JPEG)).toBe("image/jpeg");
    expect(S.sniffImage(PNG)).toBe("image/png");
    expect(S.sniffImage(WEBP)).toBe("image/webp");
    expect(S.sniffImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(S.sniffImage(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeNull(); // PDF
  });

  it("stores a photo for the signed-in person and says when it expires", async () => {
    const s = await S.saveSelfie(me, { bytes: JPEG, capturedAt: new Date().toISOString() });
    expect(s.mimeType).toBe("image/jpeg");
    expect(new Date(s.expiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(db.tables.attendancePunchSelfie).toHaveLength(1);
    expect(db.tables.attendancePunchSelfie[0]).toMatchObject({ tenantId: T, employeeId: E, sizeBytes: JPEG.byteLength });
  });

  it("refuses text, tiny files and files over 1.5 MB", async () => {
    const notPhoto = await caught<InstanceType<typeof S.SelfieError>>(S.saveSelfie(me, { bytes: new TextEncoder().encode("x".repeat(500)) }));
    expect(notPhoto).toMatchObject({ status: 422, code: "validation_failed" });
    const tiny = await caught<InstanceType<typeof S.SelfieError>>(S.saveSelfie(me, { bytes: JPEG.slice(0, 10) }));
    expect(tiny.status).toBe(422);
    const big = new Uint8Array(S.SELFIE_MAX_BYTES + 1);
    big.set([0xff, 0xd8, 0xff]);
    const huge = await caught<InstanceType<typeof S.SelfieError>>(S.saveSelfie(me, { bytes: big }));
    expect(huge.status).toBe(413);
    expect(db.tables.attendancePunchSelfie ?? []).toHaveLength(0);
  });

  it("needs an employee record", async () => {
    const e = await caught<InstanceType<typeof S.SelfieError>>(S.saveSelfie(ctxOf({ employeeId: null }), { bytes: JPEG }));
    expect(e).toMatchObject({ status: 403, code: "no_employee" });
  });

  it("stops a flood of selfies that never become punches", async () => {
    for (let i = 0; i < S.SELFIE_UNUSED_LIMIT; i++) await S.saveSelfie(me, { bytes: JPEG });
    const e = await caught<InstanceType<typeof S.SelfieError>>(S.saveSelfie(me, { bytes: JPEG }));
    expect(e).toMatchObject({ status: 429, code: "rate_limited" });
  });
});

describe("a selfie goes with one punch", () => {
  it("links the selfie to the punch and keeps its id on the punch detail", async () => {
    const { selfieId } = await S.saveSelfie(me, { bytes: JPEG });
    const r = await recordMobilePunch(me, punch({ selfieDocumentId: selfieId }));
    expect(r.status).toBe(201);
    const raw = db.tables.rawPunch[0];
    expect(db.tables.attendancePunchSelfie[0].rawPunchId).toBe(raw.id);
    expect(db.tables.mobilePunchDetail[0].selfieDocumentId).toBe(selfieId);
  });

  it("can't be used twice", async () => {
    const { selfieId } = await S.saveSelfie(me, { bytes: JPEG });
    await recordMobilePunch(me, punch({ selfieDocumentId: selfieId }));
    const e = await caught<InstanceType<typeof PunchError>>(recordMobilePunch(me, punch({ selfieDocumentId: selfieId, direction: "OUT" })));
    expect(e).toBeInstanceOf(PunchError);
    expect(e).toMatchObject({ status: 422, code: "selfie_required" });
    expect(e.message).toMatch(/already used/);
    expect(db.tables.rawPunch).toHaveLength(1);
  });

  it("a retry of the same punch answers the stored punch, not a selfie error", async () => {
    const { selfieId } = await S.saveSelfie(me, { bytes: JPEG });
    const b = punch({ selfieDocumentId: selfieId });
    await recordMobilePunch(me, b);
    const again = await recordMobilePunch(me, b);
    expect(again.status).toBe(200);
    expect(db.tables.rawPunch).toHaveLength(1);
  });

  it("must be your own", async () => {
    db.tables.attendancePunchSelfie = [{ id: "sf_other", tenantId: T, employeeId: "mgr", rawPunchId: null, createdAt: new Date() }];
    const e = await caught<InstanceType<typeof PunchError>>(recordMobilePunch(me, punch({ selfieDocumentId: "sf_other" })));
    expect(e).toMatchObject({ status: 422, code: "selfie_required" });
    expect(db.tables.rawPunch ?? []).toHaveLength(0);
  });

  it("must be taken in the last 15 minutes", async () => {
    db.tables.attendancePunchSelfie = [{ id: "sf_old", tenantId: T, employeeId: E, rawPunchId: null, createdAt: new Date(Date.now() - 16 * 60_000) }];
    const e = await caught<InstanceType<typeof PunchError>>(recordMobilePunch(me, punch({ selfieDocumentId: "sf_old" })));
    expect(e.message).toMatch(/15 minutes/);
  });

  it("is required when the branch asks for one", async () => {
    const e = await caught<InstanceType<typeof PunchError>>(recordMobilePunch(me, punch()));
    expect(e).toMatchObject({ status: 422, code: "selfie_required" });
  });

  it("is optional when the branch doesn't ask, and still linked when sent", async () => {
    seed(false);
    expect((await recordMobilePunch(me, punch())).status).toBe(201);
    const { selfieId } = await S.saveSelfie(me, { bytes: PNG });
    expect((await recordMobilePunch(me, punch({ selfieDocumentId: selfieId, direction: "OUT" }))).status).toBe(201);
    expect(db.tables.attendancePunchSelfie[0].rawPunchId).toBe(db.tables.rawPunch[1].id);
  });
});

describe("who may see a selfie", () => {
  async function outsidePunchWithSelfie() {
    const { selfieId } = await S.saveSelfie(me, { bytes: JPEG });
    await recordMobilePunch(me, punch({ selfieDocumentId: selfieId, lat: 18.5304, note: "Client site" }));
    return selfieId;
  }

  it("the employee, their manager, HR and the punch's approvers; nobody else", async () => {
    const id = await outsidePunchWithSelfie();
    // The outside punch went to the manager and HR (approval steps).
    expect((db.tables.approvalStep ?? []).map((s) => s.approverEmployeeId).sort()).toEqual(["hr", "mgr"]);
    const ok = async (c: AppContext) => (await S.readSelfie(c, id)).mimeType;
    expect(await ok(me)).toBe("image/jpeg");
    expect(await ok(ctxOf({ employeeId: "mgr", roles: ["MANAGER"], team: [E] }))).toBe("image/jpeg");
    expect(await ok(ctxOf({ employeeId: "payroll", roles: ["HR_ADMIN"] }))).toBe("image/jpeg");
    // An approver who isn't their manager and has no HR access (for example an HR admin seen only through the step).
    expect(await ok(ctxOf({ employeeId: "hr", roles: ["EMPLOYEE"] }))).toBe("image/jpeg");
    const nope = await caught<InstanceType<typeof S.SelfieError>>(S.readSelfie(ctxOf({ employeeId: "colleague", roles: ["EMPLOYEE"] }), id));
    expect(nope).toMatchObject({ status: 404, code: "not_found" });
    const otherTeam = await caught<InstanceType<typeof S.SelfieError>>(S.readSelfie(ctxOf({ employeeId: "mgr2", roles: ["MANAGER"], team: ["someone"] }), id));
    expect(otherTeam.status).toBe(404);
  });

  it("a made-up id and an id from another company look the same as not allowed", async () => {
    const id = await outsidePunchWithSelfie();
    db.tables.attendancePunchSelfie[0].tenantId = "tenant_2";
    expect((await caught<InstanceType<typeof S.SelfieError>>(S.readSelfie(me, id))).status).toBe(404);
    expect((await caught<InstanceType<typeof S.SelfieError>>(S.readSelfie(me, "../../etc/passwd"))).status).toBe(404);
  });

  it("selfiesForPunches maps punches to their selfie", async () => {
    const id = await outsidePunchWithSelfie();
    const m = await S.selfiesForPunches(T, [db.tables.rawPunch[0].id as string, "nope"]);
    expect([...m.values()]).toEqual([id]);
    expect(S.selfieUrl(id)).toBe(`/attendance/selfies/${id}`);
  });
});

describe("clean-up", () => {
  it("deletes only selfies never linked to a punch and older than a day", async () => {
    const old = new Date(Date.now() - 25 * 60 * 60_000);
    db.tables.attendancePunchSelfie = [
      { id: "a", tenantId: T, employeeId: E, rawPunchId: null, createdAt: old },
      { id: "b", tenantId: T, employeeId: E, rawPunchId: "raw_1", createdAt: old },
      { id: "c", tenantId: T, employeeId: E, rawPunchId: null, createdAt: new Date() },
    ];
    expect(await S.deleteUnusedSelfies(T)).toBe(1);
    expect(db.tables.attendancePunchSelfie.map((s) => s.id)).toEqual(["b", "c"]);
  });
});
