/* eslint-disable */
// The one insert path for every punch source (webhook, SOAP pollers, manual import, mobile).
// Design: attendance-integration.md Part B 1.3 steps 3-5, 1.4, 1.5, 1.6 and sketch 2b, ported onto the IntakeStore port.
import { addDays, datePart, localToUtc, wallToDate } from "../time.js";
import { parseGps } from "../ebioserver/codec.js";
import { dedupeKey, mobileDedupeKey } from "./dedupe.js";
const FUTURE_TOLERANCE_MS = 5 * 60000; // Part B 1.3 step 3
const SKEW_TOLERANCE_MS = 2 * 60000; // LogDate > DownloadDate + 2 min
const MIN_YEAR = 2015;
const DEFAULT_TZ = "Asia/Kolkata";
const norm = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
/** Device lookup scoped to one integration: serial first, else a device name unique within the integration (API rows). */
export function deviceResolver(devices) {
    const bySerial = new Map(devices.map((d) => [d.serialNumber.trim().toUpperCase(), d]));
    const byName = new Map(); // duplicate names are ambiguous (null)
    for (const d of devices) {
        if (!d.name)
            continue;
        const k = norm(d.name);
        byName.set(k, byName.has(k) ? null : d);
    }
    return (serial, name) => serial ? bySerial.get(serial.trim().toUpperCase())
        : name ? byName.get(norm(name)) ?? undefined
            : undefined;
}
/**
 * Insert-only intake (spec 14.1). An existing dedupeKey is a duplicate and nothing is written; first wins within a
 * batch. New mapped rows that are not LOCKED_PERIOD / FUTURE_TIME / CLOCK_SKEW (MOBILE CLOCK_SKEW does not exclude)
 * enqueue recompute for the punch date and the day before. inTx runs inside the same transaction (delivery audit,
 * MobilePunchDetail, OfflineSyncLog).
 */
export async function ingestPunches(store, ctx, recs, inTx) {
    const { tenantId, integration: integ, source } = ctx;
    const mobile = source === "MOBILE";
    if (mobile && integ)
        throw new Error("MOBILE punches carry no integration");
    if (!mobile && (!integ || integ.tenantId !== tenantId))
        throw new Error("biometric sources need their own tenant's integration");
    const now = (ctx.now ?? new Date()).getTime();
    const stats = { received: recs.length, inserted: 0, duplicates: 0, unmapped: 0 };
    if (!recs.length) {
        await store.transaction(async (tx) => { await inTx?.(tx, stats); });
        return { ...stats, insertedRows: [], recompute: [] };
    }
    const devices = integ ? await store.listDevices(tenantId, integ.id) : [];
    const findDevice = deviceResolver(devices.filter((d) => d.tenantId === tenantId && d.integrationId === integ?.id));
    const codes = mobile ? [] : [...new Set(recs.flatMap((r) => (r.employeeCode ? [r.employeeCode] : [])))];
    const identities = codes.length
        ? (await store.findIdentities(tenantId, codes)).filter((i) => i.tenantId === tenantId) : [];
    const rows = recs.map((r) => {
        if (mobile ? !r.employeeId || !r.clientMutationId : !r.employeeCode)
            throw new Error(`incomplete ${source} record`);
        const flags = new Set(r.extraFlags ?? []);
        const dev = mobile ? undefined : findDevice(r.serialNumber, r.deviceName);
        if (!mobile && !dev && source !== "API_EMPLOYEE_DAY")
            flags.add("UNKNOWN_DEVICE");
        if (dev && !dev.isAttendanceDevice)
            flags.add("NON_ATTENDANCE_DEVICE");
        const punchUtc = mobile
            ? r.punchUtc ?? localToUtc(r.logDate, DEFAULT_TZ)
            : localToUtc(r.logDate, dev?.timezone || integ?.deviceTimezone || DEFAULT_TZ);
        if (!mobile) {
            if (punchUtc.getTime() > now + FUTURE_TOLERANCE_MS)
                flags.add("FUTURE_TIME");
            const local = wallToDate(r.logDate);
            if (local.getUTCFullYear() < MIN_YEAR ||
                (r.downloadDate && local.getTime() > wallToDate(r.downloadDate).getTime() + SKEW_TOLERANCE_MS))
                flags.add("CLOCK_SKEW");
        }
        const pd = datePart(r.logDate);
        const employeeId = mobile ? r.employeeId : identities.find((i) => i.ebioCode === r.employeeCode &&
            i.validFrom <= pd && (!i.validTo || i.validTo >= pd))?.employeeId ?? null; // intake-time snapshot only
        if (!employeeId) {
            flags.add("UNMAPPED_EMPLOYEE");
            stats.unmapped++;
        }
        const gps = parseGps(r.gps);
        return {
            tenantId,
            dedupeKey: mobile ? mobileDedupeKey(tenantId, r.clientMutationId) : dedupeKey(tenantId, r.employeeCode, r.logDate),
            source,
            ebioCode: mobile ? null : r.employeeCode,
            employeeId,
            deviceSerial: mobile ? null : dev?.serialNumber ?? r.serialNumber ?? null,
            deviceId: dev?.id ?? null,
            deviceName: mobile ? null : r.deviceName ?? dev?.name ?? null,
            punchLocal: r.logDate,
            punchUtc,
            downloadLocal: r.downloadDate ?? null,
            direction: r.direction ?? null,
            deviceDirection: r.deviceDirection ?? null,
            workCode: r.workCode ?? null,
            verificationType: r.verificationType ?? null,
            gpsLat: gps?.lat ?? null,
            gpsLng: gps?.lng ?? null,
            ebioLogId: r.ebioLogId === undefined || r.ebioLogId === null ? null : BigInt(r.ebioLogId),
            isIllegal: false,
            flags: [...flags],
            payload: r.raw ?? {},
            deliveryId: ctx.deliveryId,
        };
    });
    const byKey = new Map();
    for (const r of rows)
        if (!byKey.has(r.dedupeKey))
            byKey.set(r.dedupeKey, r); // first wins within a batch
    let fresh = [];
    let recompute = [];
    await store.transaction(async (tx) => {
        const stored = await tx.existingDedupeKeys(tenantId, [...byKey.keys()]);
        fresh = [...byKey.values()].filter((r) => !stored.has(r.dedupeKey)).map((r) => ({ ...r, flags: [...r.flags] }));
        const mapped = fresh.filter((r) => r.employeeId); // locked periods: flag, notify, no job
        const pairs = uniqBy(mapped.map((r) => ({ employeeId: r.employeeId, date: datePart(r.punchLocal) })), (p) => `${p.employeeId}|${p.date}`);
        const locked = pairs.length ? await tx.lockedDays(tenantId, pairs) : new Set();
        for (const r of mapped)
            if (locked.has(`${r.employeeId}|${datePart(r.punchLocal)}`))
                r.flags.push("LOCKED_PERIOD");
        stats.inserted = fresh.length ? await tx.insertRawPunches(fresh) : 0; // ON CONFLICT DO NOTHING
        stats.duplicates = rows.length - stats.inserted;
        const jobs = new Map();
        for (const r of mapped) {
            if (r.flags.includes("LOCKED_PERIOD") || r.flags.includes("FUTURE_TIME"))
                continue;
            if (!mobile && r.flags.includes("CLOCK_SKEW"))
                continue; // MOBILE skew is shown, not excluded (1.6)
            const d = datePart(r.punchLocal);
            for (const date of [d, addDays(d, -1)]) { // a 05:50 punch may close last night's shift
                const k = `${r.employeeId}|${date}`;
                if (!jobs.has(k))
                    jobs.set(k, { tenantId, employeeId: r.employeeId, attendanceDate: date, reason: "punch" });
            }
        }
        recompute = [...jobs.values()];
        if (recompute.length)
            await tx.enqueueRecompute(recompute);
        const latest = new Map(); // lastPunchAt = greatest(lastPunchAt, punchUtc)
        for (const r of fresh)
            if (r.deviceId)
                latest.set(r.deviceId, Math.max(latest.get(r.deviceId) ?? 0, r.punchUtc.getTime()));
        const bumps = [...latest].filter(([id, t]) => t > (devices.find((d) => d.id === id)?.lastPunchAt?.getTime() ?? 0))
            .map(([deviceId, t]) => ({ deviceId, lastPunchAt: new Date(t) }));
        if (bumps.length)
            await tx.bumpDeviceLastPunch(bumps);
        await inTx?.(tx, stats);
    });
    const lockedRows = fresh.filter((r) => r.flags.includes("LOCKED_PERIOD"));
    if (stats.inserted && lockedRows.length && ctx.notifyHr) {
        await ctx.notifyHr(tenantId, "ebio.punch_in_locked_period", {
            count: lockedRows.length,
            days: uniqBy(lockedRows.map((r) => ({ employeeId: r.employeeId, date: datePart(r.punchLocal) })), (x) => `${x.employeeId}|${x.date}`),
        }).catch(() => undefined);
    }
    return { ...stats, insertedRows: fresh, recompute };
}
function uniqBy(xs, key) {
    const m = new Map();
    for (const x of xs)
        if (!m.has(key(x)))
            m.set(key(x), x);
    return [...m.values()];
}
