// Prisma implementation of the engine's RelayCloudStore (on-site relay agent → cloud), plus the device-list and
// ping sinks the relay reports through.
import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { wallToDate, type RelayCloudStore, type RelayCallbackContext, type RelayDevicesBody, type RelayPingsBody } from "@/lib/attendance/engine-pkg/index.js";
import { toIntegrationRow } from "./intake-store";

export function createRelayStore(db: PrismaClient = prisma): RelayCloudStore {
  return {
    async findRelay(relayId) {
      const r = await db.attendanceRelay.findUnique({ where: { relayId } });
      if (!r) return null;
      return { relayId: r.relayId, tenantId: r.tenantId, integrationId: r.integrationId, isActive: r.isActive, secretEnc: r.secretEnc, previousSecretEnc: r.previousSecretEnc, previousSecretExpiresAt: r.previousSecretExpiresAt };
    },
    async findIntegration(tenantId, integrationId) {
      const i = await db.biometricIntegration.findFirst({ where: { id: integrationId, tenantId } });
      return i ? { ...toIntegrationRow(i), backfillFrom: i.backfillFrom ? i.backfillFrom.toISOString().slice(0, 10) : null } : null;
    },
    async getAck(relayId, seq) {
      const a = await db.attendanceRelayAck.findUnique({ where: { relayId_seq: { relayId, seq } } });
      return a ? { bodyHash: a.bodyHash, ack: a.ack as never } : null;
    },
    async saveAck(relayId, seq, bodyHash, ack) {
      const r = await db.attendanceRelay.findUnique({ where: { relayId }, select: { tenantId: true } });
      await db.attendanceRelayAck.upsert({
        where: { relayId_seq: { relayId, seq } },
        create: { tenantId: r?.tenantId ?? "", relayId, seq, bodyHash, ack: ack as unknown as Prisma.InputJsonValue },
        update: {},
      });
    },
    async recordHeartbeat(relayId, at, body) {
      await db.attendanceRelay.update({ where: { relayId }, data: { lastSeenAt: at, lastHeartbeat: body as unknown as Prisma.InputJsonValue } });
    },
  };
}

/** Device list from the relay: create or refresh BiometricDevice rows (never flips HR's attendance switch). */
export async function onRelayDevices(ctx: RelayCallbackContext, body: RelayDevicesBody, db: PrismaClient = prisma) {
  for (const d of body.devices) {
    const serialNumber = d.serialNumber.toUpperCase();
    await db.attendanceRelay.updateMany({ where: { relayId: ctx.relayId }, data: { lastSeenAt: ctx.receivedAt } });
    let locationId: string | null = null;
    if (d.locationCode) {
      const loc = await db.biometricLocation.upsert({
        where: { tenantId_integrationId_code: { tenantId: ctx.tenantId, integrationId: ctx.integrationId, code: d.locationCode } },
        create: { tenantId: ctx.tenantId, integrationId: ctx.integrationId, code: d.locationCode, description: d.locationName, syncedAt: ctx.receivedAt },
        update: { description: d.locationName ?? undefined, syncedAt: ctx.receivedAt },
      });
      locationId = loc.id;
    }
    await db.biometricDevice.upsert({
      where: { tenantId_serialNumber: { tenantId: ctx.tenantId, serialNumber } },
      create: { tenantId: ctx.tenantId, integrationId: ctx.integrationId, serialNumber, name: d.name, locationId, direction: d.direction, deviceType: d.deviceType, timezone: d.timezone, isAttendanceDevice: d.isAttendanceDevice ?? true, lastPingAt: d.lastPing ? wallToDate(d.lastPing) : null, status: "UNKNOWN" },
      update: { name: d.name ?? undefined, locationId: locationId ?? undefined, direction: d.direction ?? undefined, deviceType: d.deviceType ?? undefined, timezone: d.timezone ?? undefined },
    });
  }
}

/** Last-ping results: a device that answered is online; one that didn't is marked offline from now. */
export async function onRelayPings(ctx: RelayCallbackContext, body: RelayPingsBody, db: PrismaClient = prisma) {
  for (const p of body.pings) {
    const serialNumber = p.serialNumber.toUpperCase();
    const dev = await db.biometricDevice.findUnique({ where: { tenantId_serialNumber: { tenantId: ctx.tenantId, serialNumber } } });
    if (!dev) continue;
    // lastPing is eBioServer wall clock (IST): convert to an instant.
    const lastPingAt = p.lastPing ? new Date(wallToDate(p.lastPing).getTime() - 330 * 60_000) : dev.lastPingAt;
    const fresh = !!lastPingAt && ctx.receivedAt.getTime() - lastPingAt.getTime() < 30 * 60_000;
    await db.biometricDevice.update({
      where: { id: dev.id },
      data: { lastPingAt, status: fresh ? "ONLINE" : "OFFLINE", offlineSince: fresh ? null : dev.offlineSince ?? ctx.receivedAt },
    });
  }
}
