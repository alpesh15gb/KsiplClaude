// The check for missed punches (src/lib/services/attendance/missed-punches.ts) against a fake eBioServer.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { alertTitle, checkMissedPunches, serviceUrl } from "@/lib/services/attendance/missed-punches";
import { dedupeKey } from "@/lib/attendance/engine-pkg/index.js";
import { encryptField } from "@/lib/crypto";
import { createEmployee, createTenant, prisma, resetDb, type TestTenant } from "../helpers/db";

const at = (ist: string) => new Date(`${ist.replace(" ", "T")}+05:30`);
const NOW = at("2026-12-10 12:00:00");

/** Answers GetDeviceLogs from a map of day -> result string and remembers what was asked. */
function server(days: Record<string, string>, reply?: () => Response | Promise<Response>) {
  const asked: string[] = [];
  const urls: string[] = [];
  const fetch = (async (url: unknown, init?: { body?: unknown }) => {
    const day = /<LogDate>([^<]*)</.exec(String(init?.body))?.[1] ?? "";
    asked.push(day);
    urls.push(String(url));
    if (reply) return reply();
    return new Response(`<soap:Envelope><soap:Body><GetDeviceLogsResponse><GetDeviceLogsResult>${days[day] ?? ""}</GetDeviceLogsResult></GetDeviceLogsResponse></soap:Body></soap:Envelope>`, { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, asked, urls };
}

describe("serviceUrl", () => {
  it("adds the web API file to eBioServer's folder and keeps a full address", () => {
    expect(serviceUrl("https://bio.test:8080/ICLOCK")).toBe("https://bio.test:8080/ICLOCK/Webservice.asmx");
    expect(serviceUrl("https://bio.test/ICLOCK/")).toBe("https://bio.test/ICLOCK/Webservice.asmx");
    expect(serviceUrl("https://bio.test/iclock/webservice.asmx?WSDL")).toBe("https://bio.test/iclock/webservice.asmx");
  });
});

describe("checkMissedPunches (test DB)", () => {
  let t: TestTenant;
  let empId: string;
  let integId: string;

  beforeEach(async () => {
    await resetDb();
    t = await createTenant();
    empId = (await createEmployee(t, { fullName: "Ravi Kumar" })).id;
    await prisma.employeeBiometricIdentity.create({ data: { tenantId: t.tenant.id, employeeId: empId, ebioCode: "HO101", validFrom: new Date("2026-01-01T00:00:00Z") } });
    integId = (await prisma.biometricIntegration.create({
      data: {
        tenantId: t.tenant.id, name: "Main", baseUrl: "https://bio.test/ICLOCK", apiUsername: "api", apiPasswordEnc: encryptField("pw")!,
        webhookPathToken: "tok_missed_0123456789abcdef", connectionMode: "DIRECT", pollEnabled: true, pollIntervalMin: 5,
      },
    })).id;
    await prisma.biometricDevice.create({ data: { tenantId: t.tenant.id, integrationId: integId, serialNumber: "SN1", name: "HO" } });
    // Tonight's 7-day catch-up is done, so checks look at today and yesterday (one test below removes this).
    await prisma.syncRunLog.create({ data: { tenantId: t.tenant.id, integrationId: integId, kind: "RECONCILE", params: {}, startedAt: at("2026-12-10 02:05:00"), outcome: "OK" } });
  });
  afterEach(() => { delete process.env.ATTENDANCE_EBIO_ALLOW_HTTP; });

  it("stores only the punches the live push didn't deliver, matched to the person and machine", async () => {
    await prisma.rawPunch.create({
      data: {
        tenantId: t.tenant.id, dedupeKey: dedupeKey(t.tenant.id, "HO101", "2026-12-10 09:01:44"), source: "WEBHOOK", ebioCode: "HO101", employeeId: empId,
        punchLocal: new Date("2026-12-10T09:01:44Z"), punchUtc: at("2026-12-10 09:01:44"), payload: {}, flags: [],
      },
    });
    const s = server({
      "2026-12-10": "2026-12-10 09:01:44,HO101,HO,HO,INOUT;\n2026-12-10 11:30:00,HO101,HO,HO,INOUT;\n",
      "2026-12-09": "2026-12-09 18:31:05,HO101,HO,HO,INOUT;\n",
    });
    const [r] = await checkMissedPunches({ now: NOW, fetch: s.fetch });
    expect(r).toMatchObject({ outcome: "OK", seen: 3, added: 2, unreadable: 0 });
    expect(s.asked).toEqual(["2026-12-10", "2026-12-09"]);
    expect(s.urls[0]).toBe("https://bio.test/ICLOCK/Webservice.asmx");
    const rows = await prisma.rawPunch.findMany({ orderBy: { punchLocal: "asc" } });
    expect(rows.map((x) => x.source)).toEqual(["API_DAILY", "WEBHOOK", "API_DAILY"]);
    expect(rows[0]).toMatchObject({ employeeId: empId, deviceSerial: "SN1" });
    // The days those punches belong to are worked out again.
    expect(await prisma.attendanceRecomputeJob.count({ where: { employeeId: empId } })).toBeGreaterThanOrEqual(2);
    expect(await prisma.syncRunLog.findFirst({ where: { kind: "CURSOR" } })).toMatchObject({ outcome: "OK", stats: { seen: 3, added: 2, unreadable: 0 } });

    // Running it again adds nothing and writes no log row.
    const [again] = await checkMissedPunches({ now: at("2026-12-10 12:06:00"), fetch: s.fetch });
    expect(again).toMatchObject({ outcome: "OK", added: 0 });
    expect(await prisma.rawPunch.count()).toBe(3);
    expect(await prisma.syncRunLog.count({ where: { kind: "CURSOR" } })).toBe(1);
  });

  it("leaves very recent punches to the live push and skips machine menu operations", async () => {
    const s = server({ "2026-12-10": "2026-12-10 11:55:00,HO101,HO,HO,INOUT;2026-12-10 08:00:00,OPLOG 4,HO,HO,INOUT;" });
    const [r] = await checkMissedPunches({ now: NOW, fetch: s.fetch });
    expect(r).toMatchObject({ outcome: "OK", seen: 0, added: 0 });
    const [later] = await checkMissedPunches({ now: at("2026-12-10 12:06:00"), fetch: s.fetch });
    expect(later).toMatchObject({ added: 1 });
  });

  it("waits for the connection's interval, and skips switched-off and relay connections", async () => {
    const s = server({});
    await checkMissedPunches({ now: NOW, fetch: s.fetch });
    expect(await checkMissedPunches({ now: at("2026-12-10 12:02:00"), fetch: s.fetch })).toEqual([]);
    expect(await checkMissedPunches({ now: at("2026-12-10 12:02:00"), fetch: s.fetch, force: true })).toHaveLength(1);
    for (const data of [{ pollEnabled: false }, { pollEnabled: true, connectionMode: "RELAY" as const }, { connectionMode: "DIRECT" as const, isActive: false }]) {
      await prisma.biometricIntegration.update({ where: { id: integId }, data });
      expect(await checkMissedPunches({ now: at("2026-12-10 13:00:00"), fetch: s.fetch })).toEqual([]);
    }
  });

  it("looks back 7 days once a night, never before the connection's start date", async () => {
    await prisma.syncRunLog.deleteMany();
    await prisma.biometricIntegration.update({ where: { id: integId }, data: { backfillFrom: new Date("2026-12-06T00:00:00Z") } });
    const s = server({ "2026-12-07": "2026-12-07 09:00:00,HO101,HO,HO,INOUT;" });
    await checkMissedPunches({ now: at("2026-12-10 01:30:00"), fetch: s.fetch });
    expect(s.asked).toEqual(["2026-12-10", "2026-12-09"]);
    const [r] = await checkMissedPunches({ now: at("2026-12-10 02:10:00"), fetch: s.fetch });
    expect(r.days).toEqual(["2026-12-10", "2026-12-09", "2026-12-08", "2026-12-07", "2026-12-06"]);
    expect(r.added).toBe(1);
    const [next] = await checkMissedPunches({ now: at("2026-12-10 02:20:00"), fetch: s.fetch });
    expect(next.days).toHaveLength(2);
    expect(await prisma.syncRunLog.count({ where: { kind: "RECONCILE" } })).toBe(1);
  });

  it("tells HR after three failed checks, and clears the alert when it works again", async () => {
    const down = server({}, () => new Response("busy", { status: 404 }));
    for (const m of ["12:00", "12:30", "13:30"]) await checkMissedPunches({ now: at(`2026-12-10 ${m}:00`), fetch: down.fetch });
    expect(await prisma.syncCursor.findFirst()).toMatchObject({ consecutiveFailures: 3 });
    const open = await prisma.attendanceAlert.findMany({ where: { resolvedAt: null } });
    expect(open.map((a) => a.title)).toEqual([alertTitle("Main")]);
    await checkMissedPunches({ now: at("2026-12-10 15:00:00"), fetch: server({}).fetch });
    expect(await prisma.attendanceAlert.count({ where: { resolvedAt: null } })).toBe(0);
    expect(await prisma.syncCursor.findFirst()).toMatchObject({ consecutiveFailures: 0, lastError: null });
  });

  it("reports a refused login at once and waits an hour before the next try", async () => {
    const s = server({ "2026-12-10": "Invalid UserName or Password" });
    const [r] = await checkMissedPunches({ now: NOW, fetch: s.fetch });
    expect(r.error).toMatch(/^AUTH:/);
    expect(await prisma.attendanceAlert.count({ where: { resolvedAt: null } })).toBe(1);
    expect(await checkMissedPunches({ now: at("2026-12-10 12:40:00"), fetch: s.fetch })).toEqual([]);
    expect(await checkMissedPunches({ now: at("2026-12-10 13:01:00"), fetch: s.fetch })).toHaveLength(1);
    expect(s.asked).toHaveLength(2);
  });

  it("doesn't send the password over plain http on the internet unless that is switched on", async () => {
    await prisma.biometricIntegration.update({ where: { id: integId }, data: { baseUrl: "http://bio.example.com:8080/ICLOCK" } });
    const s = server({});
    const [r] = await checkMissedPunches({ now: NOW, fetch: s.fetch });
    expect(r).toMatchObject({ outcome: "FAILED" });
    expect(s.asked).toEqual([]);
    process.env.ATTENDANCE_EBIO_ALLOW_HTTP = "1";
    const [ok] = await checkMissedPunches({ now: NOW, fetch: s.fetch, force: true });
    expect(ok.outcome).toBe("OK");
  });
});
