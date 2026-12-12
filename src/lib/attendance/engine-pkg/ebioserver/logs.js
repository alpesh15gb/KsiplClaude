/* eslint-disable */
// Defensive parsers for eBioServer SOAP result strings (attendance-integration.md Part B 2d, Part A 2.3).
// ASSUMPTION (no real samples in the manual): `;` between records, `,` between fields. Extra commas belong to
// the device name. Bad records are collected, never thrown. Replace the assumptions with golden samples
// captured at setup (Part A 2.6 step 3).
import { parseLocal } from "../time.js";
/** Split a result into trimmed non-empty records (`;`, tolerating line breaks and `;;`). */
export function splitRecords(result) {
    return result.split(/;|\r?\n/).map((r) => r.trim()).filter(Boolean);
}
/**
 * GetDeviceLogsByLogId: DeviceLogId, LogDate, EmployeeCode, DeviceName, DeviceLocationName, Direction.
 * GetDeviceLogs: LogDate, EmployeeCode, DeviceName, DeviceLocationName, Direction.
 * GetDeviceIllegalLogs: LogDate, EmployeeCode, DeviceName, DeviceLocationName (no direction).
 * Output: IngestInput with deviceName set and no serial (the device is resolved by name, Part A 2.3).
 */
function parseLogRecords(result, shape) {
    const rows = [];
    const bad = [];
    const withId = shape === "byId";
    const tail = shape === "illegal" ? 1 : 2; // location (+ direction) after the device name
    const minFields = (withId ? 1 : 0) + 2 + 1 + tail;
    for (const rec of splitRecords(result)) {
        const f = rec.split(",").map((x) => x.trim());
        let i = 0;
        let logId;
        if (withId) {
            if (!/^\d+$/.test(f[0] ?? "")) {
                bad.push({ record: rec, reason: "log id is not a number" });
                continue;
            }
            logId = BigInt(f[0]);
            i = 1;
        }
        const badRow = (reason) => bad.push(logId === undefined ? { record: rec, reason } : { record: rec, reason, logId });
        if (f.length < minFields) {
            badRow(`expected at least ${minFields} fields, got ${f.length}`);
            continue;
        }
        const logDate = parseLocal(f[i] ?? "");
        if (!logDate) {
            badRow("unparseable log date");
            continue;
        }
        const employeeCode = f[i + 1];
        if (!employeeCode) {
            badRow("empty employee code");
            continue;
        }
        const end = f.length - tail;
        // Commas inside the device name: everything between the code and the tail fields (doc example "Main Gate, Silk").
        const deviceName = rec.split(",").slice(i + 2, end).join(",").trim();
        const locationName = f[end];
        const direction = shape === "illegal" ? undefined : f[f.length - 1]?.toUpperCase() || undefined;
        const raw = { record: rec, source: shape };
        if (logId !== undefined)
            raw.logId = logId.toString();
        if (shape === "illegal")
            raw.illegal = true;
        const row = { employeeCode, logDate, raw };
        if (deviceName)
            row.deviceName = deviceName;
        if (locationName)
            row.locationName = locationName;
        if (direction)
            row.direction = direction;
        if (logId !== undefined)
            row.ebioLogId = logId;
        rows.push(row);
    }
    return { rows, bad };
}
/** GetDeviceLogs (one date, one location or all). */
export const parseDeviceLogs = (result) => parseLogRecords(result, "daily");
/** GetDeviceLogsByLogId (log id first). */
export const parseDeviceLogsByLogId = (result) => parseLogRecords(result, "byId");
/** GetDeviceIllegalLogs: report only; rows carry raw.illegal = true and must be stored with isIllegal, never counted. */
export const parseDeviceIllegalLogs = (result) => parseLogRecords(result, "illegal");
/** Highest DeviceLogId among parsed rows and bad records that still had a numeric id. */
export function maxLogId(p) {
    let max = null;
    for (const id of [...p.rows.map((r) => r.ebioLogId), ...p.bad.map((b) => b.logId)]) {
        if (id === undefined)
            continue;
        const b = BigInt(id);
        if (max === null || b > max)
            max = b;
    }
    return max;
}
function punchItem(item, date) {
    const s = item.trim();
    if (!s)
        return null;
    const full = parseLocal(s);
    if (full)
        return { wall: full, exact: /\d{1,2}:\d{2}:\d{2}/.test(s) };
    const t = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!t)
        return null;
    const wall = parseLocal(`${date} ${t[1]}:${t[2]}:${t[3] ?? "00"}`);
    return wall ? { wall, exact: t[3] !== undefined } : null;
}
/**
 * ASSUMPTION (Part B 2f, verify live): `<firstIn>;<lastOut>;<p1>,<p2>,...`, items being times or datetimes.
 * `attendanceDate` (yyyy-MM-dd) dates bare times. Grammar is ambiguous (Part A 2.4 #15): parse defensively.
 */
export function parseEmployeePunchLogs(result, attendanceDate) {
    const out = { firstIn: null, lastOut: null, punches: [], displayOnly: [], bad: [] };
    const t = result.trim();
    if (!t)
        return out;
    const parts = t.split(";").map((x) => x.trim());
    const head = parts.length >= 3 ? parts.slice(0, 2) : parts.length === 2 && !parts[1].includes(",") ? parts : [];
    const rest = parts.slice(head.length).join(",");
    const fi = head[0] ? punchItem(head[0], attendanceDate) : null;
    const lo = head[1] ? punchItem(head[1], attendanceDate) : null;
    out.firstIn = fi?.wall ?? null;
    out.lastOut = lo?.wall ?? null;
    const seen = new Set();
    const add = (p) => {
        if (seen.has(p.wall))
            return;
        seen.add(p.wall);
        (p.exact ? out.punches : out.displayOnly).push(p.wall);
    };
    for (const item of rest.split(",").map((x) => x.trim()).filter(Boolean)) {
        const p = punchItem(item, attendanceDate);
        if (p)
            add(p);
        else
            out.bad.push({ record: item, reason: "unparseable punch time" });
    }
    // First-in / last-out are punches too when the list omits them.
    for (const p of [fi, lo])
        if (p)
            add(p);
    out.punches.sort();
    out.displayOnly.sort();
    return out;
}
/** Exact punches as IngestInput for source API_EMPLOYEE_DAY (no device, no direction known). */
export function employeePunchesToIngest(code, p, attendanceDate) {
    return p.punches.map((logDate) => ({ employeeCode: code, logDate, raw: { source: "employeePunchLogs", attendanceDate, logDate } }));
}
/**
 * Column order per server version (Part B 2g DEVICE_LIST_COLUMNS). ASSUMPTION until a real sample exists.
 * `deviceName` absorbs extra fields when a name contains commas.
 */
export const DEFAULT_DEVICE_LIST_COLUMNS = [
    "serialNumber", "deviceName", "locationCode", "direction", "deviceType", "timezone", "activationCode", "isAttendanceDevice",
];
const boolish = (s) => {
    if (s === undefined)
        return null;
    const v = s.trim().toLowerCase();
    if (["true", "1", "yes", "y"].includes(v))
        return true;
    if (["false", "0", "no", "n"].includes(v))
        return false;
    return null;
};
export function parseDeviceList(result, columns = DEFAULT_DEVICE_LIST_COLUMNS) {
    const devices = [];
    const bad = [];
    const nameIdx = columns.indexOf("deviceName");
    for (const rec of splitRecords(result)) {
        let f = rec.split(",").map((x) => x.trim());
        if (f.length < columns.length) {
            bad.push({ record: rec, reason: `expected ${columns.length} fields, got ${f.length}` });
            continue;
        }
        if (f.length > columns.length) {
            if (nameIdx < 0) {
                bad.push({ record: rec, reason: `expected ${columns.length} fields, got ${f.length}` });
                continue;
            }
            const extra = f.length - columns.length;
            const merged = rec.split(",").slice(nameIdx, nameIdx + extra + 1).join(",").trim();
            f = [...f.slice(0, nameIdx), merged, ...f.slice(nameIdx + extra + 1)];
        }
        const rawFields = {};
        columns.forEach((c, k) => { if (c !== "ignore")
            rawFields[c] = f[k]; });
        const serial = (rawFields.serialNumber ?? "").toUpperCase();
        if (!/^[A-Z0-9_-]{3,64}$/.test(serial)) {
            bad.push({ record: rec, reason: "missing or malformed serial number" });
            continue;
        }
        const v = (c) => (rawFields[c] ? rawFields[c] : null);
        devices.push({
            serialNumber: serial, name: v("deviceName"), locationCode: v("locationCode"), locationName: v("locationName"),
            direction: v("direction"), deviceType: v("deviceType"), timezone: v("timezone"), activationCode: v("activationCode"),
            isAttendanceDevice: boolish(rawFields.isAttendanceDevice),
            lastPing: rawFields.lastPing ? parseLocal(rawFields.lastPing) : null, rawFields,
        });
    }
    return { devices, bad };
}
// ---------- Small results ----------
/** GetDeviceLastPing: format UNKNOWN; finds the first date-time in the text. Null when none. */
export function parseLastPing(result) {
    const m = result.match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}(?::\d{2})?|\d{1,2}[-/]\d{1,2}[-/]\d{4}[ T]\d{1,2}:\d{2}(?::\d{2})?/);
    return m ? parseLocal(m[0]) : null;
}
/** GetEmployeeCodes: codes kept as exact strings (leading zeros matter, Part A 5.7), order kept, duplicates dropped. */
export function parseEmployeeCodes(result) {
    const seen = new Set();
    for (const c of result.split(/[;,\r\n]/).map((x) => x.trim()).filter(Boolean))
        seen.add(c);
    return [...seen];
}
/**
 * GetEmployeeDetails: code, name, card number, location code, role, verification type; delimiter and order
 * not documented (Part A 2.3). ASSUMPTION: `;` between fields if present, else `,`, in that order. Locations
 * may themselves be comma-separated, so with `,` delimiting only the first location is reliable.
 */
export function parseEmployeeDetails(result) {
    const t = result.trim();
    if (!t)
        return null;
    const f = (t.includes(";") ? t.split(";") : t.split(",")).map((x) => x.trim());
    if (!f[0])
        return null;
    const or = (s) => (s ? s : null);
    return {
        employeeCode: f[0], name: or(f[1]), cardNumber: or(f[2]),
        locationCodes: (f[3] ?? "").split(",").map((x) => x.trim()).filter(Boolean),
        role: or(f[4]), verificationType: or(f[5]), fields: f,
    };
}
