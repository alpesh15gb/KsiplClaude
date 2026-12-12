/* eslint-disable */
import type { BiometricIntegrationRow, DeliveryOutcome, IngestStats, WebhookDeliveryRow } from "../types.js";
import type { IntakeStore } from "./ports.js";
export type WebhookLogLevel = "info" | "warn" | "error";
export interface EbioWebhookDeps {
    store: IntakeStore;
    /** App-level envelope decryption of BiometricIntegration.webhookAesKeyEnc. Never logs plaintext. */
    decryptSecret(enc: string): Promise<string>;
    /** HR / admin alert (decrypt failures, rejected source IPs, punches into locked days). Failures are swallowed. */
    notifyHr?(tenantId: string, event: string, details: Record<string, unknown>): Promise<void> | void;
    log?(level: WebhookLogLevel, event: string, data: Record<string, unknown>): void;
    now?(): Date;
    /** Reverse proxies of ours in front of the app (X-Forwarded-For hops). Default 1. */
    trustedProxyHops?: number;
    /** Reject anything not received over HTTPS (X-Forwarded-Proto, else the URL scheme). Default true. */
    requireHttps?: boolean;
    /** Body limit in bytes, checked by Content-Length and by the bytes actually read. Default 1 MB. */
    maxBytes?: number;
    generateId?(): string;
    /** Audit rows for unknown tokens per minute per handler instance (Part A 1.6 "rate limited"). Default 60. */
    unknownTokenAuditPerMinute?: number;
}
/** What happened to one request (also returned by replayWebhookDelivery). */
export interface WebhookResult {
    status: number;
    outcome: DeliveryOutcome;
    deliveryId: string | null;
    stats: IngestStats | null;
    errors: string[];
}
/**
 * Creates the webhook handler. Mount it at POST /api/integrations/ebioserver/webhook/[pathToken] (Node runtime).
 *
 * @example Next.js App Router, app/api/integrations/ebioserver/webhook/[pathToken]/route.ts
 * ```ts
 * export const runtime = "nodejs";
 * export const dynamic = "force-dynamic";
 * const handler = createEbioWebhookHandler({ store: prismaIntakeStore, decryptSecret, notifyHr });
 * export async function POST(req: Request, ctx: { params: Promise<{ pathToken: string }> }) {
 *   const { pathToken } = await ctx.params;
 *   return handler(req, pathToken);
 * }
 * ```
 */
export declare function createEbioWebhookHandler(deps: EbioWebhookDeps): (req: Request, pathToken: string) => Promise<Response>;
/**
 * Re-runs a stored delivery's rawBody (after a key or mapping fix). Skips transport checks, writes a new
 * WebhookDelivery row (the old one is never updated); already stored punches count as duplicates.
 */
export declare function replayWebhookDelivery(deps: EbioWebhookDeps, delivery: WebhookDeliveryRow, integration: BiometricIntegrationRow): Promise<WebhookResult>;
