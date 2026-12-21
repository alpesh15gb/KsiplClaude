// Phone punch checks: the pure clock and travel checks, the HR list on the demo company, and the
// settings for punches that look wrong and how long offline punches may wait.
import { execSync } from "node:child_process";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { assertTestDatabaseUrl } from "../helpers/env";
import { contextForUser } from "@/lib/services/payroll/context-for";
import { clockCheck, realTapTime, travelCheck } from "@/lib/attendance/punch-checks";
import { listPunchChecks } from "@/lib/services/attendance/punch-checks-view";
import { getAttendanceSettings, updateAttendanceSettings } from "@/lib/services/attendance/settings";
import type { AppContext } from "@/lib/auth/session";

const root = path.resolve(__dirname, "../..");
const as: Record<string, AppContext> = {};
async function login(email: string) {
  const u = await prisma.user.findFirst({ where: { email } });
  if (!u) throw new Error(`No demo user ${email}`);
  return contextForUser(u.id);
}

describe("clock and travel checks", () => {
  const now = new Date("2026-12-21T10:00:00Z");
  it("works out the real tap time from the phone's time since boot", () => {
    expect(realTapTime(now, { elapsedAtTapMs: 1000, elapsedAtSendMs: 61_000 }).at?.toISOString()).toBe("2026-12-21T09:59:00.000Z");
    expect(realTapTime(now, {}).at).toBeNull();
    expect(realTapTime(now, { elapsedAtTapMs: 9000, elapsedAtSendMs: 1000 }).bad).toBe(true);
  });
  it("flags a phone clock more than 5 minutes off, and not one a minute off", () => {
    const proof = { elapsedAtTapMs: 0, elapsedAtSendMs: 3600_000 };
    expect(clockCheck(new Date("2026-12-21T09:01:00Z"), now, proof).flag).toBe(false);
    const c = clockCheck(new Date("2026-12-21T06:00:00Z"), now, proof);
    expect(c.flag).toBe(true);
    expect(c.realAt?.toISOString()).toBe("2026-12-21T09:00:00.000Z");
    expect(clockCheck(new Date("2026-12-21T06:00:00Z"), now, {}).flag).toBe(false);
  });
  it("flags travel faster than 120 km/h over more than 5 km only", () => {
    const at = new Date("2026-12-21T09:10:00Z");
    // Pune HO to Hinjewadi, about 15 km.
    expect(travelCheck(at, 18.5913, 73.7389, { at: new Date("2026-12-21T09:00:00Z"), lat: 18.5204, lng: 73.8567 }).flag).toBe(false);
    expect(travelCheck(at, 18.5913, 73.7389, { at: new Date("2026-12-21T09:05:00Z"), lat: 18.5204, lng: 73.8567 }).flag).toBe(true);
    expect(travelCheck(at, 18.5205, 73.8568, { at: new Date("2026-12-21T09:09:30Z"), lat: 18.5204, lng: 73.8567 }).flag).toBe(false);
  });
});

describe("on the demo company", () => {
  beforeAll(async () => {
    const url = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
    if (process.env.DATABASE_URL !== url) throw new Error("Tests must run on the test database.");
    execSync("npx tsx prisma/seed.ts", { cwd: root, stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
    as.priya = await login("priya.nair@shreeinfra.in");
    as.arjun = await login("arjun.deshmukh@shreeinfra.in");
    const T = as.priya.tenant.id;
    const emp = as.arjun.actor.employeeId!;
    const at = new Date(Date.now() - 3600_000);
    for (const [i, flags] of [["LATE_SYNC"], ["CLOCK_CHANGED", "LATE_SYNC"], []].entries()) {
      const raw = await prisma.rawPunch.create({
        data: { tenantId: T, dedupeKey: `test-check-${i}`, source: "MOBILE", employeeId: emp, punchLocal: at, punchUtc: at, direction: "IN", gpsLat: 18.52, gpsLng: 73.85, flags, payload: { checks: flags.includes("CLOCK_CHANGED") ? ["The phone clock was 40 minutes behind."] : [] } },
      });
      await prisma.mobilePunchDetail.create({ data: { tenantId: T, rawPunchId: raw.id, lat: 18.52, lng: 73.85, accuracyM: 10, insideGeofence: true, clientAt: new Date(at.getTime() - 40 * 60_000) } });
    }
  }, 180_000);

  it("lists punches that look wrong, and the ones sent later, for HR", async () => {
    const wrong = await listPunchChecks(as.priya, {});
    expect(wrong.ok).toBe(true);
    if (!wrong.ok) return;
    expect(wrong.data.rows.filter((r) => r.flags.includes("CLOCK_CHANGED"))).toHaveLength(1);
    const row = wrong.data.rows.find((r) => r.flags.includes("CLOCK_CHANGED"))!;
    expect(row.reasons[0]).toContain("40 minutes");
    expect(row.phoneTime).not.toBeNull();
    expect(row.status).toBe("COUNTED");
    const late = await listPunchChecks(as.priya, { filter: "offline" });
    expect(late.ok && late.data.rows.length).toBeGreaterThanOrEqual(2);
  });
  it("hides the list from employees", async () => {
    const r = await listPunchChecks(as.arjun, {});
    expect(r.ok).toBe(false);
  });
  it("saves the settings for punches that look wrong and the offline limit", async () => {
    const before = await getAttendanceSettings(as.priya.tenant.id);
    expect(before.offlinePunchDays).toBe(7);
    const { updatedAt: _u, ...rest } = before;
    void _u;
    expect((await updateAttendanceSettings(as.priya, { ...rest, offlinePunchDays: 9 })).ok).toBe(false);
    const r = await updateAttendanceSettings(as.priya, { ...rest, suspectPunchAction: "FLAG_ONLY", offlinePunchDays: 3 });
    expect(r.ok).toBe(true);
    const after = await getAttendanceSettings(as.priya.tenant.id);
    expect(after.suspectPunchAction).toBe("FLAG_ONLY");
    expect(after.offlinePunchDays).toBe(3);
  });
});
