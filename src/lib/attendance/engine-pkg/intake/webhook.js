/* eslint-disable */
// eBioServer webhook receiver, framework-agnostic (Web Fetch API Request/Response only).
// Design: attendance-integration.md Part A 1.6, Part B 1.1-1.3 and sketch 2b (route). The WebhookDelivery row is
// append-only: written once, inside the ingest transaction, with its final counts; rejections and rolled-back
// errors get one standalone row instead.
import { randomUUID } from "node:crypto";
import { classifyBody, decryptEbioPayload, isNormalizeError, looksTampered, normalizeRecord, parseTolerantJson, toRecords, } from "../ebioserver/codec.js";
import { ingestPunches } from "./ingest.js";
import { clientIp, ipAllowed, safeEqual } from "./net.js";
const MAX_BYTES = 1048576;
const TEXT = { "Content-Type": "text/plain; charset=utf-8" };
class Reject extends Error {
    constructor(status, outcome, message) {
        super(message);
        this.status = status;
        this.outcome = outcome;
    }
}
const tokenHint = (t) => `${t.slice(0, 4)}…`;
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
export function createEbioWebhookHandler(deps) {
    const maxBytes = deps.maxBytes ?? MAX_BYTES;
    const hops = deps.trustedProxyHops ?? 1;
    const requireHttps = deps.requireHttps ?? true;
    const auditLimit = deps.unknownTokenAuditPerMinute ?? 60;
    let windowStart = 0, windowCount = 0;
    return async (req, pathToken) => {
        const now = deps.now?.() ?? new Date();
        const remoteIp = clientIp(req.headers, hops);
        const declared = Number(req.headers.get("content-length") ?? 0) || 0;
        const base = (integ) => ({
            id: (deps.generateId ?? randomUUID)(), tenantId: integ?.tenantId ?? null, integrationId: integ?.id ?? null,
            remoteIp, encrypted: false, bodyBytes: declared, rawBody: null, recordCount: 0, insertedCount: 0,
            duplicateCount: 0, outcome: "REJECTED_AUTH", error: null,
        });
        const reject = async (integ, status, outcome, error, extra = {}) => {
            await deps.store.insertWebhookDeliveryStandalone({ ...base(integ), outcome, error, ...extra }).catch(() => undefined);
            deps.log?.("warn", "ebio.webhook.rejected", { token: tokenHint(pathToken), tenantId: integ?.tenantId ?? null, outcome, status, error, remoteIp });
            return new Response(null, { status });
        };
        // 1. Resolve integration by path token (constant-time recheck guards against case-insensitive collations).
        let integ = null;
        try {
            integ = pathToken ? await deps.store.findIntegrationByToken(pathToken) : null;
        }
        catch (e) {
            deps.log?.("error", "ebio.webhook.lookup_failed", { token: tokenHint(pathToken), error: String(e?.message) });
            return new Response("ERROR", { status: 500, headers: TEXT });
        }
        if (!integ || !integ.isActive || !safeEqual(integ.webhookPathToken, pathToken)) {
            const t = now.getTime();
            if (t - windowStart >= 60000) {
                windowStart = t;
                windowCount = 0;
            }
            if (++windowCount <= auditLimit)
                return reject(null, 404, "REJECTED_AUTH", "unknown or inactive token");
            return new Response(null, { status: 404 });
        }
        const tid = integ.tenantId;
        // Transport checks: HTTPS, allowlist, size.
        if (requireHttps) {
            const fwd = hops > 0 ? req.headers.get("x-forwarded-proto")?.split(",")[0].trim().toLowerCase() : undefined;
            const proto = fwd || safeProtocol(req.url);
            if (proto !== "https")
                return reject(integ, 403, "REJECTED_AUTH", "not https");
        }
        if (integ.allowedSourceIps.length && !ipAllowed(remoteIp, integ.allowedSourceIps)) {
            await notify(deps, tid, "ebio.webhook.ip_rejected", { integrationId: integ.id, remoteIp });
            return reject(integ, 403, "REJECTED_AUTH", `ip ${remoteIp ?? "unknown"} not allowed`);
        }
        if (declared > maxBytes)
            return reject(integ, 413, "REJECTED_PARSE", "body over limit (Content-Length)");
        const body = await readLimited(req, maxBytes);
        if (body.tooBig)
            return reject(integ, 413, "REJECTED_PARSE", "body over limit", { bodyBytes: body.bytes });
        const res = await processBody(deps, integ, body.text, { remoteIp, bodyBytes: body.bytes, now });
        if (res.status === 200)
            return new Response(integ.webhookSuccessText, { status: 200, headers: TEXT });
        if (res.status === 500)
            return new Response("ERROR", { status: 500, headers: TEXT });
        return new Response(null, { status: res.status });
    };
}
/**
 * Re-runs a stored delivery's rawBody (after a key or mapping fix). Skips transport checks, writes a new
 * WebhookDelivery row (the old one is never updated); already stored punches count as duplicates.
 */
export async function replayWebhookDelivery(deps, delivery, integration) {
    if (delivery.rawBody === null)
        throw new Error("delivery has no rawBody to replay");
    if (delivery.integrationId && delivery.integrationId !== integration.id)
        throw new Error("delivery belongs to another integration");
    if (delivery.tenantId && delivery.tenantId !== integration.tenantId)
        throw new Error("delivery belongs to another tenant");
    const res = await processBody(deps, integration, delivery.rawBody, {
        remoteIp: delivery.remoteIp, bodyBytes: Buffer.byteLength(delivery.rawBody, "utf8"), now: deps.now?.() ?? new Date(),
    });
    deps.log?.("info", "ebio.webhook.replayed", { from: delivery.id, to: res.deliveryId, outcome: res.outcome });
    return res;
}
/** Steps 2-6 of Part B 1.3: unwrap and decrypt, validate, ingest with the audit row in the same transaction. */
async function processBody(deps, integ, text, meta) {
    const tid = integ.tenantId;
    const id = (deps.generateId ?? randomUUID)();
    let encrypted = false;
    const row = (outcome, error, extra = {}) => ({
        id, tenantId: tid, integrationId: integ.id, remoteIp: meta.remoteIp, encrypted, bodyBytes: meta.bodyBytes,
        rawBody: text, recordCount: 0, insertedCount: 0, duplicateCount: 0, outcome, error, ...extra,
    });
    let records;
    try {
        let outer;
        try {
            outer = parseTolerantJson(text);
        }
        catch {
            throw new Reject(400, "REJECTED_PARSE", "body is not JSON");
        }
        let body;
        try {
            body = classifyBody(outer);
        }
        catch (e) {
            throw new Reject(400, "REJECTED_PARSE", String(e.message));
        }
        if (body.encrypted) {
            encrypted = true;
            if (!integ.webhookAesKeyEnc)
                throw new Reject(400, "REJECTED_DECRYPT", "encrypted body but no key configured");
            let key;
            try {
                key = await deps.decryptSecret(integ.webhookAesKeyEnc);
            }
            catch {
                throw new Reject(500, "ERROR", "could not decrypt the stored webhook key");
            }
            records = body.blobs.flatMap((b) => {
                let plain;
                try {
                    plain = decryptEbioPayload(b, key);
                }
                catch {
                    throw new Reject(400, "REJECTED_DECRYPT", "decrypt failed (password mismatch?)");
                }
                try {
                    return toRecords(parseTolerantJson(plain));
                }
                catch {
                    throw new Reject(400, "REJECTED_PARSE", "decrypted payload is not JSON records");
                }
            });
        }
        else {
            if (integ.webhookAesKeyEnc)
                throw new Reject(403, "REJECTED_AUTH", "plain body but encryption configured");
            try {
                records = toRecords(body.value);
            }
            catch (e) {
                throw new Reject(400, "REJECTED_PARSE", String(e.message));
            }
        }
    }
    catch (e) {
        const r = e instanceof Reject ? e : new Reject(400, "REJECTED_PARSE", String(e?.message));
        await deps.store.insertWebhookDeliveryStandalone(row(r.outcome, r.message.slice(0, 500))).catch(() => undefined);
        if (r.outcome === "REJECTED_DECRYPT")
            await notify(deps, tid, "ebio.webhook.decrypt_failed", { integrationId: integ.id, deliveryId: id });
        deps.log?.(r.status >= 500 ? "error" : "warn", "ebio.webhook.rejected", { tenantId: tid, outcome: r.outcome, status: r.status, error: r.message });
        return { status: r.status, outcome: r.outcome, deliveryId: id, stats: null, errors: [r.message] };
    }
    // 3. Validate each record; bad ones are listed and dropped, the rest continue (PARTIAL).
    const valid = [];
    const errors = [];
    records.forEach((r, i) => {
        if (encrypted && looksTampered(r)) {
            errors.push(`#${i + 1}: garbled record (possible tampering)`);
            return;
        }
        const n = normalizeRecord(r);
        if (isNormalizeError(n))
            errors.push(`#${i + 1}: ${n.error}`);
        else
            valid.push(n);
    });
    const outcome = errors.length ? "PARTIAL" : "ACCEPTED";
    const error = errors.length ? errors.slice(0, 20).join("; ").slice(0, 2000) : null;
    // 4-5. Idempotent insert; the delivery row goes in the same transaction with its final counts.
    try {
        const res = await ingestPunches(deps.store, {
            tenantId: tid, integration: integ, source: "WEBHOOK", deliveryId: id, now: meta.now,
            notifyHr: deps.notifyHr ? async (t, ev, d) => { await deps.notifyHr(t, ev, d); } : undefined,
        }, valid, async (tx, s) => {
            await tx.insertWebhookDelivery(row(outcome, error, { recordCount: records.length, insertedCount: s.inserted, duplicateCount: s.duplicates }));
        });
        const stats = { received: res.received, inserted: res.inserted, duplicates: res.duplicates, unmapped: res.unmapped };
        deps.log?.("info", "ebio.webhook.accepted", { tenantId: tid, outcome, records: records.length, ...stats });
        return { status: 200, outcome, deliveryId: id, stats, errors };
    }
    catch (e) {
        // Rolled back: one ERROR row; retry policy UNKNOWN, the poller backfills.
        const msg = String(e?.message ?? e).slice(0, 500);
        await deps.store.insertWebhookDeliveryStandalone(row("ERROR", msg, { recordCount: records.length })).catch(() => undefined);
        deps.log?.("error", "ebio.webhook.error", { tenantId: tid, error: msg });
        return { status: 500, outcome: "ERROR", deliveryId: id, stats: null, errors: [msg] };
    }
}
async function notify(deps, tenantId, event, details) {
    try {
        await deps.notifyHr?.(tenantId, event, details);
    }
    catch { /* alerts never change the response */ }
}
function safeProtocol(url) {
    try {
        return new URL(url).protocol.replace(/:$/, "").toLowerCase();
    }
    catch {
        return undefined;
    }
}
/** Reads the body up to maxBytes (chunked bodies included) and stops reading beyond it. */
async function readLimited(req, maxBytes) {
    if (!req.body)
        return { tooBig: false, text: "", bytes: 0 };
    const reader = req.body.getReader();
    const chunks = [];
    let n = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
        n += value.byteLength;
        if (n > maxBytes) {
            await reader.cancel().catch(() => undefined);
            return { tooBig: true, bytes: n };
        }
        chunks.push(value);
    }
    return { tooBig: false, text: Buffer.concat(chunks).toString("utf8"), bytes: n };
}
