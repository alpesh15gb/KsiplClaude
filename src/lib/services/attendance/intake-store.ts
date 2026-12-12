// Prisma implementation of the attendance engine's IntakeStore port
// (packages/attendance-engine src/intake/ports.ts). One store per request: it remembers the
// integration it listed devices for, so punches from a device it has never seen register that
// device (status UNKNOWN) and HR finds it on the Devices screen.
import "server-only";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { wallToDate, type IntakeStore, type IntakeTx, type RawPunchRow, type WebhookDeliveryRow, type BiometricIntegrationRow } from "@/lib/attendance/engine-pkg/index.js";
import { RECOMPUTE_DEBOUNCE_MS } from "@/lib/attendance/recompute";

type Db = PrismaClient | Prisma.TransactionClient;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (s: string) => new Date(`${s}T00:00:00.000Z`);
/** Cap of the debounce: a busy day is still computed within 5 minutes of its first change. */
const RECOMPUTE_CAP_MS = 5 * 60_000;

export function toIntegrationRow(i: {
  id: string; tenantId: string; name: string; isActive: boolean; webhookPathToken: string; webhookSuccessText: string;
  webhookAesKeyEnc: string | null; allowedSourceIps: string[]; deviceTimezone: string; baseUrl: string; apiUsername: string; apiPasswordEnc: string;
}): BiometricIntegrationRow {
  return {
    id: i.id, tenantId: i.tenantId, name: i.name, isActive: i.isActive, webhookPathToken: i.webhookPathToken,
    webhookSuccessText: i.webhookSuccessText, webhookAesKeyEnc: i.webhookAesKeyEnc, allowedSourceIps: i.allowedSourceIps,
    deviceTimezone: i.deviceTimezone, baseUrl: i.baseUrl, apiUserName: i.apiUsername, apiPasswordEnc: i.apiPasswordEnc,
  };
}

function deliveryData(row: WebhookDeliveryRow): Prisma.WebhookDeliveryUncheckedCreateInput {
  return {
    id: row.id, tenantId: row.tenantId, integrationId: row.integrationId, remoteIp: row.remoteIp?.slice(0, 64) ?? null, encrypted: row.encrypted,
    bodyBytes: row.bodyBytes, rawBody: row.rawBody, recordCount: row.recordCount, insertedCount: row.insertedCount,
    duplicateCount: row.duplicateCount, outcome: row.outcome, error: row.error?.slice(0, 500) ?? null,
  };
}

export function createIntakeTx(db: Db, state: { integrationId: string | null }): IntakeTx {
  return {
    async existingDedupeKeys(tenantId, keys) {
      if (!keys.length) return new Set();
      const rows = await db.rawPunch.findMany({ where: { tenantId, dedupeKey: { in: keys } }, select: { dedupeKey: true } });
      return new Set(rows.map((r) => r.dedupeKey));
    },
    async lockedDays(tenantId, pairs) {
      if (!pairs.length) return new Set();
      const dates = [...new Set(pairs.map((p) => p.date))].map(dateOnly);
      const out = new Set<string>();
      const locks = await db.attendancePeriodLock.findMany({ where: { tenantId, status: "LOCKED" }, select: { periodStart: true, periodEnd: true } });
      for (const p of pairs) {
        if (locks.some((l) => ymd(l.periodStart) <= p.date && p.date <= ymd(l.periodEnd))) out.add(`${p.employeeId}|${p.date}`);
      }
      const days = await db.attendanceDay.findMany({
        where: { tenantId, isLocked: true, attendanceDate: { in: dates }, employeeId: { in: [...new Set(pairs.map((p) => p.employeeId))] } },
        select: { employeeId: true, attendanceDate: true },
      });
      for (const d of days) out.add(`${d.employeeId}|${ymd(d.attendanceDate)}`);
      return out;
    },
    async insertRawPunches(rows: RawPunchRow[]) {
      if (!rows.length) return 0;
      // Register devices seen for the first time, so they show on the Devices screen.
      if (state.integrationId) {
        const unknown = [...new Map(rows.filter((r) => !r.deviceId && r.deviceSerial).map((r) => [r.deviceSerial!.toUpperCase(), r])).values()];
        for (const r of unknown) {
          const dev = await db.biometricDevice.upsert({
            where: { tenantId_serialNumber: { tenantId: r.tenantId, serialNumber: r.deviceSerial!.toUpperCase() } },
            create: { tenantId: r.tenantId, integrationId: state.integrationId, serialNumber: r.deviceSerial!.toUpperCase(), name: r.deviceName, status: "UNKNOWN", lastPunchAt: r.punchUtc },
            update: {},
            select: { id: true },
          });
          for (const x of rows) if (x.deviceSerial?.toUpperCase() === r.deviceSerial!.toUpperCase()) x.deviceId = dev.id;
        }
      }
      const res = await db.rawPunch.createMany({
        data: rows.map((r) => ({
          tenantId: r.tenantId, dedupeKey: r.dedupeKey, source: r.source, ebioCode: r.ebioCode, employeeId: r.employeeId,
          deviceSerial: r.deviceSerial, deviceId: r.deviceId, deviceName: r.deviceName, punchLocal: wallToDate(r.punchLocal),
          punchUtc: r.punchUtc, downloadLocal: r.downloadLocal ? wallToDate(r.downloadLocal) : null, direction: r.direction,
          deviceDirection: r.deviceDirection, workCode: r.workCode, verificationType: r.verificationType, gpsLat: r.gpsLat, gpsLng: r.gpsLng,
          ebioLogId: r.ebioLogId, isIllegal: r.isIllegal, flags: r.flags, payload: r.payload as Prisma.InputJsonValue, deliveryId: r.deliveryId,
        })),
        skipDuplicates: true,
      });
      return res.count;
    },
    async enqueueRecompute(jobs) {
      if (!jobs.length) return;
      const now = Date.now();
      for (const j of jobs) {
        const attendanceDate = dateOnly(j.attendanceDate);
        const existing = await db.attendanceRecomputeJob.findUnique({
          where: { tenantId_employeeId_attendanceDate: { tenantId: j.tenantId, employeeId: j.employeeId, attendanceDate } },
          select: { createdAt: true },
        });
        const cap = existing ? existing.createdAt.getTime() + RECOMPUTE_CAP_MS : Infinity;
        const notBefore = new Date(Math.min(now + RECOMPUTE_DEBOUNCE_MS, cap));
        await db.attendanceRecomputeJob.upsert({
          where: { tenantId_employeeId_attendanceDate: { tenantId: j.tenantId, employeeId: j.employeeId, attendanceDate } },
          create: { tenantId: j.tenantId, employeeId: j.employeeId, attendanceDate, reason: j.reason, notBefore },
          update: { reason: j.reason, notBefore },
        });
      }
    },
    async bumpDeviceLastPunch(updates) {
      for (const u of updates) {
        await db.biometricDevice.updateMany({ where: { id: u.deviceId, OR: [{ lastPunchAt: null }, { lastPunchAt: { lt: u.lastPunchAt } }] }, data: { lastPunchAt: u.lastPunchAt } });
      }
    },
    async insertWebhookDelivery(row) {
      await db.webhookDelivery.create({ data: deliveryData(row) });
    },
    async insertMobilePunchDetail() {
      // Phone punches are stored by src/lib/attendance/mobile-punch.ts, never through the engine intake.
      throw new Error("Mobile punches don't go through this store");
    },
    async insertOfflineSyncLog() {
      throw new Error("Mobile punches don't go through this store");
    },
  };
}

export function createIntakeStore(db: PrismaClient = prisma): IntakeStore & { state: { integrationId: string | null } } {
  const state = { integrationId: null as string | null };
  return {
    state,
    async findIntegrationByToken(pathToken) {
      const i = await db.biometricIntegration.findUnique({ where: { webhookPathToken: pathToken } });
      if (!i) return null;
      state.integrationId = i.id;
      return toIntegrationRow(i);
    },
    async listDevices(tenantId, integrationId) {
      state.integrationId = integrationId;
      const rows = await db.biometricDevice.findMany({ where: { tenantId, integrationId } });
      return rows.map((d) => ({
        id: d.id, tenantId: d.tenantId, integrationId: d.integrationId, serialNumber: d.serialNumber, name: d.name, timezone: d.timezone,
        isAttendanceDevice: d.isAttendanceDevice, lastPunchAt: d.lastPunchAt, lastPingAt: d.lastPingAt, status: d.status,
      }));
    },
    async findIdentities(tenantId, ebioCodes) {
      if (!ebioCodes.length) return [];
      const rows = await db.employeeBiometricIdentity.findMany({ where: { tenantId, ebioCode: { in: ebioCodes } } });
      return rows.map((r) => ({ id: r.id, tenantId: r.tenantId, employeeId: r.employeeId, ebioCode: r.ebioCode, validFrom: ymd(r.validFrom), validTo: r.validTo ? ymd(r.validTo) : null }));
    },
    async findOfflineSyncLog() {
      return null;
    },
    async transaction(fn) {
      return db.$transaction((tx) => fn(createIntakeTx(tx, state)), { timeout: 30_000 });
    },
    async insertWebhookDeliveryStandalone(row) {
      try {
        await db.webhookDelivery.create({ data: deliveryData(row) });
      } catch {
        /* must never throw upward */
      }
    },
  };
}
