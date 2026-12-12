/* eslint-disable */
// Method allowlist and safety policy for eBioServer calls (attendance-integration.md Part A 2.3, 4, 5.2, 5.7).
// The client can only call methods listed here. Methods marked "Never" (DeviceCommand_ClearLogs) are absent,
// so no UI, script or job can reach them.
import { isVerificationValue } from "./glossary.js";
import { EbioSoapError } from "./errors.js";
import { wallClockIn } from "../time.js";
const read = (fields, timeout = "normal") => ({ fields, kind: "read", confirm: "none", result: "data", timeout });
const upsert = (fields) => ({ fields, kind: "upsert", confirm: "none", result: "write", timeout: "normal" });
const danger = (kind, fields, confirm = "confirm") => ({ fields, kind, confirm, result: "write", timeout: "normal", targetField: fields[0] });
const EMP_BASE = ["EmployeeCode", "EmployeeName", "EmployeeLocation", "EmployeeRole", "EmployeeVerificationType"];
/** Part A 2.3 table, minus the "Never" row. SOAPAction names, not the manual's titles (2.4 #2). */
export const METHOD_SPECS = {
    // Reads
    GetDeviceLogs: read(["Location", "LogDate"], "logs"),
    GetDeviceLogsByLogId: read(["Location", "LogId", "LogCount"], "logs"),
    GetDeviceIllegalLogs: read(["Location", "LogDate"], "logs"),
    GetEmployeePunchLogs: read(["EmployeeCode", "AttendanceDate"]),
    GetDeviceList: read(["Location"]),
    GetDeviceLastPing: read(["DeviceSerialNumber"]),
    GetEmployeeDetails: read(["EmployeeCode"]),
    GetEmployeeCodes: read([]), // 2.4 #1: manual sample is a copy of GetEmployeeDetails; WSDL decides
    // Idempotent upserts (normal HRMS flow, through the outbox)
    UpdateEmployee: upsert(EMP_BASE),
    UpdateEmployeewithExpiryDates: upsert([...EMP_BASE, "EmployeeExpiryFrom", "EmployeeExpiryTo"]),
    UpdateEmployeeEx: upsert([...EMP_BASE, "EmployeeExpiryFrom", "EmployeeExpiryTo", "EmployeeCardNumber", "GroupId", "EmployeePhoto"]),
    UpdateEmployeePhoto: upsert(["EmployeeCode", "EmployeePhoto"]),
    UpdateLocation: upsert(["LocationCode", "LocationDescription"]),
    // Admin-only (Part A 4)
    UpdateDevice: {
        ...danger("upsert", ["DeviceSerialNumber", "DeviceName", "DeviceDiretion", "DeviceType", "TimeZone",
            "DeviceActivationCode", "Location", "IsAttendanceDevice"]),
    },
    DeleteEmployee: danger("delete", ["EmployeeCode"]),
    DeleteLocation: danger("delete", ["LocationCode"]),
    DeleteDevice: danger("delete", ["DeviceSerialNumber"]),
    DeviceCommand_Reboot: danger("command", ["DeviceSerialNumber"]),
    DeviceCommand_ResetOPStamp: danger("command", ["DeviceSerialNumber"]),
    DeviceCommand_ResetTransactionStamp: danger("command", ["DeviceSerialNumber"]),
    DeviceCommand_ChangeWebServerAddress: danger("command", ["DeviceSerialNumber", "WebServerAddress"], "double"),
    DeviceCommand_ChangeWebServerPort: danger("command", ["DeviceSerialNumber", "WebServerPort"], "double"),
};
/** Part A 4: never in the client, never in the connector agent. Listed only so guards can name them. */
export const NEVER_METHODS = new Set(["DeviceCommand_ClearLogs"]);
export function isAllowedMethod(m) {
    return Object.prototype.hasOwnProperty.call(METHOD_SPECS, m) && !NEVER_METHODS.has(m);
}
/** Throws SAFETY unless `confirm` satisfies the method's confirmation level. */
export function assertConfirmed(method, target, confirm, value) {
    const spec = METHOD_SPECS[method];
    if (spec.confirm === "none")
        return confirm;
    const fail = (msg) => { throw new EbioSoapError(msg, method, "SAFETY"); };
    if (!confirm)
        return fail(`${method} is admin-only: an explicit confirm { actorUserId, reason } is required`);
    if (!confirm.actorUserId?.trim())
        fail(`${method}: confirm.actorUserId is required`);
    if (!confirm.reason?.trim() || confirm.reason.trim().length < 5)
        fail(`${method}: a typed reason (5+ chars) is required`);
    if (confirm.typedTarget !== undefined && confirm.typedTarget.trim() !== target)
        fail(`${method}: typed target does not match ${target}`);
    if (spec.confirm === "double") {
        if (confirm.typedTarget === undefined)
            fail(`${method}: double confirmation needs the target typed`);
        if (value === undefined || confirm.valueRepeat?.trim() !== value)
            fail(`${method}: the new value must be typed twice and match`);
        if (confirm.reauthenticated !== true)
            fail(`${method}: double confirmation needs the admin to re-enter their password`);
        if (confirm.secondApproverUserId && confirm.secondApproverUserId === confirm.actorUserId)
            fail(`${method}: the second approver must be a different admin`);
    }
    return confirm;
}
/**
 * DeviceCommand_ResetTransactionStamp (Part A 4): only 22:00 to 05:00 device local time, at most once per
 * device per 24 h. Webhook health and queue depth checks are the caller's (they need the database).
 */
export function checkResetTransactionWindow(now, deviceTimezone, lastSentAt) {
    const hour = Number(wallClockIn(now, deviceTimezone).slice(11, 13));
    if (!(hour >= 22 || hour < 5))
        return { allowed: false, reason: "Reset transaction stamp is allowed only 22:00 to 05:00 device time" };
    if (lastSentAt && now.getTime() - lastSentAt.getTime() < 24 * 3600000)
        return { allowed: false, reason: "Reset transaction stamp was already sent to this device in the last 24 hours" };
    return { allowed: true };
}
// ---------- Write-value validation (Part A 2.3 parsing notes, 5.2, 5.3, 5.7) ----------
const fail = (method, msg) => { throw new EbioSoapError(msg, method, "VALIDATION"); };
/** Employee code: exact string, letters and digits only (never converted to a number). */
export function validateEmployeeCode(code, method = "validate") {
    if (!/^[A-Za-z0-9]{1,24}$/.test(code))
        fail(method, `Employee code must be 1-24 letters or digits, got ${JSON.stringify(code)}`);
    return code;
}
/** Location code: 2 to 10 upper-case letters and digits, no `,` or `;` (EmployeeLocation is comma-separated). */
export function validateLocationCode(code, method = "validate") {
    if (!/^[A-Z0-9]{2,10}$/.test(code))
        fail(method, `Location code must be 2-10 upper-case letters or digits, got ${JSON.stringify(code)}`);
    return code;
}
/** One code or several (transfer overlap "OLD,NEW", 5.4) -> the comma-separated element value. */
export function employeeLocationValue(codes, method = "validate") {
    const list = (typeof codes === "string" ? codes.split(",") : [...codes]).map((c) => c.trim()).filter(Boolean);
    if (!list.length)
        fail(method, "EmployeeLocation needs at least one location code");
    return list.map((c) => validateLocationCode(c, method)).join(",");
}
/** Display name -> device name: trimmed, `,` and `;` removed, whitespace collapsed, at most 24 chars (5.3). */
export function sanitizeEmployeeName(name, maxLen = 24) {
    return name.replace(/[,;]/g, " ").replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, maxLen).trim();
}
/** Free text we push (location description, device name) must not carry the record separators. */
export function assertNoSeparators(value, field, method = "validate") {
    if (/[,;]/.test(value))
        fail(method, `${field} must not contain "," or ";"`);
    return value;
}
export function validateVerificationType(v, method = "validate") {
    if (v == null)
        return "";
    if (!isVerificationValue(v))
        fail(method, `Verification type ${v} is not a glossary value (0-29 or 200)`);
    return String(v);
}
export function validatePort(port, method = "validate") {
    const s = String(port).trim();
    if (!/^\d{1,5}$/.test(s) || Number(s) < 1 || Number(s) > 65535)
        fail(method, `Port must be 1-65535, got ${s}`);
    return String(Number(s));
}
export function validateServerAddress(addr, method = "validate") {
    const s = addr.trim();
    if (!s || /\s/.test(s) || s.length > 255)
        fail(method, "Web server address must be a host, IP or URL without spaces");
    return s;
}
