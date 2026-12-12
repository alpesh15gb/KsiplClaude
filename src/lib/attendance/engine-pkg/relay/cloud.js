/* eslint-disable */
import { ingestPunches } from "../intake/ingest.js";
import { replayWebhookDelivery } from "../intake/webhook.js";
import { localToUtc, datePart } from "../time.js";
import { evaluateDevice, locationsFromDeviceList } from "../sync/health.js";
import { RELAY_PUNCH_SOURCES, fromRelayPunchRecord, parseRelayEnvelope, readRelayAuthHeaders, relayBodyHash, verifyRelayRequest, } from "./protocol.js";
const MAX_BYTES = 4 * 1024 * 1024;
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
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
export function createRelayIngestHandler(deps) {
    const maxBytes = deps.maxBytes ?? MAX_BYTES;
    const hops = deps.trustedProxyHops ?? 1;
    const requireHttps = deps.requireHttps ?? true;
    return async (req) => {
        const now = deps.now?.() ?? new Date();
        const deny = (reason, relayId) => {
            deps.log?.("warn", "relay.auth.rejected", { relayId, reason });
            return reply(401, { ok: false, error: reason });
        };
        if (req.method !== "POST")
            return reply(405, { ok: false, error: "method not allowed" });
        if (requireHttps) {
            const fwd = hops > 0 ? req.headers.get("x-forwarded-proto")?.split(",")[0].trim().toLowerCase() : undefined;
            let proto = fwd;
            if (!proto) {
                try {
                    proto = new URL(req.url).protocol.replace(/:$/, "");
                }
                catch {
                    proto = undefined;
                }
            }
            if (proto !== "https")
                return reply(403, { ok: false, error: "https required" });
        }
        const declared = Number(req.headers.get("content-length") ?? 0) || 0;
        if (declared > maxBytes)
            return reply(413, { ok: false, error: "body too large" });
        const raw = await readLimited(req, maxBytes);
        if (raw === null)
            return reply(413, { ok: false, error: "body too large" });
        // 1. Who claims to be calling, and is that relay registered and active?
        const h = readRelayAuthHeaders(req.headers);
        if (!h)
            return deny("missing_headers", null);
        let reg;
        try {
            reg = await deps.store.findRelay(h.relayId);
        }
        catch (e) {
            deps.log?.("error", "relay.lookup_failed", { error: msg(e) });
            return reply(503, { ok: false, error: "retry later" });
        }
        if (!reg)
            return deny("unknown_relay", h.relayId);
        if (!reg.isActive)
            return deny("inactive_relay", h.relayId);
        // 2. Signature (current + unexpired previous secret), clock window, nonce.
        let secrets;
        try {
            const prevOk = reg.previousSecretEnc && (!reg.previousSecretExpiresAt || reg.previousSecretExpiresAt.getTime() > now.getTime());
            secrets = [await deps.decryptSecret(reg.secretEnc), ...(prevOk ? [await deps.decryptSecret(reg.previousSecretEnc)] : [])];
        }
        catch {
            deps.log?.("error", "relay.secret_decrypt_failed", { relayId: reg.relayId });
            return reply(503, { ok: false, error: "retry later" });
        }
        const v = await verifyRelayRequest({ headers: req.headers, rawBody: raw, secrets, now, nonceStore: deps.nonceStore });
        if (!v.ok)
            return deny(v.reason, reg.relayId);
        if (v.secretIndex > 0)
            deps.log?.("info", "relay.previous_secret_used", { relayId: reg.relayId });
        // 3. Envelope.
        const env = parseRelayEnvelope(raw);
        if ("error" in env)
            return reply(400, { ok: false, error: env.error });
        if (env.relayId !== reg.relayId)
            return reply(400, { ok: false, error: "relayId does not match the signed header" });
        if (env.integrationId !== reg.integrationId)
            return reply(400, { ok: false, error: "integrationId does not match this relay's registration" });
        const ctx = { relayId: reg.relayId, tenantId: reg.tenantId, integrationId: reg.integrationId, receivedAt: now };
        if (env.kind === "heartbeat") {
            try {
                await deps.store.recordHeartbeat(reg.relayId, now, env.body);
            }
            catch (e) {
                deps.log?.("error", "relay.heartbeat_failed", { relayId: reg.relayId, error: msg(e) });
                return reply(503, { ok: false, error: "retry later" });
            }
            return reply(200, { ok: true, seq: env.seq, inserted: 0, duplicates: 0 });
        }
        // 4. Idempotency on (relayId, seq). A different body under a seen seq (relay lost its disk and restarted
        //    its counter) is processed again: the punch dedupeKey still prevents double rows.
        const bodyHash = relayBodyHash(JSON.stringify(env.body));
        try {
            const prev = await deps.store.getAck(reg.relayId, env.seq);
            if (prev && prev.bodyHash === bodyHash)
                return reply(200, { ...prev.ack, duplicateSeq: true });
            if (prev)
                deps.log?.("warn", "relay.seq_reused", { relayId: reg.relayId, seq: env.seq });
        }
        catch (e) {
            deps.log?.("error", "relay.ack_lookup_failed", { error: msg(e) });
            return reply(503, { ok: false, error: "retry later" });
        }
        let integ;
        try {
            integ = await deps.store.findIntegration(reg.tenantId, reg.integrationId);
        }
        catch (e) {
            deps.log?.("error", "relay.integration_lookup_failed", { error: msg(e) });
            return reply(503, { ok: false, error: "retry later" });
        }
        if (!integ || !integ.isActive || integ.tenantId !== reg.tenantId)
            return reply(503, { ok: false, error: "integration inactive" });
        const outcome = await dispatch(deps, ctx, integ, env, now);
        if (outcome.status !== 200)
            return reply(outcome.status, { ok: false, seq: env.seq, error: outcome.ack.error ?? "error" });
        try {
            await deps.store.saveAck(reg.relayId, env.seq, bodyHash, outcome.ack);
        }
        catch (e) {
            deps.log?.("warn", "relay.ack_save_failed", { relayId: reg.relayId, seq: env.seq, error: msg(e) });
        }
        return reply(200, outcome.ack);
    };
}
async function dispatch(deps, ctx, integ, env, now) {
    const ack = (extra = {}) => ({ ok: true, seq: env.seq, inserted: 0, duplicates: 0, ...extra });
    const fail = (status, error) => ({ status, ack: { ...ack({ ok: false }), error } });
    try {
        switch (env.kind) {
            case "webhook": {
                const b = env.body;
                if (typeof b.rawBodyBase64 !== "string")
                    return fail(400, "webhook body missing rawBodyBase64");
                const text = Buffer.from(b.rawBodyBase64, "base64").toString("utf8");
                const delivery = {
                    id: `relay:${ctx.relayId}:${env.seq}`, tenantId: ctx.tenantId, integrationId: ctx.integrationId,
                    remoteIp: typeof b.remoteIp === "string" ? b.remoteIp : null, encrypted: false, bodyBytes: Buffer.byteLength(text, "utf8"),
                    rawBody: text, recordCount: 0, insertedCount: 0, duplicateCount: 0, outcome: "ACCEPTED", error: null,
                };
                const wdeps = {
                    store: deps.intakeStore, decryptSecret: deps.decryptSecret, now: () => now,
                    notifyHr: deps.notifyHr ? async (t, e, d) => { await deps.notifyHr(t, e, d); } : undefined,
                    log: (level, event, data) => deps.log?.(level, event === "ebio.webhook.replayed" ? "relay.webhook.forwarded" : event, { ...data, relayId: ctx.relayId, seq: env.seq }),
                };
                const r = await replayWebhookDelivery(wdeps, delivery, integ);
                if (r.status === 200)
                    return { status: 200, ack: ack({ inserted: r.stats?.inserted ?? 0, duplicates: r.stats?.duplicates ?? 0 }) };
                if (r.status >= 500)
                    return fail(503, r.errors[0] ?? "ingest failed");
                // Permanent rejection (bad key, not JSON, plain body while encryption is on): the WebhookDelivery row keeps
                // the raw body for replay after a fix, so the relay may drop it.
                await Promise.resolve(deps.notifyHr?.(ctx.tenantId, "ebio.relay.webhook_rejected", { integrationId: ctx.integrationId, relayId: ctx.relayId, outcome: r.outcome, deliveryId: r.deliveryId })).catch(() => undefined);
                return { status: 200, ack: ack({ rejected: r.outcome, error: r.errors[0] }) };
            }
            case "punches": {
                const b = env.body;
                if (!RELAY_PUNCH_SOURCES.includes(b.source))
                    return fail(400, "bad punch source");
                if (!Array.isArray(b.records))
                    return fail(400, "records must be an array");
                const recs = [];
                let bad = 0;
                for (const w of b.records) {
                    const r = fromRelayPunchRecord(w);
                    if ("error" in r) {
                        bad++;
                        continue;
                    }
                    if (integ.backfillFrom && b.source !== "API_EMPLOYEE_DAY" && datePart(r.logDate) < integ.backfillFrom)
                        continue;
                    recs.push(r);
                }
                if (bad)
                    deps.log?.("warn", "relay.punches.bad_records", { relayId: ctx.relayId, seq: env.seq, bad });
                const s = await ingestPunches(deps.intakeStore, {
                    tenantId: ctx.tenantId, integration: integ, source: b.source, deliveryId: null, now,
                    notifyHr: deps.notifyHr ? async (t, e, d) => { await deps.notifyHr(t, e, d); } : undefined,
                }, recs);
                deps.log?.("info", "relay.punches.ingested", { relayId: ctx.relayId, seq: env.seq, source: b.source, received: s.received,
                    inserted: s.inserted, duplicates: s.duplicates, unmapped: s.unmapped, cursorAfter: b.cursorAfter ?? null });
                return { status: 200, ack: ack({ inserted: s.inserted, duplicates: s.duplicates }) };
            }
            case "devices": {
                const b = env.body;
                if (!Array.isArray(b.devices))
                    return fail(400, "devices must be an array");
                await deps.onDevices?.(ctx, b);
                return { status: 200, ack: ack() };
            }
            case "pings": {
                const b = env.body;
                if (!Array.isArray(b.pings))
                    return fail(400, "pings must be an array");
                await deps.onPings?.(ctx, b);
                return { status: 200, ack: ack() };
            }
            default:
                return fail(400, "unsupported kind");
        }
    }
    catch (e) {
        deps.log?.("error", "relay.dispatch_failed", { relayId: ctx.relayId, seq: env.seq, kind: env.kind, error: msg(e) });
        return fail(503, "ingest failed; retry");
    }
}
const msg = (e) => String(e?.message ?? e).slice(0, 300);
async function readLimited(req, maxBytes) {
    if (!req.body)
        return "";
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
            return null;
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
}
// ---------- relay liveness ----------
/** Heartbeats come every minute; no heartbeat for this long raises the relay-offline alert. */
export const RELAY_OFFLINE_AFTER_MIN = 5;
/** Pure: relay status from its last heartbeat. */
export function relayHealth(lastSeen, now, offlineAfterMin = RELAY_OFFLINE_AFTER_MIN) {
    if (!lastSeen)
        return { status: "NEVER_SEEN", minutesSinceSeen: null, alert: false };
    const minutes = Math.max(0, (now.getTime() - lastSeen.getTime()) / 60000);
    const off = minutes > offlineAfterMin;
    return { status: off ? "OFFLINE" : "ONLINE", minutesSinceSeen: Math.floor(minutes), alert: off };
}
// ---------- device sink over the sync store ----------
/**
 * onDevices / onPings that feed the same SyncStore the direct-mode health job uses (Part B 2g): GetDeviceList
 * mirrors locations and devices; pings go through evaluateDevice (30-minute offline rule, one push per outage).
 */
export function createSyncStoreRelaySink(store, opts = {}) {
    const tzDefault = opts.deviceTimezone ?? "Asia/Kolkata";
    return {
        async onDevices(ctx, body) {
            await store.upsertLocations(locationsFromDeviceList(ctx.tenantId, ctx.integrationId, body.devices));
            const up = await store.upsertDevices(ctx.tenantId, ctx.integrationId, body.devices);
            for (const mv of up.moved)
                await store.raiseAlert({ tenantId: ctx.tenantId, integrationId: ctx.integrationId, at: ctx.receivedAt, type: "ebio.device.moved",
                    severity: "info", details: { serial: mv.serial, fromIntegrationId: mv.fromIntegrationId, toIntegrationId: ctx.integrationId } });
        },
        async onPings(ctx, body) {
            const bySerial = new Map(body.pings.filter((p) => p.ok).map((p) => [p.serialNumber.toUpperCase(), p.lastPing]));
            const devices = (await store.listDevices(ctx.tenantId, ctx.integrationId)).filter((d) => d.status !== "RETIRED");
            const updates = [];
            for (const d of devices) {
                const local = bySerial.get(d.serialNumber.toUpperCase());
                const ping = local ? localToUtc(local, d.timezone ?? tzDefault) : null;
                const inShift = opts.withinShiftHours ? await opts.withinShiftHours(d, ctx.receivedAt) : true;
                const ev = evaluateDevice(d, ping, ctx.receivedAt, { offlineAfterMin: opts.offlineAfterMin, inShift });
                updates.push(ev.update);
                if (ev.push)
                    await store.raiseAlert({ tenantId: ctx.tenantId, integrationId: ctx.integrationId, at: ctx.receivedAt,
                        type: ev.push === "offline" ? "ebio.device.offline" : "ebio.device.online", severity: ev.push === "offline" ? "warning" : "info",
                        details: { serial: d.serialNumber, name: d.name, locationCode: d.locationCode ?? null, branchId: d.branchId ?? null,
                            offlineSince: ev.update.offlineSince ?? d.offlineSince, via: "relay" } });
            }
            if (updates.length)
                await store.updateDeviceHealth(ctx.tenantId, updates);
        },
    };
}
export function createMemoryRelayStore(seed = {}) {
    const s = {
        relays: new Map((seed.relays ?? []).map((r) => [r.relayId, r])),
        integrations: [...(seed.integrations ?? [])],
        acks: new Map(),
        lastSeen: new Map(),
        async findRelay(id) { return s.relays.get(id) ?? null; },
        async findIntegration(t, id) { return s.integrations.find((i) => i.tenantId === t && i.id === id) ?? null; },
        async getAck(r, seq) { return s.acks.get(`${r}|${seq}`) ?? null; },
        async saveAck(r, seq, bodyHash, ack) { s.acks.set(`${r}|${seq}`, { bodyHash, ack }); },
        async recordHeartbeat(r, at, heartbeat) { s.lastSeen.set(r, { relayId: r, at, heartbeat }); },
    };
    return s;
}
function lanOrHttps(baseUrl) {
    if (!baseUrl)
        return "missing";
    let u;
    try {
        u = new URL(baseUrl);
    }
    catch {
        return "invalid";
    }
    if (u.protocol === "https:")
        return "https";
    if (u.protocol !== "http:")
        return "invalid";
    const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
    const priv = h === "localhost" || h === "::1" || h.endsWith(".local") || h.endsWith(".lan") ||
        (!!m && (m[1] === "127" || m[1] === "10" || (m[1] === "192" && m[2] === "168") || (m[1] === "172" && +m[2] >= 16 && +m[2] <= 31)));
    return priv ? "http_lan" : "http_public";
}
/**
 * Pure: which eBioServer jobs run in the cloud and which in the relay (Part A 6.2-6.3). DIRECT needs eBioServer
 * reachable over HTTPS (plain http across the internet is refused: credentials travel in the SOAP body).
 * RELAY keeps every SOAP call on the LAN; the cloud only ingests and computes.
 */
export function connectionPlan(integration) {
    const warnings = [];
    const poll = integration.pollEnabled ?? true;
    if (integration.mode === "DIRECT") {
        const t = lanOrHttps(integration.baseUrl);
        if (t === "http_public")
            warnings.push("eBioServer is plain http on a public address: DIRECT would send the API password and punches unencrypted. Use RELAY, or put HTTPS in front of eBioServer (Part A 6.2 a).");
        if (t === "http_lan")
            warnings.push("eBioServer URL is a private LAN address: the cloud cannot reach it. Use RELAY.");
        if (t === "missing" || t === "invalid")
            warnings.push("eBioServer base URL is missing or invalid.");
        const jobs = [
            { job: "webhook", runsIn: "cloud", note: "eBioServer posts to the cloud webhook URL over HTTPS (encrypted mode)" },
            { job: "ebio.poll", runsIn: poll ? "cloud" : "not_available", note: "GetDeviceLogsByLogId cursor poller (2e)" },
            { job: "attendance.nightly", runsIn: "cloud", note: "GetDeviceLogs reconcile D-1..D-7, then recompute" },
            { job: "ebio.reconcile", runsIn: "cloud", note: "retry of a failed nightly date" },
            { job: "ebio.deviceHealth", runsIn: "cloud", note: "GetDeviceList + GetDeviceLastPing every 5 min" },
            { job: "ebio.driftReport", runsIn: "cloud", note: "GetEmployeeCodes vs active identities" },
            { job: "refreshEmployeeDay", runsIn: "cloud", note: "GetEmployeePunchLogs on demand" },
            { job: "masterDataPush", runsIn: "cloud", note: "UpdateEmployeeEx / UpdateLocation outbox (Part A 5)" },
            { job: "deviceCommands", runsIn: "admin_screen", note: "admin-only calls with confirmation and audit (Part A 4)" },
        ];
        return { mode: "DIRECT", webhookTarget: "cloud_https", jobs, cloudSkips: [], warnings, ok: warnings.length === 0 };
    }
    const jobs = [
        { job: "webhook", runsIn: "relay", note: "eBioServer posts to the relay on the LAN; the relay spools and forwards; decrypt + ingest in the cloud" },
        { job: "ebio.poll", runsIn: poll ? "relay" : "not_available", note: "relay polls GetDeviceLogsByLogId every 10 min; cursor moves after the cloud acknowledges" },
        { job: "attendance.nightly", runsIn: "cloud", note: "cloud recomputes only; its reconcile step must skip RELAY integrations (the relay pulls D-1..D-7 at 02:00 IST)" },
        { job: "relay.reconcile", runsIn: "relay", note: "GetDeviceLogs D-1..D-7 per location at 02:00 IST, ingested as API_DAILY" },
        { job: "ebio.deviceHealth", runsIn: "relay", note: "relay sends GetDeviceList + pings every 5 min; offline rule evaluated in the cloud" },
        { job: "relay.heartbeat", runsIn: "relay", note: "every minute; relay offline alert after 5 min without one" },
        { job: "ebio.driftReport", runsIn: "not_available", note: "GetEmployeeCodes through the relay is not built yet" },
        { job: "refreshEmployeeDay", runsIn: "not_available", note: "on-demand SOAP needs the relay outbox pull, not built yet" },
        { job: "masterDataPush", runsIn: "not_available", note: "write jobs pulled from an HRMS outbox (6.2 c) are not built yet" },
        { job: "deviceCommands", runsIn: "not_available", note: "never through the relay; admin does them on the eBioServer console on site" },
    ];
    warnings.push("Not available in RELAY mode yet: drift report, refresh from device, master data push.");
    return { mode: "RELAY", webhookTarget: "relay_lan", jobs, cloudSkips: ["ebio.poll", "ebio.reconcile", "ebio.deviceHealth", "ebio.driftReport"],
        warnings, ok: true };
}
