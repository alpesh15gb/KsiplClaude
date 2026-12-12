/* eslint-disable */
import type { IngestInput } from "../types.js";
import type { DeviceListEntry } from "../ebioserver/logs.js";
export declare const RELAY_PROTOCOL_VERSION = 1;
/** Header names (HTTP headers are case-insensitive; these are the canonical spellings). */
export declare const RELAY_HEADERS: {
    readonly relayId: "X-Relay-Id";
    readonly timestamp: "X-Relay-Timestamp";
    readonly nonce: "X-Relay-Nonce";
    readonly signature: "X-Relay-Signature";
};
/** Accepted clock difference between relay and cloud. */
export declare const RELAY_CLOCK_WINDOW_MS: number;
/** How long a nonce is remembered: anything older falls outside the clock window anyway. */
export declare const RELAY_NONCE_TTL_MS: number;
export type RelayKind = "webhook" | "punches" | "devices" | "pings" | "heartbeat";
export declare const RELAY_KINDS: readonly RelayKind[];
/** The sources a relay may report for SOAP-pulled punches (never WEBHOOK, MOBILE or MANUAL_IMPORT). */
export type RelayPunchSource = "API_CURSOR" | "API_DAILY" | "API_EMPLOYEE_DAY";
export declare const RELAY_PUNCH_SOURCES: readonly RelayPunchSource[];
/** One message from a relay. `seq` is per relay, strictly increasing (heartbeats carry 0 and are not spooled). */
export interface RelayEnvelope<B = unknown> {
    relayId: string;
    integrationId: string;
    seq: number;
    kind: RelayKind;
    sentAt: string;
    body: B;
}
/** kind "webhook": the eBioServer webhook body exactly as received on the LAN (bytes, base64). Decrypted in the cloud. */
export interface RelayWebhookBody {
    rawBodyBase64: string;
    receivedAt: string;
    remoteIp: string | null;
    contentType: string | null;
}
/** IngestInput on the wire: ebioLogId as a decimal string (JSON has no bigint); mobile-only fields never travel. */
export type RelayPunchRecord = Omit<IngestInput, "ebioLogId" | "punchUtc" | "employeeId" | "clientMutationId" | "extraFlags"> & {
    ebioLogId?: string;
};
/** kind "punches": records parsed by the relay from SOAP results. */
export interface RelayPunchesBody {
    source: RelayPunchSource;
    records: RelayPunchRecord[];
    /** API_CURSOR: highest DeviceLogId in this batch (the relay's cursor moves to it once this item is acknowledged). */
    cursorAfter?: string;
    /** API_DAILY: the date and location reconciled. */
    date?: string;
    location?: string;
    /** Records the relay could not parse (counted, kept in the relay log). */
    unparseable?: number;
}
/** kind "devices": GetDeviceList as parsed by the relay. */
export interface RelayDevicesBody {
    devices: DeviceListEntry[];
    unparsed: number;
}
/** kind "pings": GetDeviceLastPing per device, server-local wall clocks (canonical) or null. */
export interface RelayPingsBody {
    pings: Array<{
        serialNumber: string;
        lastPing: string | null;
        ok: boolean;
        error?: string;
    }>;
}
/** kind "heartbeat": relay liveness and backlog (Part A 6.3: heartbeat every minute, reports its version). */
export interface RelayHeartbeatBody {
    version: string;
    startedAt: string;
    spoolCount: number;
    spoolBytes: number;
    oldestPendingAt: string | null;
    pollCursor: string | null;
    lastSoapOkAt: string | null;
    lastSoapError: string | null;
    lastForwardOkAt: string | null;
    lastForwardError: string | null;
}
/** Cloud answer. The relay drops a spooled item only on `ok: true`. */
export interface RelayAck {
    ok: boolean;
    seq: number;
    inserted: number;
    duplicates: number;
    /** Same (relayId, seq, body) seen before: the stored answer is returned, nothing is processed again. */
    duplicateSeq?: boolean;
    /** kind "webhook" rejected for good (bad key, not JSON): kept in WebhookDelivery for replay, not retried. */
    rejected?: string;
    error?: string;
}
/** The exact string that is signed. */
export declare const relaySigningString: (timestamp: string, nonce: string, rawBody: string) => string;
/** Hex HMAC-SHA256 of the signing string. Pure. */
export declare function signRelayBody(secret: string, timestamp: string, nonce: string, rawBody: string): string;
/** A fresh random nonce (24 bytes, base64url). */
export declare const newRelayNonce: () => string;
/** Headers for one request: timestamp in whole unix seconds, a fresh nonce unless given. */
export declare function relayAuthHeaders(input: {
    relayId: string;
    secret: string;
    rawBody: string;
    now: Date;
    nonce?: string;
}): Record<string, string>;
type HeaderSource = Headers | Record<string, string | string[] | undefined>;
export interface RelayAuthHeaders {
    relayId: string;
    timestamp: string;
    nonce: string;
    signature: string;
}
/** Reads and shape-checks the four headers; null when any is missing or malformed. */
export declare function readRelayAuthHeaders(h: HeaderSource): RelayAuthHeaders | null;
export type RelayVerifyFailure = "missing_headers" | "expired" | "bad_signature" | "replayed" | "no_secret";
export type RelayVerifyResult = {
    ok: true;
    relayId: string;
    nonce: string;
    timestamp: number;
    secretIndex: number;
} | {
    ok: false;
    reason: RelayVerifyFailure;
};
/**
 * Pure check of the clock window and the HMAC against each accepted secret (current first, then previous).
 * Every secret is compared (constant time, no early exit), so timing does not reveal which one matched.
 * Does NOT check the nonce: verifyRelayRequest adds that with a NonceStore.
 */
export declare function verifyRelaySignature(input: {
    headers: HeaderSource;
    rawBody: string;
    secrets: ReadonlyArray<string | null | undefined>;
    now: Date;
    windowMs?: number;
}): RelayVerifyResult;
/** Remembers nonces per relay. claim() returns false when the nonce was already used (replay). */
export interface RelayNonceStore {
    claim(relayId: string, nonce: string, expiresAt: Date): Promise<boolean>;
}
/** In-memory nonce store (one process). A multi-instance cloud uses a shared one (unique row or Redis SET NX). */
export declare function createMemoryNonceStore(now?: () => Date): RelayNonceStore & {
    size(): number;
};
/** Signature, clock window and nonce replay. The nonce is claimed only after the signature is valid. */
export declare function verifyRelayRequest(input: {
    headers: HeaderSource;
    rawBody: string;
    secrets: ReadonlyArray<string | null | undefined>;
    now: Date;
    nonceStore: RelayNonceStore;
    windowMs?: number;
}): Promise<RelayVerifyResult>;
/** SHA-256 of a raw body (idempotency check on (relayId, seq)). */
export declare const relayBodyHash: (rawBody: string) => string;
/** Shape check of a parsed envelope; returns an error string or the typed envelope. */
export declare function parseRelayEnvelope(rawBody: string): RelayEnvelope | {
    error: string;
};
/** IngestInput -> wire record (relay side). */
export declare function toRelayPunchRecord(r: IngestInput): RelayPunchRecord;
/**
 * Wire record -> IngestInput (cloud side). Only known string fields are copied, so a relay can never set
 * employeeId, extraFlags or punchUtc. Returns an error string for a record that cannot be ingested.
 */
export declare function fromRelayPunchRecord(w: unknown): IngestInput | {
    error: string;
};
export {};
