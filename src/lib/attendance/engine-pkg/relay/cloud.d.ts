/* eslint-disable */
import type { BiometricIntegrationRow } from "../types.js";
import type { IntakeStore } from "../intake/ports.js";
import type { SyncStore } from "../sync/ports.js";
import { evaluateDevice } from "../sync/health.js";
import { type RelayAck, type RelayDevicesBody, type RelayHeartbeatBody, type RelayNonceStore, type RelayPingsBody } from "./protocol.js";
/** One registered relay (one per eBioServer install, Part A 6.3). Secrets are stored encrypted, like the AES key. */
export interface RelayRegistration {
    relayId: string;
    tenantId: string;
    integrationId: string;
    isActive: boolean;
    secretEnc: string;
    /** Previous secret during a rotation; accepted until previousSecretExpiresAt (null = until removed). */
    previousSecretEnc?: string | null;
    previousSecretExpiresAt?: Date | null;
}
export interface RelayLastSeen {
    relayId: string;
    at: Date;
    heartbeat: RelayHeartbeatBody;
}
/** Storage port for the relay endpoint (the app implements it with Prisma; createMemoryRelayStore for tests). */
export interface RelayCloudStore {
    findRelay(relayId: string): Promise<RelayRegistration | null>;
    /** The integration the relay serves (BiometricIntegration row; backfillFrom honoured when present). */
    findIntegration(tenantId: string, integrationId: string): Promise<(BiometricIntegrationRow & {
        backfillFrom?: string | null;
    }) | null>;
    /** Stored answer for (relayId, seq) with the hash of the body it answered. */
    getAck(relayId: string, seq: number): Promise<{
        bodyHash: string;
        ack: RelayAck;
    } | null>;
    saveAck(relayId: string, seq: number, bodyHash: string, ack: RelayAck): Promise<void>;
    recordHeartbeat(relayId: string, at: Date, body: RelayHeartbeatBody): Promise<void>;
}
export interface RelayCallbackContext {
    relayId: string;
    tenantId: string;
    integrationId: string;
    receivedAt: Date;
}
export type RelayLogLevel = "info" | "warn" | "error";
export interface RelayIngestDeps {
    store: RelayCloudStore;
    intakeStore: IntakeStore;
    nonceStore: RelayNonceStore;
    /** App-level decryption of secretEnc / previousSecretEnc / webhookAesKeyEnc. */
    decryptSecret(enc: string): Promise<string>;
    onDevices?(ctx: RelayCallbackContext, body: RelayDevicesBody): Promise<void>;
    onPings?(ctx: RelayCallbackContext, body: RelayPingsBody): Promise<void>;
    notifyHr?(tenantId: string, event: string, details: Record<string, unknown>): Promise<void> | void;
    log?(level: RelayLogLevel, event: string, data: Record<string, unknown>): void;
    now?(): Date;
    /** Reject anything not received over HTTPS (X-Forwarded-Proto, else the URL scheme). Default true. */
    requireHttps?: boolean;
    /** Proxies of ours in front of the app; X-Forwarded-Proto is read only when > 0. Default 1. */
    trustedProxyHops?: number;
    /** Body limit in bytes. Default 4 MB (a 1 MB webhook body grows by base64 and JSON). */
    maxBytes?: number;
}
/**
 * Creates the relay ingest handler. Status codes: 200 with a RelayAck (drop the item); 401 auth failures
 * (bad/expired/replayed signature, unknown or inactive relay); 400 malformed envelope (the relay sets the item
 * aside); 403 not HTTPS; 413 too large; 503 retry later.
 *
 * @example Next.js App Router, app/api/integrations/ebioserver/relay/route.ts
 * ```ts
 * export const runtime = "nodejs";
 * const handler = createRelayIngestHandler({ store: prismaRelayStore, intakeStore, nonceStore, decryptSecret, ...sink });
 * export const POST = (req: Request) => handler(req);
 * ```
 */
export declare function createRelayIngestHandler(deps: RelayIngestDeps): (req: Request) => Promise<Response>;
/** Heartbeats come every minute; no heartbeat for this long raises the relay-offline alert. */
export declare const RELAY_OFFLINE_AFTER_MIN = 5;
export interface RelayHealth {
    status: "ONLINE" | "OFFLINE" | "NEVER_SEEN";
    minutesSinceSeen: number | null;
    /** True when the admin screen should show the relay as offline and HR admins be alerted. */
    alert: boolean;
}
/** Pure: relay status from its last heartbeat. */
export declare function relayHealth(lastSeen: Date | null, now: Date, offlineAfterMin?: number): RelayHealth;
/**
 * onDevices / onPings that feed the same SyncStore the direct-mode health job uses (Part B 2g): GetDeviceList
 * mirrors locations and devices; pings go through evaluateDevice (30-minute offline rule, one push per outage).
 */
export declare function createSyncStoreRelaySink(store: SyncStore, opts?: {
    deviceTimezone?: string;
    offlineAfterMin?: number;
    withinShiftHours?: (device: Parameters<typeof evaluateDevice>[0], now: Date) => boolean | Promise<boolean>;
}): Pick<RelayIngestDeps, "onDevices" | "onPings">;
export interface MemoryRelayStore extends RelayCloudStore {
    relays: Map<string, RelayRegistration>;
    integrations: Array<BiometricIntegrationRow & {
        backfillFrom?: string | null;
    }>;
    acks: Map<string, {
        bodyHash: string;
        ack: RelayAck;
    }>;
    lastSeen: Map<string, RelayLastSeen>;
}
export declare function createMemoryRelayStore(seed?: {
    relays?: RelayRegistration[];
    integrations?: Array<BiometricIntegrationRow & {
        backfillFrom?: string | null;
    }>;
}): MemoryRelayStore;
export type EbioConnectionMode = "RELAY" | "DIRECT";
export interface ConnectionPlanJob {
    /** Job name (src/sync/scheduler JOBS where one exists). */
    job: string;
    runsIn: "cloud" | "relay" | "admin_screen" | "not_available";
    note: string;
}
export interface ConnectionPlan {
    mode: EbioConnectionMode;
    /** Where eBioServer's webhook URL must point. */
    webhookTarget: "cloud_https" | "relay_lan";
    jobs: ConnectionPlanJob[];
    /** Per-integration jobs the cloud scheduler must NOT run for this integration (filter jobsDue output). */
    cloudSkips: string[];
    /** Problems that make the mode unsafe or incomplete; empty when the plan is fine. */
    warnings: string[];
    ok: boolean;
}
/**
 * Pure: which eBioServer jobs run in the cloud and which in the relay (Part A 6.2-6.3). DIRECT needs eBioServer
 * reachable over HTTPS (plain http across the internet is refused: credentials travel in the SOAP body).
 * RELAY keeps every SOAP call on the LAN; the cloud only ingests and computes.
 */
export declare function connectionPlan(integration: {
    mode: EbioConnectionMode;
    baseUrl?: string | null;
    pollEnabled?: boolean;
}): ConnectionPlan;
