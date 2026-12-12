/* eslint-disable */
// eBioServer SOAP error model and retry classification (attendance-integration.md Part A 3, Part B 2c).
// The manual only says "Result will be displayed as error or success": every pattern here is an ASSUMPTION
// until golden samples are captured from the live server (Part A 2.6), then replaced per server version.
/** Thrown by `unwrap` and by guards (validation, safety). Never carries the envelope or the password. */
export class EbioSoapError extends Error {
    constructor(message, method, kind, retryable = false, status) {
        super(message);
        this.name = "EbioSoapError";
        this.method = method;
        this.kind = kind;
        this.retryable = retryable;
        this.status = status;
    }
}
/** Value of an ok result, or throw an EbioSoapError carrying the failure kind. */
export function unwrap(r) {
    if (r.ok)
        return r.value;
    throw new EbioSoapError(r.message, r.method, r.kind, r.retryable, r.status);
}
export const DEFAULT_RESULT_PATTERNS = {
    success: /^\s*(success\w*|true|ok|done)\b/i,
    auth: /^\s*(login failed|invalid (user|username|password|credential)s?|unauthori[sz]ed|access denied|wrong (user|password)|authentication)\b/i,
    notFound: /^\s*(.{0,60}\b(not exists?|does not exist|doesn't exist|not found|no such)\b)/i,
    // Sketch 2c ERROR_RX widened with Part A 3's list (error, fail, invalid, exception, not exist, already).
    error: /^\s*(error|invalid|fail(ed|ure)?|exception|unauthori[sz]ed|access denied|login failed|wrong|already|not exist)\b/i,
    errorAnywhere: /\b(error|fail(ed|ure)?|invalid|exception|not exists?|already)\b/i,
};
/**
 * Classify a <MethodResult> string (Part A 3). Data methods: empty = no records = success; anything that is
 * not an error pattern is handed to the method's parser. Write methods: only a success pattern is success;
 * an unrecognised answer is UNPARSEABLE, never silently success.
 */
export function classifyResult(result, mode, p = DEFAULT_RESULT_PATTERNS) {
    const t = result.trim();
    const short = t.slice(0, 300);
    if (mode === "write" && p.success.test(t))
        return { ok: true };
    if (mode === "data" && /^\d/.test(t))
        return { ok: true }; // records start with an id, a date or a code
    if (t && p.auth.test(t))
        return { ok: false, kind: "AUTH", message: `eBioServer auth error: ${short}` };
    if (t && p.notFound.test(t))
        return { ok: false, kind: "NOT_FOUND", message: `eBioServer not found: ${short}` };
    if (t && (p.error.test(t) || (mode === "write" && p.errorAnywhere.test(t))))
        return { ok: false, kind: "RESULT_ERROR", message: `eBioServer error: ${short}` };
    if (mode === "write")
        return { ok: false, kind: "UNPARSEABLE", message: `Unrecognised write result: ${short}` };
    return { ok: true };
}
/**
 * Part A 3 retry table. Returns how many automatic retries this failure allows in-process (0 = none).
 * TRANSPORT and 502/503/504: reads and idempotent upserts, normal budget. 500 without fault: once.
 * SOAP fault: once if the faultstring mentions timeout or deadlock. Everything else: never.
 */
export function retryBudget(f, methodKind, normal) {
    if (methodKind === "command" || methodKind === "delete")
        return 0;
    switch (f.kind) {
        case "TRANSPORT": return normal;
        case "HTTP_STATUS":
            if (f.status === 502 || f.status === 503 || f.status === 504)
                return normal;
            if (f.status === 500)
                return Math.min(1, normal);
            return 0;
        case "SOAP_FAULT": return /timeout|timed out|deadlock/i.test(f.message) ? Math.min(1, normal) : 0;
        default: return 0;
    }
}
/** Whether a failure kind is retryable at all for this method kind (the `retryable` flag on results). */
export function isRetryable(f, methodKind) {
    return retryBudget(f, methodKind, 1) > 0;
}
/** Job-level backoff after consecutive failures (Part A 3): 30 s, 2 min, 10 min, 30 min, then hourly. */
export const JOB_RETRY_SCHEDULE_MS = [30000, 120000, 600000, 1800000, 3600000];
export function jobRetryDelayMs(consecutiveFailures) {
    if (consecutiveFailures <= 0)
        return 0;
    return JOB_RETRY_SCHEDULE_MS[Math.min(consecutiveFailures, JOB_RETRY_SCHEDULE_MS.length) - 1];
}
/** In-process backoff with full jitter between attempts of one call. */
export function backoffDelayMs(attempt, baseMs, maxMs, rnd = Math.random) {
    const cap = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
    return Math.round(cap / 2 + (rnd() * cap) / 2);
}
/** Part A 3: 5 consecutive failures open a circuit for that integration for 15 minutes. */
export const CIRCUIT_FAILURES = 5;
export const CIRCUIT_OPEN_MS = 15 * 60000;
/** Never log Password, photos or the webhook key (Part A 2.2, 3). */
export function redactEnvelope(xml) {
    return xml
        .replace(/(<Password>)[\s\S]*?(<\/Password>)/gi, "$1***$2")
        .replace(/(<EmployeePhoto>)[\s\S]*?(<\/EmployeePhoto>)/gi, "$1[photo]$2");
}
