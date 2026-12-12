/* eslint-disable */
// Device health (attendance-integration.md Part B 2g, Part A 5.9; job `ebio.deviceHealth` every 5 min per integration).
// GetDeviceList mirrors devices and locations; GetDeviceLastPing per device. lastSeen = max(lastPingAt,
// lastPunchAt), so an odd ping format causes no false alerts. OFFLINE after 30 minutes with nothing.
// Transitions alert once: one offline push per outage (attendance devices during shift hours only), and
// "back online" only if the offline push was sent.
import { addDays, datePart, localToUtc, wallClockIn } from "../time.js";
import { emptyCursor } from "./poller.js";
import { nowOf, } from "./ports.js";
export const OFFLINE_AFTER_MIN = 30;
/** Pure: next health state of one device. */
export function evaluateDevice(d, lastPingAt, now, opts) {
    const ping = lastPingAt ?? d.lastPingAt;
    const seen = [ping, d.lastPunchAt].filter((x) => !!x).map((x) => x.getTime());
    const lastSeen = seen.length ? Math.max(...seen) : null;
    const limitMs = (opts.offlineAfterMin ?? OFFLINE_AFTER_MIN) * 60000;
    if (lastSeen === null) {
        // Never heard from: UNKNOWN, no alert (a device added in eBioServer but not yet installed).
        return { update: { deviceId: d.id, lastPingAt: ping, status: d.status === "RETIRED" ? "RETIRED" : "UNKNOWN",
                offlineSince: d.offlineSince, offlineAlertedAt: d.offlineAlertedAt }, transition: null, push: null };
    }
    if (now.getTime() - lastSeen > limitMs) {
        const offlineSince = d.offlineSince ?? new Date(lastSeen);
        const shouldPush = d.isAttendanceDevice && opts.inShift && !d.offlineAlertedAt;
        return {
            update: { deviceId: d.id, lastPingAt: ping, status: "OFFLINE", offlineSince, offlineAlertedAt: shouldPush ? now : d.offlineAlertedAt },
            transition: d.status === "OFFLINE" ? null : "went_offline",
            push: shouldPush ? "offline" : null,
        };
    }
    const wasOffline = d.status === "OFFLINE" || d.offlineSince !== null;
    return {
        update: { deviceId: d.id, lastPingAt: ping, status: "ONLINE", offlineSince: null, offlineAlertedAt: null },
        transition: wasOffline ? "came_online" : null,
        push: wasOffline && d.offlineAlertedAt ? "online" : null,
    };
}
/** IST dates an outage touches, from offlineSince to `until` inclusive (for DEVICE_OFFLINE_DAY exceptions). */
export function offlineDates(offlineSince, until, tz = "Asia/Kolkata") {
    const from = datePart(wallClockIn(offlineSince, tz)), to = datePart(wallClockIn(until, tz));
    const out = [];
    for (let d = from; d <= to && out.length < 62; d = addDays(d, 1))
        out.push(d);
    return out;
}
export function deviceOfflineDays(devices, updates, now) {
    const byId = new Map(devices.map((d) => [d.id, d]));
    const out = [];
    for (const u of updates) {
        const d = byId.get(u.deviceId);
        if (!d || u.status !== "OFFLINE" || !u.offlineSince || !d.isAttendanceDevice)
            continue;
        for (const date of offlineDates(u.offlineSince, now, d.timezone ?? "Asia/Kolkata"))
            out.push({ type: "DEVICE_OFFLINE_DAY", tenantId: d.tenantId, integrationId: d.integrationId, deviceId: d.id,
                serialNumber: d.serialNumber, locationCode: d.locationCode ?? null, branchId: d.branchId ?? null, date, offlineSince: u.offlineSince });
    }
    return out;
}
/** Locations carried by GetDeviceList (Part A 5.2 import), deduplicated by code. */
export function locationsFromDeviceList(tenantId, integrationId, devices) {
    const m = new Map();
    for (const d of devices)
        if (d.locationCode && !m.has(d.locationCode))
            m.set(d.locationCode, { tenantId, integrationId, code: d.locationCode, description: d.locationName });
    return [...m.values()];
}
/** Part B 2g deviceHealth(integrationId). */
export async function deviceHealth(deps, integ, opts = {}) {
    const now = nowOf(deps);
    const tenantId = integ.tenantId;
    const client = await deps.client(integ);
    const res = { integrationId: integ.id,
        deviceList: { ok: false, devices: 0, unparsed: 0, created: 0, updated: 0, moved: 0 },
        pinged: 0, pingFailures: 0, online: 0, offline: 0, unknown: 0, transitions: [], offlineDays: [] };
    const listed = new Map();
    // 1. Device and location mirror.
    if (!opts.skipDeviceList) {
        const ck = { tenantId, integrationId: integ.id, locationCode: null, kind: "device_list" };
        const cur = { ...((await deps.store.getCursor(ck)) ?? emptyCursor(ck)), lastRunAt: now };
        const r = await client.getDeviceList("");
        if (r.ok) {
            const { devices, bad } = r.value;
            for (const d of devices)
                listed.set(d.serialNumber, d);
            await deps.store.upsertLocations(locationsFromDeviceList(tenantId, integ.id, devices));
            const up = await deps.store.upsertDevices(tenantId, integ.id, devices);
            for (const mv of up.moved)
                await deps.store.raiseAlert({ tenantId, integrationId: integ.id, at: now, type: "ebio.device.moved", severity: "info",
                    details: { serial: mv.serial, fromIntegrationId: mv.fromIntegrationId, toIntegrationId: integ.id } });
            res.deviceList = { ok: true, devices: devices.length, unparsed: bad.length, created: up.created.length, updated: up.updated.length, moved: up.moved.length };
            await deps.store.saveCursor({ ...cur, lastSuccessAt: now, lastError: null, consecutiveFailures: 0 });
            await deps.store.appendRunLog({ tenantId, integrationId: integ.id, kind: "device_list", params: {}, startedAt: now,
                finishedAt: nowOf(deps), outcome: bad.length ? "PARTIAL" : "OK", error: null,
                stats: { ...res.deviceList, unparsedRecords: bad.slice(0, 20).map((b) => b.record) } });
        }
        else {
            res.deviceList.error = `${r.kind}: ${r.message}`;
            await deps.store.saveCursor({ ...cur, lastError: res.deviceList.error.slice(0, 500), consecutiveFailures: cur.consecutiveFailures + 1 });
            deps.log?.("ebio.devicelist.failed", { tenantId, integrationId: integ.id, error: res.deviceList.error });
        }
    }
    // 2. Pings (the client's semaphore keeps at most 2 in flight per eBioServer).
    const devices = (await deps.store.listDevices(tenantId, integ.id)).filter((d) => d.status !== "RETIRED");
    const pings = await Promise.all(devices.map(async (d) => {
        const tz = d.timezone ?? integ.deviceTimezone;
        const fromList = listed.get(d.serialNumber.toUpperCase())?.lastPing;
        if (fromList)
            return localToUtc(fromList, tz);
        try {
            const r = await client.getDeviceLastPing(d.serialNumber);
            res.pinged++;
            if (!r.ok) {
                res.pingFailures++;
                deps.log?.("ebio.ping.failed", { tenantId, integrationId: integ.id, serial: d.serialNumber, kind: r.kind });
                return null;
            }
            return r.value ? localToUtc(r.value, tz) : null;
        }
        catch (e) {
            res.pingFailures++;
            deps.log?.("ebio.ping.failed", { tenantId, integrationId: integ.id, serial: d.serialNumber, error: String(e) });
            return null;
        }
    }));
    // 3. Evaluate, persist, alert.
    const updates = [];
    for (let i = 0; i < devices.length; i++) {
        const d = devices[i];
        const inShift = opts.withinShiftHours ? await opts.withinShiftHours(d, now) : true;
        const ev = evaluateDevice(d, pings[i], now, { offlineAfterMin: opts.offlineAfterMin, inShift });
        updates.push(ev.update);
        const st = ev.update.status;
        if (st === "ONLINE")
            res.online++;
        else if (st === "OFFLINE")
            res.offline++;
        else
            res.unknown++;
        if (ev.transition)
            res.transitions.push({ serialNumber: d.serialNumber, transition: ev.transition, pushed: !!ev.push });
        if (ev.push)
            await deps.store.raiseAlert({ tenantId, integrationId: integ.id, at: now,
                type: ev.push === "offline" ? "ebio.device.offline" : "ebio.device.online", severity: ev.push === "offline" ? "warning" : "info",
                details: { serial: d.serialNumber, name: d.name, locationCode: d.locationCode ?? null, branchId: d.branchId ?? null,
                    offlineSince: ev.update.offlineSince ?? d.offlineSince } });
    }
    await deps.store.updateDeviceHealth(tenantId, updates);
    res.offlineDays = deviceOfflineDays(devices, updates, now);
    const pk = { tenantId, integrationId: integ.id, locationCode: null, kind: "device_ping" };
    const pcur = (await deps.store.getCursor(pk)) ?? emptyCursor(pk);
    const allFailed = res.pinged > 0 && res.pingFailures === res.pinged;
    await deps.store.saveCursor(allFailed
        ? { ...pcur, lastRunAt: now, lastError: "all pings failed", consecutiveFailures: pcur.consecutiveFailures + 1 }
        : { ...pcur, lastRunAt: now, lastSuccessAt: now, lastError: null, consecutiveFailures: 0 });
    await deps.store.appendRunLog({ tenantId, integrationId: integ.id, kind: "device_ping", params: {}, startedAt: now, finishedAt: nowOf(deps),
        outcome: allFailed ? "FAILED" : res.pingFailures ? "PARTIAL" : "OK", error: allFailed ? "all pings failed" : null,
        stats: { pinged: res.pinged, pingFailures: res.pingFailures, online: res.online, offline: res.offline, unknown: res.unknown,
            transitions: res.transitions.length } });
    return res;
}
