/* eslint-disable */
// Relay -> cloud protocol (attendance-integration.md Part A 6.2 option (c), 6.3 "The agent").
// The on-prem relay agent sits on the eBioServer LAN and talks to the HRMS cloud over HTTPS only. Every message is
// one JSON envelope signed with a per-relay secret: HMAC-SHA256 over `${timestamp}.${nonce}.${rawBody}`, 5-minute
// clock window, nonce replay rejection, constant-time compare, and current + previous secret accepted (rotation).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
export const RELAY_PROTOCOL_VERSION = 1;
/** Header names (HTTP headers are case-insensitive; these are the canonical spellings). */
export const RELAY_HEADERS = {
    relayId: "X-Relay-Id",
    timestamp: "X-Relay-Timestamp",
    nonce: "X-Relay-Nonce",
    signature: "X-Relay-Signature",
};
/** Accepted clock difference between relay and cloud. */
export const RELAY_CLOCK_WINDOW_MS = 5 * 60000;
/** How long a nonce is remembered: anything older falls outside the clock window anyway. */
export const RELAY_NONCE_TTL_MS = 2 * RELAY_CLOCK_WINDOW_MS + 60000;
export const RELAY_KINDS = ["webhook", "punches", "devices", "pings", "heartbeat"];
export const RELAY_PUNCH_SOURCES = ["API_CURSOR", "API_DAILY", "API_EMPLOYEE_DAY"];
// ---------- signing ----------
/** The exact string that is signed. */
export const relaySigningString = (timestamp, nonce, rawBody) => `${timestamp}.${nonce}.${rawBody}`;
/** Hex HMAC-SHA256 of the signing string. Pure. */
export function signRelayBody(secret, timestamp, nonce, rawBody) {
    if (!secret)
        throw new Error("relay secret is empty");
    return createHmac("sha256", secret).update(relaySigningString(timestamp, nonce, rawBody), "utf8").digest("hex");
}
/** A fresh random nonce (24 bytes, base64url). */
export const newRelayNonce = () => randomBytes(24).toString("base64url");
/** Headers for one request: timestamp in whole unix seconds, a fresh nonce unless given. */
export function relayAuthHeaders(input) {
    const timestamp = String(Math.floor(input.now.getTime() / 1000));
    const nonce = input.nonce ?? newRelayNonce();
    return {
        [RELAY_HEADERS.relayId]: input.relayId,
        [RELAY_HEADERS.timestamp]: timestamp,
        [RELAY_HEADERS.nonce]: nonce,
        [RELAY_HEADERS.signature]: signRelayBody(input.secret, timestamp, nonce, input.rawBody),
    };
}
function header(h, name) {
    if (typeof h.get === "function")
        return h.get(name);
    const rec = h;
    const k = Object.keys(rec).find((x) => x.toLowerCase() === name.toLowerCase());
    const v = k === undefined ? undefined : rec[k];
    return v === undefined ? null : Array.isArray(v) ? v[0] ?? null : v;
}
const RELAY_ID_RX = /^[A-Za-z0-9_.:-]{1,64}$/;
const NONCE_RX = /^[A-Za-z0-9_-]{16,128}$/;
const SIG_RX = /^[0-9a-f]{64}$/;
/** Reads and shape-checks the four headers; null when any is missing or malformed. */
export function readRelayAuthHeaders(h) {
    const relayId = header(h, RELAY_HEADERS.relayId)?.trim() ?? "";
    const timestamp = header(h, RELAY_HEADERS.timestamp)?.trim() ?? "";
    const nonce = header(h, RELAY_HEADERS.nonce)?.trim() ?? "";
    const signature = header(h, RELAY_HEADERS.signature)?.trim().toLowerCase() ?? "";
    if (!RELAY_ID_RX.test(relayId) || !/^\d{1,12}$/.test(timestamp) || !NONCE_RX.test(nonce) || !SIG_RX.test(signature))
        return null;
    return { relayId, timestamp, nonce, signature };
}
/**
 * Pure check of the clock window and the HMAC against each accepted secret (current first, then previous).
 * Every secret is compared (constant time, no early exit), so timing does not reveal which one matched.
 * Does NOT check the nonce: verifyRelayRequest adds that with a NonceStore.
 */
export function verifyRelaySignature(input) {
    const h = readRelayAuthHeaders(input.headers);
    if (!h)
        return { ok: false, reason: "missing_headers" };
    const secrets = input.secrets.filter((s) => !!s);
    if (!secrets.length)
        return { ok: false, reason: "no_secret" };
    const ts = Number(h.timestamp);
    if (Math.abs(input.now.getTime() - ts * 1000) > (input.windowMs ?? RELAY_CLOCK_WINDOW_MS))
        return { ok: false, reason: "expired" };
    const given = Buffer.from(h.signature, "hex");
    let match = -1;
    secrets.forEach((s, i) => {
        const want = Buffer.from(signRelayBody(s, h.timestamp, h.nonce, input.rawBody), "hex");
        if (timingSafeEqual(want, given) && match < 0)
            match = i;
    });
    if (match < 0)
        return { ok: false, reason: "bad_signature" };
    return { ok: true, relayId: h.relayId, nonce: h.nonce, timestamp: ts, secretIndex: match };
}
/** In-memory nonce store (one process). A multi-instance cloud uses a shared one (unique row or Redis SET NX). */
export function createMemoryNonceStore(now = () => new Date()) {
    const seen = new Map();
    return {
        async claim(relayId, nonce, expiresAt) {
            const t = now().getTime();
            if (seen.size > 10000)
                for (const [k, exp] of seen)
                    if (exp <= t)
                        seen.delete(k);
            const k = `${relayId}|${nonce}`;
            const exp = seen.get(k);
            if (exp !== undefined && exp > t)
                return false;
            seen.set(k, expiresAt.getTime());
            return true;
        },
        size: () => seen.size,
    };
}
/** Signature, clock window and nonce replay. The nonce is claimed only after the signature is valid. */
export async function verifyRelayRequest(input) {
    const v = verifyRelaySignature(input);
    if (!v.ok)
        return v;
    const fresh = await input.nonceStore.claim(v.relayId, v.nonce, new Date(input.now.getTime() + RELAY_NONCE_TTL_MS));
    return fresh ? v : { ok: false, reason: "replayed" };
}
// ---------- envelopes ----------
/** SHA-256 of a raw body (idempotency check on (relayId, seq)). */
export const relayBodyHash = (rawBody) => createHash("sha256").update(rawBody, "utf8").digest("hex");
/** Shape check of a parsed envelope; returns an error string or the typed envelope. */
export function parseRelayEnvelope(rawBody) {
    let v;
    try {
        v = JSON.parse(rawBody);
    }
    catch {
        return { error: "envelope is not JSON" };
    }
    if (!v || typeof v !== "object" || Array.isArray(v))
        return { error: "envelope is not an object" };
    const e = v;
    if (typeof e.relayId !== "string" || !RELAY_ID_RX.test(e.relayId))
        return { error: "bad relayId" };
    if (typeof e.integrationId !== "string" || !e.integrationId)
        return { error: "bad integrationId" };
    if (typeof e.seq !== "number" || !Number.isSafeInteger(e.seq) || e.seq < 0)
        return { error: "bad seq" };
    if (typeof e.kind !== "string" || !RELAY_KINDS.includes(e.kind))
        return { error: "bad kind" };
    if (e.kind !== "heartbeat" && e.seq === 0)
        return { error: "seq 0 is reserved for heartbeats" };
    if (typeof e.sentAt !== "string" || Number.isNaN(Date.parse(e.sentAt)))
        return { error: "bad sentAt" };
    if (!e.body || typeof e.body !== "object")
        return { error: "missing body" };
    return e;
}
/** IngestInput -> wire record (relay side). */
export function toRelayPunchRecord(r) {
    const { ebioLogId, punchUtc: _u, employeeId: _e, clientMutationId: _c, extraFlags: _f, ...rest } = r;
    return ebioLogId === undefined || ebioLogId === null ? rest : { ...rest, ebioLogId: String(ebioLogId) };
}
const STR_FIELDS = ["logDate", "downloadDate", "deviceName", "serialNumber", "direction", "deviceDirection", "workCode",
    "verificationType", "gps", "locationName", "employeeCode"];
/**
 * Wire record -> IngestInput (cloud side). Only known string fields are copied, so a relay can never set
 * employeeId, extraFlags or punchUtc. Returns an error string for a record that cannot be ingested.
 */
export function fromRelayPunchRecord(w) {
    if (!w || typeof w !== "object" || Array.isArray(w))
        return { error: "record is not an object" };
    const o = w;
    const out = {};
    for (const k of STR_FIELDS) {
        const v = o[k];
        if (v === undefined || v === null)
            continue;
        if (typeof v !== "string")
            return { error: `${k} is not a string` };
        out[k] = v;
    }
    if (typeof out.employeeCode !== "string" || !out.employeeCode)
        return { error: "missing employeeCode" };
    if (typeof out.logDate !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(out.logDate))
        return { error: "bad logDate" };
    if (o.ebioLogId !== undefined && o.ebioLogId !== null) {
        if (typeof o.ebioLogId !== "string" || !/^\d{1,19}$/.test(o.ebioLogId))
            return { error: "bad ebioLogId" };
        out.ebioLogId = BigInt(o.ebioLogId);
    }
    out.raw = o.raw && typeof o.raw === "object" && !Array.isArray(o.raw) ? o.raw : {};
    return out;
}
