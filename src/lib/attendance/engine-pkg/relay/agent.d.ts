/* eslint-disable */
import { type EbioClientConfig } from "../ebioserver/soap.js";
import type { EbioResult } from "../ebioserver/errors.js";
import { type DeviceListEntry, type ParsedLogs } from "../ebioserver/logs.js";
import { type RelaySpool, type SpoolKind } from "./spool.js";
import type { RelayLogLevel } from "./cloud.js";
export type { RelayLogLevel };
export declare const RELAY_AGENT_VERSION = "0.1.0";
/** Injectable timers (tests drive them by hand). */
export interface RelayTimers {
    setTimeout(fn: () => void, ms: number): unknown;
    clearTimeout(handle: unknown): void;
}
export declare const realTimers: RelayTimers;
/**
 * The only eBioServer calls the relay can make: reads. No admin-only, Never or write method is reachable from
 * the relay (Part A 4: ClearLogs is in neither the client nor the agent; device commands stay on the admin screen).
 */
export declare const RELAY_SOAP_METHODS: readonly ["GetDeviceLogsByLogId", "GetDeviceLogs", "GetDeviceList", "GetDeviceLastPing"];
export interface RelayEbioReader {
    getDeviceLogsByLogId(logId: bigint, logCount: number): Promise<EbioResult<ParsedLogs>>;
    getDeviceLogs(isoDate: string, location: string): Promise<EbioResult<ParsedLogs>>;
    getDeviceList(): Promise<EbioResult<{
        devices: DeviceListEntry[];
        bad: {
            record: string;
            reason: string;
        }[];
    }>>;
    getDeviceLastPing(serial: string): Promise<EbioResult<string | null>>;
}
/** Read-only facade over the shared SOAP client (same package as the cloud, Part A 6.3); the client itself is not exposed. */
export declare function relayEbioReader(cfg: EbioClientConfig): RelayEbioReader;
export interface RelayAgentConfig {
    relayId: string;
    integrationId: string;
    /** Per-relay HMAC secret (RELAY_SECRET). Never logged. */
    secret: string;
    /** HTTPS endpoint of createRelayIngestHandler (CLOUD_URL). */
    cloudUrl: string;
    /** LAN port for the eBioServer webhook (LISTEN_PORT; 0 = any free port, tests). */
    listenPort: number;
    listenHost?: string;
    /** Only this path accepts the webhook; default: any path except /healthz. */
    webhookPath?: string;
    /** Text eBioServer expects on success (WEBHOOK_SUCCESS_TEXT, default "Success"). */
    webhookSuccessText?: string;
    /** LAN addresses allowed to post the webhook (the eBioServer host). Empty = any. */
    allowedSourceIps?: string[];
    maxBodyBytes?: number;
    /** eBioServer SOAP access on the LAN. Null/undefined: webhook forwarding only, no SOAP jobs. */
    ebio?: EbioClientConfig | null;
    /** Test seam: replaces the SOAP reader built from `ebio`. */
    ebioReader?: RelayEbioReader;
    spool: RelaySpool;
    /** Allows an http CLOUD_URL. Tests only; production refuses it. */
    allowInsecureForTests?: boolean;
    timers?: RelayTimers;
    /** Schedule the loops on start (default true). Tests set false and call the run* methods. */
    autoStart?: boolean;
    now?: () => Date;
    fetch?: typeof fetch;
    random?: () => number;
    log?: (level: RelayLogLevel, event: string, data: Record<string, unknown>) => void;
    intervals?: {
        pollMs?: number;
        devicesMs?: number;
        heartbeatMs?: number;
    };
    jobs?: {
        poll?: boolean;
        reconcile?: boolean;
        devices?: boolean;
    };
    poll?: {
        pageSize?: number;
        maxPages?: number;
        logIdMode?: "unknown" | "inclusive" | "exclusive";
    };
    reconcile?: {
        days?: number;
        hourIst?: number;
        chunkSize?: number;
        retryAfterMs?: number;
        maxAttempts?: number;
    };
    forward?: {
        baseDelayMs?: number;
        maxDelayMs?: number;
        timeoutMs?: number;
    };
}
export declare class RelayConfigError extends Error {
}
export interface RelayPollResult {
    skipped?: "awaiting_ack" | "running" | "disabled";
    pages: number;
    pulled: number;
    spooled: number;
    cursorFrom: string | null;
    spooledThrough: string | null;
    error?: string;
}
export interface RelayReconcileResult {
    dates: string[];
    items: number;
    rows: number;
    failed: Array<{
        date: string;
        location: string;
        error: string;
    }>;
}
export interface RelayDevicesResult {
    devices: number;
    pinged: number;
    pingFailures: number;
    spooled: SpoolKind[];
    error?: string;
}
export interface RelayFlushResult {
    sent: number;
    remaining: number;
    lastError: string | null;
}
export interface RelayAgentStatus {
    relayId: string;
    version: string;
    startedAt: string;
    spool: {
        count: number;
        bytes: number;
        oldestPendingAt: string | null;
        quarantined: number;
    };
    pollCursor: string | null;
    lastSoapOkAt: string | null;
    lastSoapError: string | null;
    lastForwardOkAt: string | null;
    lastForwardError: string | null;
    forwardFailures: number;
}
export interface RelayAgentHandle {
    /** Actual LAN port (useful with listenPort 0). */
    port: number;
    runPollOnce(): Promise<RelayPollResult>;
    runReconcileOnce(dates?: string[]): Promise<RelayReconcileResult>;
    runDevicesOnce(): Promise<RelayDevicesResult>;
    sendHeartbeat(): Promise<boolean>;
    /** Forward everything pending now (ignores the backoff timer); stops at the first failure. */
    flush(): Promise<RelayFlushResult>;
    status(): RelayAgentStatus;
    stop(): Promise<void>;
}
/** Exponential backoff with jitter in [50 %, 100 %] of min(max, base * 2^(n-1)). */
export declare function relayBackoffMs(failures: number, baseMs: number, maxMs: number, random?: () => number): number;
/** Checks the cloud URL: https only, no credentials in it (unless allowInsecureForTests). */
export declare function checkCloudUrl(url: string, allowInsecureForTests?: boolean): URL;
export declare function startRelayAgent(config: RelayAgentConfig): Promise<RelayAgentHandle>;
export interface RelayEnvConfig extends Omit<RelayAgentConfig, "spool"> {
    spoolDir: string;
    spoolSoftMaxBytes?: number;
}
/**
 * Agent settings from the environment (placeholders in docs/relay.md). Required: RELAY_ID, RELAY_INTEGRATION_ID,
 * RELAY_SECRET, CLOUD_URL, LISTEN_PORT. SOAP jobs run when EBIO_BASE_URL, EBIO_API_USER and EBIO_API_PASSWORD are set.
 */
export declare function relayConfigFromEnv(env?: Record<string, string | undefined>): RelayEnvConfig;
/** Entry point for the service wrapper: env -> file spool -> agent; stops cleanly on SIGINT / SIGTERM. */
export declare function runRelayAgentFromEnv(env?: Record<string, string | undefined>): Promise<RelayAgentHandle>;
