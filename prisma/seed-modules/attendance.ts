// Demo data for the attendance module. Owned by the attendance module thread (see MODULES.md).
//
// What this adds on top of the core seed (shifts, plans, geofences, machine ids, Lata's pending outside punch):
//  - one eBioServer connection in relay mode, a registered relay, a device at each office and site
//    (one site device offline since last evening, one door-access reader that isn't for attendance)
//  - about ten weeks of machine punches (1 Oct to now) with realistic lateness, early exits, overtime,
//    the odd forgotten punch and absence; phone punches for the field purchase staff inside their fences
//  - two machine ids nobody is linked to yet (the "unmapped punches" queue)
//  - regularisations in every state, wired into the approvals inbox
//  - HR alerts: a refused faked-location punch and the offline device
//  - attendance settings, and a recompute queued for every person and day so days are worked out on first
//    view (after Leave's holidays and approved leave have been seeded, which run after this seed)
//
// Every value is made up. Passwords and secrets below are random demo values, encrypted like real ones.
import { createHash, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { Prisma, PrismaClient } from "@prisma/client";
import { encryptField } from "../../src/lib/crypto";
import { holidayTemplate } from "../../src/lib/services/leave/engine/holiday-templates";
import type { ModuleSeed, SeedContext } from "./types";

// ── small helpers ────────────────────────────────────────────────────────────

/** Deterministic PRNG (mulberry32) so every seed run gives the same story. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashSeed = (s: string) => createHash("sha256").update(s).digest().readUInt32LE(0);

const pad = (n: number) => String(n).padStart(2, "0");
/** IST wall clock as a Date whose UTC parts are the wall clock (how Timestamp(0) columns store it). */
const wall = (ymd: string, minutes: number, seconds = 0) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) + minutes * 60_000 + seconds * 1000);
};
const wallText = (w: Date) => w.toISOString().slice(0, 19).replace("T", " ");
/** The real instant of an IST wall clock time. */
const instant = (w: Date) => new Date(w.getTime() - 330 * 60_000);
const dbDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const addDays = (ymd: string, n: number) => {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`).getUTCDay();
const nthWeekdayOfMonth = (ymd: string) => Math.floor((Number(ymd.slice(8, 10)) - 1) / 7) + 1;
const fmtDay = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00.000Z`);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const fmtTime = (min: number) => {
  const h = Math.floor(min / 60), m = min % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
};
const uuidFrom = (s: string) => {
  const h = createHash("sha256").update(s).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
/** Same keys the engine's intake computes, so a later real delivery of the same punch is a duplicate. */
const deviceKey = (tenantId: string, code: string, w: Date) => createHash("sha256").update([tenantId, code, wallText(w)].join("|")).digest("hex");
const mobileKey = (tenantId: string, id: string) => createHash("sha256").update([tenantId, "MOBILE", id.toLowerCase()].join("|")).digest("hex");

/** Holidays people stay home on: the same state templates the Leave module seeds its calendars from. */
const holidaysCache = new Map<string, Set<string>>();
const holidaysIn = (state: string) => {
  if (!holidaysCache.has(state)) holidaysCache.set(state, new Set(holidayTemplate(state, 2026).filter((h) => h.type !== "OPTIONAL").map((h) => h.date)));
  return holidaysCache.get(state)!;
};
/** Approved leave in the Leave module's demo story (those people don't punch that day). */
const ON_LEAVE: Record<string, string[]> = {
  arjun: ["2026-12-03"], sneha: ["2026-11-16", "2026-11-17", "2026-11-18"], lata: ["2026-11-12", "2026-11-13"],
  aditya: ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"], bhavesh: ["2026-12-07"],
};
/** Sundays worked in the Leave module's comp-off story. */
const SUNDAYS_WORKED: Record<string, { day: string; inMin: number; outMin: number }[]> = {
  bhavesh: [{ day: "2026-11-22", inMin: 8 * 60 + 5, outMin: 16 * 60 + 40 }, { day: "2026-11-29", inMin: 8 * 60 + 2, outMin: 16 * 60 + 35 }],
  mahesh: [{ day: "2026-12-06", inMin: 8 * 60 + 10, outMin: 17 * 60 + 15 }],
};

const FROM = "2026-10-01";

// ── wipe ─────────────────────────────────────────────────────────────────────

async function wipe(prisma: PrismaClient) {
  // Children first. Core's wipe removes raw punches, phone punch details, shifts, identities, geofences and
  // approvals; these are the attendance tables it doesn't know about.
  await prisma.attendancePunchSelfie.deleteMany();
  await prisma.attendancePayrollSummary.deleteMany();
  await prisma.attendancePeriodLock.deleteMany();
  await prisma.attendanceException.deleteMany();
  await prisma.attendanceDay.deleteMany();
  await prisma.attendanceRegularisation.deleteMany();
  await prisma.attendanceAlert.deleteMany();
  await prisma.attendanceSettings.deleteMany();
  await prisma.attendanceRelayAck.deleteMany();
  await prisma.attendanceRelay.deleteMany();
  await prisma.manualPunch.deleteMany();
  await prisma.punchOverride.deleteMany();
  await prisma.attendanceRecomputeJob.deleteMany();
  await prisma.webhookDelivery.deleteMany();
  await prisma.syncRunLog.deleteMany();
  await prisma.syncCursor.deleteMany();
  await prisma.biometricDevice.deleteMany();
  await prisma.biometricLocation.deleteMany();
  await prisma.biometricIntegration.deleteMany();
}

// ── seed ─────────────────────────────────────────────────────────────────────

type Plan = { shiftStart: number; shiftEnd: number; site: boolean };

async function seed(ctx: SeedContext) {
  const { prisma, tenantId: T, emp, branch } = ctx;
  const nowUtc = new Date();
  const nowWall = new Date(nowUtc.getTime() + 330 * 60_000); // IST wall clock
  const today = nowWall.toISOString().slice(0, 10);
  const nowWallMs = nowWall.getTime();

  await prisma.attendanceSettings.create({ data: { tenantId: T } });

  // ── Connection, relay, locations, devices ──
  const integ = await prisma.biometricIntegration.create({
    data: {
      tenantId: T, name: "Main", baseUrl: "http://192.168.1.20/", apiUsername: "hrms-sync", apiPasswordEnc: encryptField(randomBytes(12).toString("base64url")),
      webhookPathToken: randomBytes(24).toString("base64url"), allowedSourceIps: [], connectionMode: "RELAY", backfillFrom: dbDate(FROM),
      lastManualSyncAt: new Date(nowUtc.getTime() - 3 * 3600_000),
    },
  });
  await prisma.attendanceRelay.create({
    data: {
      tenantId: T, relayId: "relay-pune-ho", integrationId: integ.id, secretEnc: encryptField(randomBytes(32).toString("base64url")),
      lastSeenAt: new Date(nowUtc.getTime() - 4 * 60_000), createdAt: new Date(Date.UTC(2026, 8, 28, 6, 30)),
      lastHeartbeat: { version: "1.0.0", host: "PUNE-HO-RELAY", ebioReachable: true, queued: 0, lastPollAt: new Date(nowUtc.getTime() - 4 * 60_000).toISOString() },
    },
  });

  const locDefs = [
    { code: "PUNHO", description: "Pune Head Office", branch: "PUN-HO" },
    { code: "MUMBR", description: "Mumbai Branch", branch: "MUM-BR" },
    { code: "HJWTB", description: "Hinjewadi Tower B site office", branch: "SITE-HJW" },
    { code: "THNRS", description: "Thane Residency site office", branch: "SITE-THN" },
    { code: "AMDHO", description: "Ahmedabad Office", branch: "AMD-HO" },
  ];
  const loc: Record<string, string> = {};
  for (const l of locDefs) {
    loc[l.branch] = (await prisma.biometricLocation.create({ data: { tenantId: T, integrationId: integ.id, code: l.code, description: l.description, branchId: branch[l.branch], syncedAt: new Date(nowUtc.getTime() - 6 * 3600_000) } })).id;
  }
  const devDefs = [
    { serial: "CGKK220861234", name: "Reception, Pune HO", branch: "PUN-HO", type: "Face + finger", attendance: true },
    { serial: "CGKK220861877", name: "Server room door, Pune HO", branch: "PUN-HO", type: "Card (door access)", attendance: false },
    { serial: "BJ2C190960412", name: "Entrance, Mumbai Branch", branch: "MUM-BR", type: "Finger", attendance: true },
    { serial: "AYSK214500318", name: "Site gate, Hinjewadi", branch: "SITE-HJW", type: "Face", attendance: true },
    { serial: "AYSK214500725", name: "Site gate, Thane", branch: "SITE-THN", type: "Face", attendance: true },
    { serial: "BJ2C190961150", name: "Entrance, Ahmedabad", branch: "AMD-HO", type: "Finger", attendance: true },
  ];
  // The Thane gate machine went quiet at 7:40 PM yesterday (power cut on site, in the story).
  const thaneOfflineWall = wall(addDays(today, -1), 19 * 60 + 40);
  const dev: Record<string, { id: string; serial: string; name: string }> = {};
  for (const d of devDefs) {
    const offline = d.serial === "AYSK214500725";
    const row = await prisma.biometricDevice.create({
      data: {
        tenantId: T, integrationId: integ.id, serialNumber: d.serial, name: d.name, locationId: loc[d.branch], direction: "BOTH", deviceType: d.type, timezone: "Asia/Kolkata",
        isAttendanceDevice: d.attendance, status: offline ? "OFFLINE" : "ONLINE", firstSeenAt: new Date(Date.UTC(2026, 8, 28, 7, 0)),
        lastPingAt: offline ? instant(thaneOfflineWall) : new Date(nowUtc.getTime() - 6 * 60_000),
        offlineSince: offline ? instant(thaneOfflineWall) : null, offlineAlertedAt: offline ? instant(new Date(thaneOfflineWall.getTime() + 2 * 3600_000)) : null,
      },
    });
    dev[d.serial] = { id: row.id, serial: d.serial, name: d.name };
  }
  const gateFor: Record<string, string> = { "PUN-HO": "CGKK220861234", "MUM-BR": "BJ2C190960412", "SITE-HJW": "AYSK214500318", "SITE-THN": "AYSK214500725", "AMD-HO": "BJ2C190961150" };

  // ── People and their plans ──
  const people = await prisma.employee.findMany({
    where: { tenantId: T, status: { in: ["ACTIVE", "ON_NOTICE"] } },
    select: { id: true, fullName: true, dateOfJoining: true, attendanceSource: true, branch: { select: { code: true, stateCode: true } }, biometricIdentities: { select: { ebioCode: true } } },
  });
  const plans = await prisma.employeeShiftPlan.findMany({ where: { tenantId: T }, include: { shift: true } });
  const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  const planOf = new Map<string, Plan>();
  for (const p of plans) {
    if (!p.shift) continue;
    planOf.set(p.employeeId, { shiftStart: toMin(p.shift.startTime), shiftEnd: toMin(p.shift.endTime), site: p.shift.code === "SITE" });
  }
  const keyOf = new Map(Object.entries(emp).map(([k, id]) => [id, k]));

  // Personal habits: how early or late someone usually is, and how long they stay.
  const habit: Record<string, { lateBias: number; lateChance: number; stay: number }> = {
    arjun: { lateBias: 5, lateChance: 0.22, stay: 20 }, rohit: { lateBias: 8, lateChance: 0.3, stay: 10 }, farhan: { lateBias: 6, lateChance: 0.25, stay: 15 },
    vikas: { lateBias: 10, lateChance: 0.35, stay: 0 }, amol: { lateBias: 4, lateChance: 0.18, stay: 50 }, yash: { lateBias: 7, lateChance: 0.28, stay: 5 },
    priya: { lateBias: -15, lateChance: 0.03, stay: 45 }, anil: { lateBias: -5, lateChance: 0.05, stay: 70 }, mahesh: { lateBias: -12, lateChance: 0.02, stay: 60 },
    imran: { lateBias: -10, lateChance: 0.04, stay: 55 }, kavita: { lateBias: -8, lateChance: 0.04, stay: 30 }, sunil: { lateBias: -6, lateChance: 0.06, stay: 75 },
  };

  type PunchRow = Prisma.RawPunchCreateManyInput;
  const rows: PunchRow[] = [];
  const mobileDetails: { dedupeKey: string; lat: number; lng: number; accuracyM: number; geofenceName: string; clientAt: Date }[] = [];
  const fences = await prisma.geofence.findMany({ where: { tenantId: T }, select: { id: true, name: true, lat: true, lng: true, branch: { select: { code: true } } } });
  const fenceByName = new Map(fences.map((f) => [f.name, f]));
  const fenceId = new Map(fences.map((f) => [f.name, f.id]));

  const addDevicePunch = (code: string, employeeId: string | null, serial: string, w: Date, flags: string[] = []) => {
    if (w.getTime() > nowWallMs) return;
    const d = dev[serial];
    rows.push({
      tenantId: T, dedupeKey: deviceKey(T, code, w), source: "WEBHOOK", ebioCode: code, employeeId, deviceSerial: serial, deviceId: d.id, deviceName: d.name,
      punchLocal: w, punchUtc: instant(w), downloadLocal: new Date(w.getTime() + 60_000), direction: null, deviceDirection: "BOTH", verificationType: "FACE",
      flags: employeeId ? flags : ["UNMAPPED_EMPLOYEE", ...flags], payload: { LogDate: wallText(w), EmployeeCode: code, SerialNumber: serial, Direction: "" },
      receivedAt: instant(new Date(w.getTime() + 60_000)),
    });
  };
  const addMobilePunch = (employeeId: string, key: string, w: Date, direction: "IN" | "OUT", fenceName: string, rnd: () => number) => {
    if (w.getTime() > nowWallMs) return;
    const f = fenceByName.get(fenceName);
    if (!f) return;
    const id = uuidFrom(`${key}|${wallText(w)}|${direction}`);
    const lat = Number(f.lat) + (rnd() - 0.5) * 0.0008, lng = Number(f.lng) + (rnd() - 0.5) * 0.0008;
    const dk = mobileKey(T, id);
    rows.push({
      tenantId: T, dedupeKey: dk, source: "MOBILE", employeeId, punchLocal: w, punchUtc: instant(w), direction, gpsLat: lat, gpsLng: lng, flags: [],
      payload: { clientMutationId: id, direction, geofence: fenceName, accuracyM: 12 }, receivedAt: instant(new Date(w.getTime() + 20_000)),
    });
    mobileDetails.push({ dedupeKey: dk, lat, lng, accuracyM: 8 + Math.floor(rnd() * 20), geofenceName: fenceName, clientAt: instant(w) });
  };

  // Special days in the story (handled below rather than by the random generator).
  const yesterday = addDays(today, -1);
  const maheshMissDay = "2026-12-09"; // forgot to punch out; fix pending with Sunil
  const arjunFixDay = "2026-12-01"; // machine didn't read him in the morning; fix approved by Deepa
  const meeraWfhDay = "2026-11-27"; // asked to count as WFH; rejected
  const farhanOdDay = "2026-12-08"; // client site visit; on duty pending with Sneha
  const rohitAbsentDay = "2026-12-04"; // no punches at all

  for (const p of people) {
    const key = keyOf.get(p.id) ?? p.id;
    const plan = planOf.get(p.id);
    if (!plan) continue;
    const code = p.biometricIdentities[0]?.ebioCode;
    const rnd = prng(hashSeed(`${T}|${key}`));
    const h = habit[key] ?? { lateBias: Math.floor(rnd() * 10) - 6, lateChance: 0.08 + rnd() * 0.1, stay: Math.floor(rnd() * 40) };
    const branchCode = p.branch?.code ?? "PUN-HO";
    const isMobile = p.attendanceSource === "MOBILE";
    const joined = (p.dateOfJoining ?? new Date("2020-01-01")).toISOString().slice(0, 10);
    const holidays = holidaysIn(p.branch?.stateCode ?? "MH");
    const leave = new Set(ON_LEAVE[key] ?? []);

    for (let day = FROM < joined ? joined : FROM; day <= today; day = addDays(day, 1)) {
      const wd = weekday(day);
      const weekOff = wd === 0 || (!plan.site && wd === 6 && [2, 4].includes(nthWeekdayOfMonth(day)));
      const extra = SUNDAYS_WORKED[key]?.find((x) => x.day === day);
      if (extra && code && gateFor[branchCode]) {
        addDevicePunch(code, p.id, gateFor[branchCode], wall(day, extra.inMin, 14));
        addDevicePunch(code, p.id, gateFor[branchCode], wall(day, extra.outMin, 31));
        continue;
      }
      if (weekOff || holidays.has(day) || leave.has(day)) continue;
      // Occasional day away (sick, personal) without a leave request: shows as absent until sorted.
      if (rnd() < 0.025) continue;
      if (key === "rohit" && day === rohitAbsentDay) continue;
      if (key === "meera" && day === meeraWfhDay) continue;
      if (key === "farhan" && day === farhanOdDay) continue;

      const late = rnd() < h.lateChance;
      let inMin = plan.shiftStart + h.lateBias + Math.floor(rnd() * 12) - 6 + (late ? 12 + Math.floor(rnd() * 35) : 0);
      if (!late) inMin = Math.min(inMin, plan.shiftStart + 4);
      const earlyGo = rnd() < 0.04;
      const outMin = plan.shiftEnd + h.stay + Math.floor(rnd() * 25) - (earlyGo ? 90 + Math.floor(rnd() * 60) : 0);
      const forgotOut = rnd() < 0.03 || (key === "mahesh" && day === maheshMissDay);
      const forgotIn = key === "arjun" && day === arjunFixDay;
      const inW = wall(day, inMin, Math.floor(rnd() * 60));
      const outW = wall(day, outMin, Math.floor(rnd() * 60));

      if (isMobile) {
        // Field purchase staff punch from the phone at the store or a site they're assigned to.
        const fence = key === "harish" ? "Peenya store gate" : rnd() < 0.6 ? "Thane Residency Site" : "Hinjewadi Tower B Site";
        // On 10 Dec her morning punch is the core seed's one from outside her locations (waiting for approval).
        if (!(key === "lata" && day === "2026-12-10")) addMobilePunch(p.id, key, inW, "IN", fence, rnd);
        if (!forgotOut) addMobilePunch(p.id, key, outW, "OUT", fence, rnd);
        continue;
      }
      if (!code) continue;
      const serial = gateFor[branchCode];
      if (!serial) continue;
      // The Thane gate machine has been off since 7:40 PM yesterday: nothing from it after that.
      const gateDown = serial === "AYSK214500725" && ((day === yesterday && outW > thaneOfflineWall) || day > yesterday);
      if (!forgotIn && !(gateDown && day > yesterday)) addDevicePunch(code, p.id, serial, inW);
      // A few people step out for lunch and punch both ways.
      if (rnd() < 0.12 && !gateDown) {
        const lunch = 13 * 60 + 10 + Math.floor(rnd() * 30);
        addDevicePunch(code, p.id, serial, wall(day, lunch, 12));
        addDevicePunch(code, p.id, serial, wall(day, lunch + 35 + Math.floor(rnd() * 15), 40));
      }
      if (!forgotOut && !gateDown) addDevicePunch(code, p.id, serial, outW);
      // Server room door taps by HQ staff with access (not attendance punches).
      if (["anil", "priya", "manoj"].includes(key) && rnd() < 0.3) addDevicePunch(code, p.id, "CGKK220861877", wall(day, 11 * 60 + Math.floor(rnd() * 240)), ["NON_ATTENDANCE_DEVICE"]);
    }
  }

  // Two new site workers whose machine ids nobody has linked yet.
  const unmapped = prng(hashSeed(`${T}|unmapped`));
  for (let i = 1; i <= 8; i++) {
    const day = addDays(today, -i);
    if (weekday(day) === 0) continue;
    addDevicePunch("1990", null, "AYSK214500318", wall(day, 7 * 60 + 50 + Math.floor(unmapped() * 15), 5));
    addDevicePunch("1990", null, "AYSK214500318", wall(day, 17 * 60 + 5 + Math.floor(unmapped() * 30), 7));
    if (i <= 4) {
      addDevicePunch("1991", null, "AYSK214500318", wall(day, 7 * 60 + 58 + Math.floor(unmapped() * 10), 21));
      addDevicePunch("1991", null, "AYSK214500318", wall(day, 17 * 60 + 20 + Math.floor(unmapped() * 20), 9));
    }
  }

  for (let i = 0; i < rows.length; i += 1000) await prisma.rawPunch.createMany({ data: rows.slice(i, i + 1000), skipDuplicates: true });
  const mobileRaw = await prisma.rawPunch.findMany({ where: { tenantId: T, dedupeKey: { in: mobileDetails.map((m) => m.dedupeKey) } }, select: { id: true, dedupeKey: true } });
  const rawIdByKey = new Map(mobileRaw.map((r) => [r.dedupeKey, r.id]));
  await prisma.mobilePunchDetail.createMany({
    data: mobileDetails.filter((m) => rawIdByKey.has(m.dedupeKey)).map((m) => ({
      tenantId: T, rawPunchId: rawIdByKey.get(m.dedupeKey)!, lat: m.lat, lng: m.lng, accuracyM: m.accuracyM, insideGeofence: true, geofenceId: fenceId.get(m.geofenceName) ?? null, clientAt: m.clientAt,
    })),
  });

  // Selfies for every phone punch (these and the core seed's): a drawn placeholder portrait per person, not a photo.
  const noSelfie = await prisma.mobilePunchDetail.findMany({ where: { tenantId: T, selfieDocumentId: null }, select: { id: true, rawPunchId: true, clientAt: true } });
  const owners = await prisma.rawPunch.findMany({ where: { tenantId: T, id: { in: noSelfie.map((d) => d.rawPunchId) } }, select: { id: true, employeeId: true } });
  const ownerOf = new Map(owners.map((o) => [o.id, o.employeeId]));
  const portraitCache = new Map<string, Buffer>();
  for (const d of noSelfie) {
    const employeeId = ownerOf.get(d.rawPunchId);
    if (!employeeId) continue;
    const png = portraitCache.get(employeeId) ?? portraitPng(employeeId);
    portraitCache.set(employeeId, png);
    const selfie = await prisma.attendancePunchSelfie.create({
      data: {
        tenantId: T, employeeId, mimeType: "image/png", sizeBytes: png.byteLength, sha256: createHash("sha256").update(png).digest("hex"),
        data: new Uint8Array(png), capturedAt: d.clientAt, rawPunchId: d.rawPunchId, createdAt: d.clientAt,
      },
      select: { id: true },
    });
    await prisma.mobilePunchDetail.update({ where: { id: d.id }, data: { selfieDocumentId: selfie.id } });
  }

  // Device "last punch" times from what was just stored.
  for (const d of Object.values(dev)) {
    const last = await prisma.rawPunch.findFirst({ where: { tenantId: T, deviceSerial: d.serial }, orderBy: { punchLocal: "desc" }, select: { punchUtc: true } });
    if (last) await prisma.biometricDevice.update({ where: { id: d.id }, data: { lastPunchAt: last.punchUtc } });
  }

  // ── Relay deliveries and sync runs (the "sync log") ──
  const deliveries: Prisma.WebhookDeliveryCreateManyInput[] = [];
  for (let i = 0; i < 18; i++) {
    const at = new Date(nowUtc.getTime() - (i * 40 + 6) * 60_000);
    const n = i % 5 === 3 ? 0 : 3 + ((i * 7) % 11);
    deliveries.push({ tenantId: T, integrationId: integ.id, receivedAt: at, remoteIp: "relay", encrypted: true, bodyBytes: 420 + n * 180, recordCount: n, insertedCount: n, duplicateCount: i % 4 === 0 ? 1 : 0, outcome: "ACCEPTED" });
  }
  deliveries.push({ tenantId: T, integrationId: integ.id, receivedAt: new Date(nowUtc.getTime() - 26 * 3600_000), remoteIp: "relay", encrypted: true, bodyBytes: 512, recordCount: 0, outcome: "REJECTED_AUTH", error: "The relay's signature didn't match (it was still using the old secret)." });
  await prisma.webhookDelivery.createMany({ data: deliveries });
  const runs: Prisma.SyncRunLogCreateManyInput[] = [];
  for (let i = 1; i <= 7; i++) {
    const startedAt = instant(wall(addDays(today, -i + 1), 2 * 60 + 30));
    if (startedAt > nowUtc) continue;
    runs.push({ tenantId: T, integrationId: integ.id, kind: "RECONCILE", params: { date: addDays(today, -i) }, startedAt, finishedAt: new Date(startedAt.getTime() + 95_000), outcome: "OK", stats: { fetched: 180 + i * 3, inserted: i === 3 ? 2 : 0, duplicates: 180 + i * 3 - (i === 3 ? 2 : 0) } });
  }
  runs.push({ tenantId: T, integrationId: integ.id, kind: "DEVICE_LIST", params: {}, startedAt: new Date(nowUtc.getTime() - 6 * 3600_000), finishedAt: new Date(nowUtc.getTime() - 6 * 3600_000 + 4000), outcome: "OK", stats: { locations: 5, devices: 6 } });
  await prisma.syncRunLog.createMany({ data: runs });

  // ── HR alerts ──
  const santoshMockAt = wall(yesterday, 8 * 60 + 2);
  await prisma.attendanceAlert.createMany({
    data: [
      {
        tenantId: T, kind: "MOCK_LOCATION", employeeId: emp.santosh, title: "Phone punch refused: faked location",
        message: `Santosh Shinde's phone reported a faked location at ${fmtTime(8 * 60 + 2)} on ${fmtDay(yesterday)}, so the punch wasn't recorded.`,
        details: { lat: 18.5911, lng: 73.7392, accuracyM: 5, direction: "IN", refused: true, clientAt: instant(santoshMockAt).toISOString() }, occurredAt: instant(santoshMockAt),
      },
      {
        tenantId: T, kind: "DEVICE_OFFLINE", title: "Site gate, Thane is offline",
        message: `The machine at the Thane site gate hasn't been in touch since ${fmtTime(19 * 60 + 40)} on ${fmtDay(yesterday)}. Punches made on it will arrive once it's back on.`,
        details: { serial: "AYSK214500725" }, occurredAt: instant(new Date(thaneOfflineWall.getTime() + 2 * 3600_000)),
      },
      {
        tenantId: T, kind: "WEBHOOK_REJECTED", title: "Relay message turned away", resolvedAt: new Date(nowUtc.getTime() - 25 * 3600_000), resolvedById: ctx.users.priya ?? null,
        message: "One message from the relay was turned away because its signature didn't match.", resolution: "Relay restarted with the new secret.",
        occurredAt: new Date(nowUtc.getTime() - 26 * 3600_000),
      },
    ],
  });

  // ── Regularisations, wired into the approvals inbox ──
  const regFlow = async (r: {
    employee: string; kind: "FIX_PUNCH" | "ON_DUTY" | "WFH" | "EXEMPT"; date: string; inMin?: number; outMin?: number; reason: string; note?: string;
    status: "PENDING" | "APPROVED" | "REJECTED"; approver: string; decidedBy?: string; comment?: string; raisedDaysAgo: number;
  }) => {
    const raisedAt = new Date(nowUtc.getTime() - r.raisedDaysAgo * 86400_000);
    const decidedAt = r.status === "PENDING" ? null : new Date(raisedAt.getTime() + 5 * 3600_000);
    const reg = await prisma.attendanceRegularisation.create({
      data: {
        tenantId: T, employeeId: emp[r.employee], kind: r.kind, fromDate: dbDate(r.date), toDate: dbDate(r.date),
        requestedInLocal: r.inMin != null ? wall(r.date, r.inMin) : null, requestedOutLocal: r.outMin != null ? wall(r.date, r.outMin) : null,
        reason: r.reason, note: r.note, status: r.status, raisedByUserId: ctx.users[r.employee] ?? null,
        decidedAt, decidedByUserId: r.decidedBy ? ctx.users[r.decidedBy] ?? null : null, decisionComment: r.comment ?? null, createdAt: raisedAt,
      },
    });
    const what = r.kind === "FIX_PUNCH"
      ? [r.inMin != null ? `In ${fmtTime(r.inMin)}` : null, r.outMin != null ? `Out ${fmtTime(r.outMin)}` : null].filter(Boolean).join(", ")
      : r.kind === "ON_DUTY" ? "On duty, full day" : r.kind === "WFH" ? "Work from home, full day" : "Count as present";
    const title = r.kind === "FIX_PUNCH" ? "Fix missed punch" : r.kind === "ON_DUTY" ? "On duty" : r.kind === "WFH" ? "Work from home" : "Count day as present";
    const appr = await prisma.approvalRequest.create({
      data: {
        tenantId: T, module: "attendance", requestType: "REGULARISATION", entityType: "AttendanceRegularisation", entityId: reg.id, requesterEmployeeId: emp[r.employee],
        status: r.status, currentStepOrder: 1, createdAt: raisedAt, decidedAt,
        summary: { title, when: `${fmtDay(r.date)} · ${what}`, where: null, reason: r.note ? `${r.reason}: ${r.note}` : r.reason },
      },
    });
    await prisma.approvalStep.create({
      data: { tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: emp[r.approver], source: "RULE", status: r.status === "PENDING" ? "WAITING" : r.status, decidedAt, comment: r.comment ?? null },
    });
    await prisma.attendanceRegularisation.update({ where: { id: reg.id }, data: { approvalRequestId: appr.id } });
    if (r.status === "APPROVED" && r.kind === "FIX_PUNCH") {
      if (r.inMin != null) await prisma.manualPunch.create({ data: { tenantId: T, employeeId: emp[r.employee], punchLocal: wall(r.date, r.inMin), direction: "IN", regularisationRequestId: reg.id, createdById: r.decidedBy ? ctx.users[r.decidedBy] ?? null : null } });
      if (r.outMin != null) await prisma.manualPunch.create({ data: { tenantId: T, employeeId: emp[r.employee], punchLocal: wall(r.date, r.outMin), direction: "OUT", regularisationRequestId: reg.id, createdById: r.decidedBy ? ctx.users[r.decidedBy] ?? null : null } });
    }
  };
  await regFlow({ employee: "mahesh", kind: "FIX_PUNCH", date: maheshMissDay, outMin: 17 * 60 + 40, reason: "Forgot to punch", note: "Left after the slab pour inspection, the gate machine queue was long.", status: "PENDING", approver: "sunil", raisedDaysAgo: 1 });
  await regFlow({ employee: "farhan", kind: "ON_DUTY", date: farhanOdDay, reason: "Client site visit", note: "Measurement visit at the BKC fit-out with Aster Realty.", status: "PENDING", approver: "sneha", raisedDaysAgo: 2 });
  await regFlow({ employee: "arjun", kind: "FIX_PUNCH", date: arjunFixDay, inMin: 9 * 60 + 24, reason: "Machine didn't read my face", status: "APPROVED", approver: "deepa", decidedBy: "deepa", comment: "Saw him at the 9:30 stand-up.", raisedDaysAgo: 5 });
  await regFlow({ employee: "meera", kind: "WFH", date: meeraWfhDay, reason: "Worked from home", note: "Plumber visit at home in the morning.", status: "REJECTED", approver: "deepa", decidedBy: "deepa", comment: "Please apply half-day leave for this, WFH needs a heads-up the day before.", raisedDaysAgo: 9 });

  // ── Work the days out on first view ──
  // Leave's holidays and approved leave are seeded after this, so instead of computing now, every person-day
  // is queued; the attendance screens (and the jobs endpoint) work through the queue.
  const jobs: Prisma.AttendanceRecomputeJobCreateManyInput[] = [];
  // Newest days first: the queue is worked oldest notBefore first, so today and this week are ready on the
  // first screen that drains it, instead of after the whole history since FROM.
  for (const p of people) {
    for (let day = FROM, i = 0; day <= today; day = addDays(day, 1), i++) jobs.push({ tenantId: T, employeeId: p.id, attendanceDate: dbDate(day), reason: "SEED", notBefore: new Date(nowUtc.getTime() - 60_000 - i * 1000) });
  }
  for (let i = 0; i < jobs.length; i += 2000) await prisma.attendanceRecomputeJob.createMany({ data: jobs.slice(i, i + 2000), skipDuplicates: true });
}

export const attendanceSeed: ModuleSeed = { key: "attendance", wipe, seed };


// ─── Placeholder selfie (a drawn head-and-shoulders, 96 × 96 PNG) ──────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** A simple drawn portrait whose colours come from the person's id, so each person looks the same every day. */
export function portraitPng(seed: string, size = 96): Buffer {
  const h = createHash("sha256").update(seed).digest();
  const backgrounds = [[214, 236, 238], [238, 228, 214], [226, 232, 240], [236, 226, 240], [222, 238, 226]];
  const skins = [[241, 204, 170], [224, 172, 132], [198, 140, 102], [160, 108, 76], [232, 190, 150]];
  const shirts = [[11, 110, 115], [37, 99, 235], [124, 58, 237], [219, 39, 119], [22, 163, 74], [75, 85, 99], [154, 52, 18]];
  const hairs = [[40, 30, 25], [70, 50, 35], [20, 20, 20], [110, 80, 50]];
  const bg = backgrounds[h[0] % backgrounds.length], skin = skins[h[1] % skins.length], shirt = shirts[h[2] % shirts.length], hair = hairs[h[3] % hairs.length];
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const cx = size / 2, headY = size * 0.4, headR = size * 0.19;
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      let c = bg;
      const dx = x - cx, dyHead = y - headY;
      const inHead = dx * dx + dyHead * dyHead <= headR * headR;
      const inHair = dx * dx + (y - (headY - headR * 0.35)) ** 2 <= (headR * 1.05) ** 2 && y < headY - headR * 0.2;
      const shoulderY = size * 0.98, shoulderRx = size * 0.38, shoulderRy = size * 0.34;
      const inBody = (dx * dx) / (shoulderRx * shoulderRx) + ((y - shoulderY) ** 2) / (shoulderRy * shoulderRy) <= 1;
      const inNeck = Math.abs(dx) <= headR * 0.45 && y > headY && y < headY + headR * 1.4;
      if (inBody) c = shirt;
      if (inNeck) c = skin;
      if (inHead) c = skin;
      if (inHair) c = hair;
      const o = row + 1 + x * 3;
      raw[o] = c[0];
      raw[o + 1] = c[1];
      raw[o + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}
