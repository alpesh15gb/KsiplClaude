/* eslint-disable */
// Minimal SOAP 1.1 client for eBioServer's Webservice.asmx (attendance-integration.md Part B 2c, Part A 2-4).
// Global fetch only. Credentials come from a config object the caller fills from env or decrypted secrets;
// none are hard-coded. Envelopes (they carry the password) are never logged or put in errors.
import { DEFAULT_RESULT_PATTERNS, EbioSoapError, backoffDelayMs, classifyResult, retryBudget, } from "./errors.js";
import { METHOD_SPECS, NEVER_METHODS, assertConfirmed, assertNoSeparators, checkResetTransactionWindow, employeeLocationValue, isAllowedMethod, sanitizeEmployeeName, validateEmployeeCode, validateLocationCode, validatePort, validateServerAddress, validateVerificationType, } from "./safety.js";
import { parseDeviceIllegalLogs, parseDeviceList, parseDeviceLogs, parseDeviceLogsByLogId, parseEmployeeCodes, parseEmployeeDetails, parseEmployeePunchLogs, parseLastPing, } from "./logs.js";
// ---------- XML ----------
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
/** Escape every value (`& < > " '`); employee names contain `&` and apostrophes (Part A 2.1). */
export function xmlEscape(s) {
    return s.replace(/[&<>"']/g, (c) => ESC[c]);
}
const NAMED = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
export function xmlUnescape(s) {
    return s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
        const l = e.toLowerCase();
        if (NAMED[l])
            return NAMED[l];
        const cp = l.startsWith("#x") ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
        return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    });
}
const METHOD_RX = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const SOAP_NS = "http://tempuri.org/";
export const soapAction = (method) => `"${SOAP_NS}${method}"`;
/** SOAP 1.1 envelope (Part A 2.1 template), elements in the given order, values escaped. */
export function buildEnvelope(method, elements) {
    if (!METHOD_RX.test(method))
        throw new EbioSoapError("bad method name", "invalid", "VALIDATION");
    const body = elements.map(([k, v]) => {
        if (!METHOD_RX.test(k))
            throw new EbioSoapError(`bad element name ${k}`, method, "VALIDATION");
        return `<${k}>${xmlEscape(v)}</${k}>`;
    }).join("");
    return `<?xml version="1.0" encoding="utf-8"?>` +
        `<soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" ` +
        `xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method} xmlns="${SOAP_NS}">${body}</${method}>` +
        `</soap:Body></soap:Envelope>`;
}
/** Text of <{method}Result>, unescaped; "" for a self-closing element; null when absent. */
export function extractResult(xml, method) {
    const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${method}Result(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${method}Result>)`));
    if (!m)
        return null;
    const inner = (m[1] ?? "").replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1");
    return xmlUnescape(inner).trim();
}
export function extractFault(xml) {
    if (!/<(?:[\w.-]+:)?Fault[\s>]/.test(xml))
        return null;
    const pick = (tag) => xml.match(new RegExp(`<(?:[\\w.-]+:)?${tag}[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}>`, "i"))?.[1];
    return { code: xmlUnescape(pick("faultcode") ?? "").trim(), message: xmlUnescape(pick("faultstring") ?? "").trim().slice(0, 300) };
}
/** "yyyy-MM-dd" -> the integration's probed API date format (BiometricIntegration.apiDateFormat, Part A 5.10). */
export function formatApiDate(isoDate, fmt = "yyyy-MM-dd") {
    const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m)
        throw new EbioSoapError(`date must be yyyy-MM-dd, got ${isoDate}`, "formatApiDate", "VALIDATION");
    const [, y, mo, d] = m;
    switch (fmt) {
        case "yyyy-MM-dd": return `${y}-${mo}-${d}`;
        case "dd/MM/yyyy": return `${d}/${mo}/${y}`;
        case "MM/dd/yyyy": return `${mo}/${d}/${y}`;
        case "dd-MM-yyyy": return `${d}-${mo}-${y}`;
        case "yyyy/MM/dd": return `${y}/${mo}/${d}`;
        default: throw new EbioSoapError(`unsupported apiDateFormat ${fmt}`, "formatApiDate", "VALIDATION");
    }
}
// ---------- Concurrency ----------
/** Counting semaphore: at most `max` SOAP calls in flight per eBioServer (Part B 3: 2). */
export class Semaphore {
    constructor(max) {
        this.max = max;
        this.active = 0;
        this.waiters = [];
        if (!(max >= 1))
            throw new Error("semaphore max must be >= 1");
    }
    get inFlight() { return this.active; }
    get waiting() { return this.waiters.length; }
    async acquire() {
        if (this.active >= this.max)
            await new Promise((r) => this.waiters.push(r));
        else
            this.active++;
        let released = false;
        return () => {
            if (released)
                return;
            released = true;
            const next = this.waiters.shift();
            if (next)
                next(); // hand the slot over directly
            else
                this.active--;
        };
    }
    async run(fn) {
        const release = await this.acquire();
        try {
            return await fn();
        }
        finally {
            release();
        }
    }
}
const SEMAPHORES = new Map();
/** Shared semaphore per integration, so every client of one eBioServer shares the limit in this process. */
export function semaphoreFor(key, max = 2) {
    let s = SEMAPHORES.get(key);
    if (!s || s.max !== max) {
        s = new Semaphore(max);
        SEMAPHORES.set(key, s);
    }
    return s;
}
/** Config from a BiometricIntegration row; the password is decrypted by the caller's secret store. */
export async function ebioConfigFromIntegration(integ, decrypt, extra = {}) {
    if (!integ.baseUrl || !integ.apiUserName || !integ.apiPasswordEnc)
        throw new EbioSoapError("integration has no SOAP base URL or credentials", "config", "VALIDATION");
    return { baseUrl: integ.baseUrl, userName: integ.apiUserName, password: await decrypt(integ.apiPasswordEnc),
        integrationId: integ.id, apiDateFormat: integ.apiDateFormat, ...extra };
}
/** Config from environment variables EBIO_BASE_URL, EBIO_API_USER, EBIO_API_PASSWORD (scripts, connector agent). */
export function ebioConfigFromEnv(env = process.env, extra = {}) {
    const baseUrl = env.EBIO_BASE_URL, userName = env.EBIO_API_USER, password = env.EBIO_API_PASSWORD;
    if (!baseUrl || !userName || !password)
        throw new EbioSoapError("EBIO_BASE_URL, EBIO_API_USER and EBIO_API_PASSWORD must be set", "config", "VALIDATION");
    return { baseUrl, userName, password, apiDateFormat: env.EBIO_API_DATE_FORMAT, ...extra };
}
function isPrivateHost(host) {
    const h = host.replace(/^\[|\]$/g, "").toLowerCase();
    if (h === "localhost" || h === "::1" || h.endsWith(".local") || h.endsWith(".lan"))
        return true;
    const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
    if (!m)
        return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));
export class EbioClient {
    constructor(cfg) {
        let url;
        try {
            url = new URL(cfg.baseUrl);
        }
        catch {
            throw new EbioSoapError("baseUrl is not a URL", "config", "VALIDATION");
        }
        if (url.protocol !== "https:" && url.protocol !== "http:")
            throw new EbioSoapError("baseUrl must be http(s)", "config", "VALIDATION");
        if (url.protocol === "http:" && !cfg.allowInsecureHttp && !isPrivateHost(url.hostname))
            throw new EbioSoapError("plain http to a public host is not allowed: the password travels in the body (Part A 6.2)", "config", "VALIDATION");
        if (url.username || url.password)
            throw new EbioSoapError("baseUrl must not embed credentials", "config", "VALIDATION");
        this.cfg = cfg;
        this.integrationId = cfg.integrationId ?? null;
        const max = cfg.maxInFlight ?? 2;
        this.sem = cfg.semaphore ?? semaphoreFor(cfg.integrationId ?? url.origin + url.pathname, max);
        this.patterns = cfg.patterns ?? DEFAULT_RESULT_PATTERNS;
        this.doFetch = cfg.fetch ?? globalThis.fetch.bind(globalThis);
        this.sleep = cfg.sleep ?? sleepReal;
        this.now = cfg.now ?? (() => new Date());
    }
    /** The semaphore this client uses (tests and the connector agent's status page). */
    get semaphore() { return this.sem; }
    /**
     * Call one allowlisted method. Fields are sent in the spec's order; missing ones as empty elements
     * (Part A 2.1). Admin-only methods need `opts.confirm` and an `onAudit` sink. Never throws for expected
     * failures (returns `ok: false`); throws EbioSoapError for VALIDATION and SAFETY.
     */
    async call(method, fields = {}, opts = {}) {
        if (NEVER_METHODS.has(method))
            throw new EbioSoapError(`${method} is never allowed (Part A 4)`, method, "SAFETY");
        if (!isAllowedMethod(method))
            throw new EbioSoapError(`${method} is not in the method allowlist`, method, "SAFETY");
        const spec = METHOD_SPECS[method];
        for (const k of Object.keys(fields))
            if (!spec.fields.includes(k))
                throw new EbioSoapError(`${method} has no element ${k}`, method, "VALIDATION");
        const str = (v) => (v == null ? "" : String(v));
        const elements = [
            ["UserName", this.cfg.userName], ["Password", this.cfg.password], ...spec.fields.map((k) => [k, str(fields[k])]),
        ];
        if (spec.confirm === "none")
            return this.send(method, spec, elements);
        const target = spec.targetField ? str(fields[spec.targetField]) : "";
        const confirm = assertConfirmed(method, target, opts.confirm, opts.value);
        if (!this.cfg.onAudit)
            throw new EbioSoapError(`${method} is admin-only and needs an onAudit sink`, method, "SAFETY");
        const base = { method, integrationId: this.integrationId, target, actorUserId: confirm.actorUserId.trim(),
            reason: confirm.reason.trim(), ...(confirm.secondApproverUserId ? { secondApproverUserId: confirm.secondApproverUserId } : {}) };
        await this.cfg.onAudit({ ...base, phase: "requested", at: this.now() });
        const res = await this.send(method, spec, elements);
        await this.cfg.onAudit({ ...base, phase: "completed", at: this.now(), outcome: res.ok ? "OK" : res.kind,
            ...(res.ok ? {} : { message: res.message }) });
        return res;
    }
    async send(method, spec, elements) {
        const envelope = buildEnvelope(method, elements);
        const timeoutMs = spec.timeout === "logs" ? this.cfg.logTimeoutMs ?? 120000 : this.cfg.timeoutMs ?? 30000;
        const attempts = Math.max(1, this.cfg.retry?.attempts ?? 3);
        let retries = 0;
        for (let attempt = 1;; attempt++) {
            const res = await this.sem.run(() => this.once(method, spec, envelope, timeoutMs, attempt));
            if (res.ok)
                return res;
            const budget = retryBudget(res, spec.kind, attempts - 1);
            if (retries >= budget)
                return res;
            retries++;
            await this.sleep(backoffDelayMs(retries, this.cfg.retry?.baseDelayMs ?? 1000, this.cfg.retry?.maxDelayMs ?? 10000));
        }
    }
    async once(method, spec, envelope, timeoutMs, attempt) {
        const started = Date.now();
        const ctl = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
        const log = (outcome, status, bytes = 0) => this.cfg.onLog?.({ integrationId: this.integrationId, method, attempt, status, ms: Date.now() - started, bytes, outcome });
        const fail = (kind, message, extra = {}) => {
            const f = { kind, message, status: extra.status };
            log(kind, extra.status, extra.raw?.length ?? 0);
            return { ok: false, method, kind, message, retryable: retryBudget(f, spec.kind, 1) > 0, ...extra };
        };
        let status;
        let text;
        try {
            const res = await this.doFetch(this.cfg.baseUrl, {
                method: "POST", body: envelope, signal: ctl.signal,
                headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: soapAction(method) },
            });
            status = res.status;
            text = await res.text();
        }
        catch (e) {
            const err = e;
            return fail("TRANSPORT", timedOut ? `timeout after ${timeoutMs} ms` : `network: ${err?.cause?.code ?? err?.name ?? "error"}`, timedOut ? { timeout: true } : {});
        }
        finally {
            clearTimeout(timer);
        }
        const fault = extractFault(text);
        if (fault)
            return fail("SOAP_FAULT", `SOAP fault ${fault.code}: ${fault.message}`, { status });
        if (status < 200 || status >= 300)
            return fail("HTTP_STATUS", `HTTP ${status}`, { status });
        const result = extractResult(text, method);
        if (result === null)
            return fail("UNPARSEABLE", "no Result element in the response", { status });
        const c = classifyResult(result, spec.result, this.patterns);
        if (!c.ok)
            return fail(c.kind, c.message, { status, raw: result.slice(0, 2000) });
        log("OK", status, text.length);
        return { ok: true, method, raw: result, value: result };
    }
    // ---------- helpers ----------
    date(iso) { return formatApiDate(iso, this.cfg.apiDateFormat ?? "yyyy-MM-dd"); }
    optDate(iso, method) {
        if (!iso)
            return "";
        if (!this.cfg.dateFormatConfirmed)
            throw new EbioSoapError(`${method}: API date format not confirmed for this integration (Part A 5.10)`, method, "VALIDATION");
        return this.date(iso);
    }
    static map(r, fn) {
        if (!r.ok)
            return r;
        const v = fn(r.value);
        if (v && typeof v === "object" && "unparseable" in v)
            return { ok: false, method: r.method, kind: "UNPARSEABLE", retryable: false, message: v.unparseable, raw: r.raw.slice(0, 2000) };
        return { ok: true, method: r.method, raw: r.raw, value: v };
    }
    // ---------- reads ----------
    /** GetDeviceLogs: all punches of one date for a location ("" = all). Part B 2f. */
    async getDeviceLogs(isoDate, location = "") {
        return EbioClient.map(await this.call("GetDeviceLogs", { Location: location, LogDate: this.date(isoDate) }), parseDeviceLogs);
    }
    /** GetDeviceLogsByLogId: punches from a log id, paged (Part B 2e; LogCount 500 until a limit is known). */
    async getDeviceLogsByLogId(logId, logCount = 500, location = "") {
        return EbioClient.map(await this.call("GetDeviceLogsByLogId", { Location: location, LogId: String(logId), LogCount: logCount }), parseDeviceLogsByLogId);
    }
    /** GetDeviceIllegalLogs: rejected attempts, report only (raw.illegal = true). */
    async getDeviceIllegalLogs(isoDate, location = "") {
        return EbioClient.map(await this.call("GetDeviceIllegalLogs", { Location: location, LogDate: this.date(isoDate) }), parseDeviceIllegalLogs);
    }
    /** GetEmployeePunchLogs: one employee, one date (regularisation screen refresh, API_EMPLOYEE_DAY). */
    async getEmployeePunchLogs(code, isoDate) {
        validateEmployeeCode(code, "GetEmployeePunchLogs");
        return EbioClient.map(await this.call("GetEmployeePunchLogs", { EmployeeCode: code, AttendanceDate: this.date(isoDate) }), (s) => parseEmployeePunchLogs(s, isoDate));
    }
    async getDeviceList(location = "", columns) {
        return EbioClient.map(await this.call("GetDeviceList", { Location: location }), (s) => parseDeviceList(s, columns));
    }
    /** GetDeviceLastPing: server-local wall clock (canonical) or null when the result is empty. */
    async getDeviceLastPing(serial) {
        return EbioClient.map(await this.call("GetDeviceLastPing", { DeviceSerialNumber: serial }), (s) => {
            if (!s.trim())
                return null;
            return parseLastPing(s) ?? { unparseable: `GetDeviceLastPing: no date-time in result` };
        });
    }
    /** GetEmployeeDetails: NOT_FOUND is a valid answer here (drift report), returned as ok with null. */
    async getEmployeeDetails(code) {
        validateEmployeeCode(code, "GetEmployeeDetails");
        const r = await this.call("GetEmployeeDetails", { EmployeeCode: code });
        if (!r.ok && r.kind === "NOT_FOUND")
            return { ok: true, method: r.method, raw: r.raw ?? "", value: null };
        return EbioClient.map(r, parseEmployeeDetails);
    }
    async getEmployeeCodes() {
        return EbioClient.map(await this.call("GetEmployeeCodes"), parseEmployeeCodes);
    }
    // ---------- normal writes (outbox, Part A 5) ----------
    /** Fallback only when a server build lacks UpdateEmployeeEx (Part A 2.3 #1). */
    async updateEmployee(e) {
        return this.call("UpdateEmployee", this.empBase("UpdateEmployee", e));
    }
    /** Full current state, never a partial payload (Part A 2.4 #19, 5.3, 5.4). */
    async updateEmployeeEx(e) {
        const m = "UpdateEmployeeEx";
        return this.call(m, {
            ...this.empBase(m, e),
            EmployeeExpiryFrom: this.optDate(e.expiryFrom, m), EmployeeExpiryTo: this.optDate(e.expiryTo, m),
            EmployeeCardNumber: e.cardNumber == null ? "" : assertNoSeparators(String(e.cardNumber), "EmployeeCardNumber", m),
            GroupId: e.groupId ?? "", EmployeePhoto: e.photoBase64 ?? "",
        });
    }
    /** Separation and extensions: full name, location, role and verification type plus the expiry window (5.5). */
    async updateEmployeeWithExpiryDates(e) {
        const m = "UpdateEmployeewithExpiryDates";
        return this.call(m, { ...this.empBase(m, e), EmployeeExpiryFrom: this.optDate(e.expiryFrom, m), EmployeeExpiryTo: this.optDate(e.expiryTo, m) });
    }
    async updateEmployeePhoto(code, photoBase64) {
        const m = "UpdateEmployeePhoto";
        if (!/^[A-Za-z0-9+/=\r\n]+$/.test(photoBase64))
            throw new EbioSoapError("photo must be base64", m, "VALIDATION");
        return this.call(m, { EmployeeCode: validateEmployeeCode(code, m), EmployeePhoto: photoBase64 });
    }
    /** Branch created or renamed (5.2). Separators in the branch name are replaced by spaces. */
    async updateLocation(code, description) {
        const m = "UpdateLocation";
        return this.call(m, { LocationCode: validateLocationCode(code, m), LocationDescription: sanitizeEmployeeName(description, 100) });
    }
    empBase(m, e) {
        const name = sanitizeEmployeeName(e.name);
        if (!name)
            throw new EbioSoapError("employee name is empty after sanitising", m, "VALIDATION");
        return {
            EmployeeCode: validateEmployeeCode(e.code, m), EmployeeName: name,
            EmployeeLocation: employeeLocationValue(e.locations, m), EmployeeRole: e.role ?? "",
            EmployeeVerificationType: validateVerificationType(e.verificationType, m),
        };
    }
    // ---------- admin-only (Part A 4): confirm + audit, no automatic retry ----------
    /** Read-modify-write: fields not edited are sent back exactly as read from GetDeviceList (Part A 4). */
    async updateDevice(current, edits, confirm) {
        const m = "UpdateDevice";
        const raw = current.rawFields;
        const activation = edits.activationCode ?? raw.activationCode;
        if (activation === undefined)
            throw new EbioSoapError("UpdateDevice needs the current DeviceActivationCode; refusing to send a blank", m, "SAFETY");
        const pick = (k, col) => {
            const v = edits[k];
            if (v === undefined) {
                const r = raw[col];
                if (r === undefined)
                    throw new EbioSoapError(`UpdateDevice: current ${col} unknown; read it with GetDeviceList first`, m, "SAFETY");
                return r;
            }
            return typeof v === "boolean" ? (v ? "true" : "false") : String(v);
        };
        const name = pick("name", "deviceName");
        if (edits.name !== undefined)
            assertNoSeparators(name, "DeviceName", m);
        const location = pick("locationCode", "locationCode");
        if (edits.locationCode !== undefined)
            validateLocationCode(location, m);
        return this.call(m, {
            DeviceSerialNumber: current.serialNumber, DeviceName: name, DeviceDiretion: pick("direction", "direction"),
            DeviceType: pick("deviceType", "deviceType"), TimeZone: pick("timezone", "timezone"), DeviceActivationCode: activation,
            Location: location, IsAttendanceDevice: pick("isAttendanceDevice", "isAttendanceDevice"),
        }, { confirm });
    }
    /** Leavers use expiry dates; this is for the reviewed purge batch only (5.5). */
    deleteEmployee(code, confirm) {
        return this.call("DeleteEmployee", { EmployeeCode: validateEmployeeCode(code, "DeleteEmployee") }, { confirm });
    }
    deleteLocation(code, confirm) {
        return this.call("DeleteLocation", { LocationCode: code }, { confirm });
    }
    deleteDevice(serial, confirm) {
        return this.call("DeleteDevice", { DeviceSerialNumber: serial }, { confirm });
    }
    reboot(serial, confirm) {
        return this.call("DeviceCommand_Reboot", { DeviceSerialNumber: serial }, { confirm });
    }
    resetOpStamp(serial, confirm) {
        return this.call("DeviceCommand_ResetOPStamp", { DeviceSerialNumber: serial }, { confirm });
    }
    /** Only 22:00-05:00 device time, once per device per 24 h (Part A 4). */
    async resetTransactionStamp(serial, confirm, window = {}) {
        const m = "DeviceCommand_ResetTransactionStamp";
        const w = checkResetTransactionWindow(this.now(), window.timezone ?? "Asia/Kolkata", window.lastSentAt);
        if (!w.allowed)
            throw new EbioSoapError(w.reason, m, "SAFETY");
        return this.call(m, { DeviceSerialNumber: serial }, { confirm });
    }
    /** Double confirmation: target typed, address typed twice, re-authenticated (Part A 4). */
    changeWebServerAddress(serial, address, confirm) {
        const m = "DeviceCommand_ChangeWebServerAddress";
        const v = validateServerAddress(address, m);
        return this.call(m, { DeviceSerialNumber: serial, WebServerAddress: v }, { confirm, value: v });
    }
    /** Manual title "ChangeWebPortNumber"; SOAPAction and element are DeviceCommand_ChangeWebServerPort (2.4 #2). */
    changeWebPortNumber(serial, port, confirm) {
        const m = "DeviceCommand_ChangeWebServerPort";
        const v = validatePort(port, m);
        return this.call(m, { DeviceSerialNumber: serial, WebServerPort: v }, { confirm, value: v });
    }
}
/** Convenience: one client per integration. */
export const createEbioClient = (cfg) => new EbioClient(cfg);
