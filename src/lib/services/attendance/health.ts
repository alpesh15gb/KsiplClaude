// Connection health (run every 10 minutes by the jobs route): relays that stopped calling in and devices that
// stopped sending punches or answering pings become HR alerts; a device that comes back clears its alert.
import "server-only";
import { prisma } from "@/lib/db";
import { raiseAlert } from "./alerts";

const RELAY_SILENT_MS = 15 * 60_000;
const DEVICE_SILENT_MS = 2 * 60 * 60_000;

export async function checkConnectionHealth(tenantId: string, now = new Date()) {
  const relays = await prisma.attendanceRelay.findMany({ where: { tenantId, isActive: true } });
  for (const r of relays) {
    const silent = !r.lastSeenAt || now.getTime() - r.lastSeenAt.getTime() > RELAY_SILENT_MS;
    if (silent) {
      await raiseAlert(tenantId, {
        kind: "RELAY_SILENT",
        title: `Relay ${r.relayId} has stopped calling in`,
        message: r.lastSeenAt
          ? `The on-site relay last called in at ${r.lastSeenAt.toISOString()}. Punches wait on the eBioServer computer until it is back; check that the computer is on and has internet.`
          : "The on-site relay has never called in. Install it on the eBioServer computer with the relay id and secret shown when you registered it.",
        details: { relayId: r.relayId },
      });
    }
  }
  // Devices: silent for 2 hours between 07:00 and 22:00 IST counts as offline.
  const istHour = new Date(now.getTime() + 330 * 60_000).getUTCHours();
  if (istHour < 7 || istHour >= 22) return;
  const devices = await prisma.biometricDevice.findMany({ where: { tenantId, status: { not: "RETIRED" }, isAttendanceDevice: true } });
  for (const d of devices) {
    const last = Math.max(d.lastPunchAt?.getTime() ?? 0, d.lastPingAt?.getTime() ?? 0);
    const silent = !last || now.getTime() - last > DEVICE_SILENT_MS;
    if (silent && d.status !== "OFFLINE") {
      await prisma.biometricDevice.update({ where: { id: d.id }, data: { status: "OFFLINE", offlineSince: d.offlineSince ?? now, offlineAlertedAt: now } });
      await raiseAlert(tenantId, {
        kind: "DEVICE_OFFLINE",
        title: `${d.name ?? d.serialNumber} looks offline`,
        message: "No punches or pings from this machine for over 2 hours. People's punches may be waiting on the machine; check its power and network.",
        details: { deviceId: d.id, serialNumber: d.serialNumber },
      });
    } else if (!silent && d.status === "OFFLINE") {
      await prisma.biometricDevice.update({ where: { id: d.id }, data: { status: "ONLINE", offlineSince: null } });
      await prisma.attendanceAlert.updateMany({
        where: { tenantId, kind: "DEVICE_OFFLINE", resolvedAt: null, title: `${d.name ?? d.serialNumber} looks offline` },
        data: { resolvedAt: now, resolution: "Machine is sending again" },
      });
    }
  }
}
