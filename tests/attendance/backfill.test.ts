// Back-fill of older punches from eBioServer's GetDeviceLogs (src/lib/services/attendance/backfill.ts and the
// route handler in src/lib/attendance/engine.ts). Parser tests need no database; the import tests use the test DB.
import { beforeEach, describe, expect, it } from "vitest";
import { createEbioWebhookHandler, dedupeKey } from "@/lib/attendance/engine-pkg/index.js";
import { importEbioDay, parseBackfillResult, readDateTime, resultError } from "@/lib/services/attendance/backfill";
import { createIntakeStore, toIntegrationRow } from "@/lib/services/attendance/intake-store";
import { handleEbioBackfill } from "@/lib/attendance/engine";
import { encryptField } from "@/lib/crypto";
import { createEmployee, createTenant, prisma, resetDb, type TestTenant } from "../helpers/db";

describe("readDateTime", () => {
  it("reads the documented and common server formats", () => {
    expect(readDateTime("2026-11-01 09:05:12", "2026-11-01")).toBe("2026-11-01 09:05:12");
    expect(readDateTime("01-11-2026 09:05:12", "2026-11-01")).toBe("2026-11-01 09:05:12");
    expect(readDateTime("01/11/2026 9:05:12 PM", "2026-11-01")).toBe("2026-11-01 21:05:12");
    expect(readDateTime("01.11.2026 09:05", "2026-11-01")).toBe("2026-11-01 09:05:00");
    expect(readDateTime("2026-11-01T12:30:00", "2026-11-01")).toBe("2026-11-01 12:30:00");
    expect(readDateTime("12:05:00 AM", "2026-11-01")).toBeNull();
  });
  it("reads a US-format server's month-first date when only that matches the asked day", () => {
    expect(readDateTime("11/1/2026 7:45:03 AM", "2026-11-01")).toBe("2026-11-01 07:45:03");
    expect(readDateTime("11/02/2026 12:10:00 PM", "2026-11-02")).toBe("2026-11-02 12:10:00");
    // Day-first stays day-first when it is the asked day.
    expect(readDateTime("02/11/2026 18:00:00", "2026-11-02")).toBe("2026-11-02 18:00:00");
  });
});

describe("parseBackfillResult", () => {
  it("reads the documented layout: LogDate, code, device, location, direction", () => {
    const p = parseBackfillResult("2026-11-03 09:01:44,101,Main Gate,Head Office,IN;2026-11-03 18:32:10,0102,Main Gate, Silk,Head Office,OUT;", "2026-11-03");
    expect(p.bad).toEqual([]);
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]).toMatchObject({ employeeCode: "101", logDate: "2026-11-03 09:01:44", deviceName: "Main Gate", locationName: "Head Office", direction: "IN" });
    // Leading zeros kept, comma inside the device name kept.
    expect(p.rows[1]).toMatchObject({ employeeCode: "0102", deviceName: "Main Gate, Silk", direction: "OUT" });
    expect(p.minuteOnly).toBe(0);
  });
  it("tolerates line breaks, double separators, separate date and time fields and a short record", () => {
    const p = parseBackfillResult("\r\n03-11-2026,09:01:44,S1123,SilkBio;;\n03-11-2026 10:00:00,S9;", "2026-11-03");
    expect(p.bad).toEqual([]);
    expect(p.rows[0]).toMatchObject({ employeeCode: "S1123", logDate: "2026-11-03 09:01:44", deviceName: "SilkBio" });
    expect(p.rows[1]).toMatchObject({ employeeCode: "S9", logDate: "2026-11-03 10:00:00" });
  });
  it("takes the code first when the date-time is the second field", () => {
    const p = parseBackfillResult("S1123,2026-11-03 09:01:44,SilkBio,Office,IN", "2026-11-03");
    expect(p.rows[0]).toMatchObject({ employeeCode: "S1123", deviceName: "SilkBio", direction: "IN" });
  });
  it("keeps unreadable records apart and counts minute-only times", () => {
    const p = parseBackfillResult("garbage here;2026-11-03 09:01,77,Gate,Office,IN", "2026-11-03");
    expect(p.bad).toHaveLength(1);
    expect(p.rows).toHaveLength(1);
    expect(p.minuteOnly).toBe(1);
    expect(parseBackfillResult("", "2026-11-03").rows).toEqual([]);
  });
  it("spots eBioServer error answers", () => {
    expect(resultError("Invalid UserName or Password")).toBeTruthy();
    expect(resultError("")).toBeNull();
    expect(resultError("2026-11-03 09:01:44,101,Gate,Office,IN")).toBeNull();
  });
});

describe("importEbioDay (test DB)", () => {
  let t: TestTenant;
  let empId: string;
  let token: string;

  async function integ() {
    const i = await prisma.biometricIntegration.findFirstOrThrow({ where: { tenantId: t.tenant.id } });
    return toIntegrationRow(i);
  }

  beforeEach(async () => {
    await resetDb();
    t = await createTenant();
    const e = await createEmployee(t, { fullName: "Ravi Kumar" });
    empId = e.id;
    await prisma.employee.update({ where: { id: e.id }, data: { status: "ACTIVE", dateOfJoining: new Date("2026-01-01T00:00:00Z") } });
    await createEmployee(t, { fullName: "Asha Rao" }).then((x) => prisma.employee.update({ where: { id: x.id }, data: { status: "ACTIVE" } }));
    await prisma.employeeBiometricIdentity.create({ data: { tenantId: t.tenant.id, employeeId: e.id, ebioCode: "101", validFrom: new Date("2026-01-01T00:00:00Z") } });
    token = "tok_backfill_0123456789abcdef";
    await prisma.biometricIntegration.create({
      data: { tenantId: t.tenant.id, baseUrl: "http://192.168.1.10/eBioserverNew", apiUsername: "api", apiPasswordEnc: encryptField("x"), webhookPathToken: token, connectionMode: "DIRECT" },
    });
  });

  const DAY = "2026-11-03";
  const RESULT = "2026-11-03 09:01:44,101,Main Gate,Head Office,IN;2026-11-03 18:32:10,101,Main Gate,Head Office,OUT;2026-11-03 09:10:00,999,Main Gate,Head Office,IN";

  it("dry run counts and shows samples without writing", async () => {
    const r = await importEbioDay(await integ(), { date: DAY, result: RESULT, dryRun: true }, { remoteIp: null });
    expect(r).toMatchObject({ records: 3, readable: 3, added: 3, alreadyThere: 0, unmapped: 1, unmappedCodes: ["999"], unreadable: 0 });
    expect(r.samples[0]).toMatchObject({ machineCode: "101", time: "2026-11-03 09:01:44", employee: "Ravi Kumar" });
    expect(await prisma.rawPunch.count()).toBe(0);
    expect(await prisma.syncRunLog.count()).toBe(0);
  });

  it("stores punches once, queues the whole day for everyone, and a second run adds nothing", async () => {
    const r = await importEbioDay(await integ(), { date: DAY, result: RESULT, dryRun: false }, { remoteIp: "183.0.0.1" });
    expect(r).toMatchObject({ added: 3, alreadyThere: 0, unmapped: 1, lockedMonth: 0, daysQueued: 2 });
    const punches = await prisma.rawPunch.findMany({ orderBy: { punchLocal: "asc" } });
    expect(punches.map((p) => [p.ebioCode, p.source, p.employeeId])).toEqual([["101", "API_DAILY", empId], ["999", "API_DAILY", null], ["101", "API_DAILY", empId]]);
    const jobs = await prisma.attendanceRecomputeJob.findMany();
    expect(jobs.filter((j) => j.attendanceDate.toISOString().startsWith(DAY))).toHaveLength(2);
    expect(jobs.some((j) => j.attendanceDate.toISOString().startsWith("2026-11-02"))).toBe(true);
    const log = await prisma.syncRunLog.findFirstOrThrow();
    expect(log).toMatchObject({ kind: "BACKFILL", outcome: "OK" });

    const again = await importEbioDay(await integ(), { date: DAY, result: RESULT, dryRun: false }, { remoteIp: null });
    expect(again).toMatchObject({ added: 0, alreadyThere: 3 });
    expect(await prisma.rawPunch.count()).toBe(3);
  });

  it("treats a punch that already came live through the webhook as a duplicate", async () => {
    const live = createEbioWebhookHandler({ store: createIntakeStore(), decryptSecret: async () => "", requireHttps: false });
    const body = JSON.stringify({ EmployeeCode: "101", LogDate: "2026-11-03 09:01:44", DownloadDate: "2026-11-03 09:02:00", DeviceName: "Main Gate", SerialNumber: "AEXY1", Direction: "IN" });
    const res = await live(new Request(`http://x/api/integrations/ebioserver/webhook/${token}`, { method: "POST", body, headers: { "content-type": "application/json" } }), token);
    expect(res.status).toBe(200);
    const r = await importEbioDay(await integ(), { date: DAY, result: RESULT, dryRun: false }, { remoteIp: null });
    expect(r).toMatchObject({ added: 2, alreadyThere: 1 });
    const k = dedupeKey(t.tenant.id, "101", "2026-11-03 09:01:44");
    expect(await prisma.rawPunch.count({ where: { dedupeKey: k } })).toBe(1);
  });

  it("drops a minute-only punch when that minute already has the punch with seconds", async () => {
    await importEbioDay(await integ(), { date: DAY, result: "2026-11-03 09:01:44,101,Gate,Office,IN", dryRun: false }, { remoteIp: null });
    const r = await importEbioDay(await integ(), { date: DAY, result: "2026-11-03 09:01,101,Gate,Office,IN;2026-11-03 13:00,101,Gate,Office,OUT", dryRun: false }, { remoteIp: null });
    expect(r).toMatchObject({ added: 1, alreadyThere: 1 });
  });

  it("stores punches for a locked month but flags them and leaves the day alone", async () => {
    await prisma.attendancePeriodLock.create({ data: { tenantId: t.tenant.id, periodStart: new Date("2026-11-01T00:00:00Z"), periodEnd: new Date("2026-11-30T00:00:00Z") } });
    const r = await importEbioDay(await integ(), { date: DAY, result: RESULT, dryRun: false }, { remoteIp: null });
    expect(r.lockedMonth).toBe(2);
    const p = await prisma.rawPunch.findFirstOrThrow({ where: { ebioCode: "101" } });
    expect(p.flags).toContain("LOCKED_PERIOD");
  });
});

describe("backfill route handler (test DB)", () => {
  let token: string;
  beforeEach(async () => {
    await resetDb();
    const t = await createTenant();
    token = "tok_route_0123456789abcdef";
    await prisma.biometricIntegration.create({
      data: { tenantId: t.tenant.id, baseUrl: "http://x", apiUsername: "api", apiPasswordEnc: encryptField("x"), webhookPathToken: token, allowedSourceIps: ["183.82.103.125"] },
    });
  });
  const post = (tok: string, body: unknown, ip = "183.82.103.125") =>
    handleEbioBackfill(new Request(`http://x/api/integrations/ebioserver/backfill/${tok}`, { method: "POST", body: JSON.stringify(body), headers: { "x-forwarded-for": ip } }), tok);

  it("refuses unknown links, other addresses, bad dates and eBioServer errors", async () => {
    expect((await post("tok_wrong_0123456789abcdef", { date: "2026-11-03", result: "" })).status).toBe(404);
    expect((await post(token, { date: "2026-11-03", result: "" }, "8.8.8.8")).status).toBe(403);
    expect((await post(token, { date: "2099-01-01", result: "" })).status).toBe(400);
    expect((await post(token, { date: "2026-11-03" })).status).toBe(400);
    const e = await post(token, { date: "2026-11-03", result: "Invalid UserName or Password" });
    expect(e.status).toBe(422);
  });

  it("imports a day and answers with the counts", async () => {
    const res = await post(token, { date: "2026-11-03", result: "2026-11-03 09:01:44,101,Gate,Office,IN" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ date: "2026-11-03", dryRun: false, added: 1, unmapped: 1 });
  });
});

describe("empty-day answers", () => {
  it("treats 'No records found' as a day without punches", () => {
    expect(resultError("No Records Found")).toBeNull();
    expect(resultError("No data available.")).toBeNull();
    expect(resultError("Error: something broke")).toBeTruthy();
  });
});
