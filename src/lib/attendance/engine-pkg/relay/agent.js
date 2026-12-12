/* eslint-disable */
// On-prem relay agent (attendance-integration.md Part A 6.2 option (c), 6.3). Runs on the eBioServer LAN as a
// Windows service or systemd unit (docs/relay.md). It (a) receives the eBioServer webhook on the LAN and answers
// the success text only once the body is durably spooled, (b) forwards the spool to the HRMS cloud over HTTPS
// with exponential backoff, (c) runs the read-only SOAP jobs locally (cursor poller, nightly 7-day reconcile,
// device list + pings) and spools their results, (d) sends a heartbeat every minute. The eBioServer credentials
// never leave the LAN. Dangerous device commands and every write method are not reachable through the relay.
import { createServer } from "node:http";
import { EbioClient, ebioConfigFromEnv } from "../ebioserver/soap.js";
import { maxLogId } from "../ebioserver/logs.js";
import { ipAllowed, normalizeIp } from "../intake/net.js";
import { nextLogIdToRequest } from "../sync/poller.js";
import { reconcileDates } from "../sync/reconcile.js";
import { datePart, wallClockIn } from "../time.js";
import { relayAuthHeaders, toRelayPunchRecord, } from "./protocol.js";
import { openFileSpool } from "./spool.js";
export const RELAY_AGENT_VERSION = "0.1.0";
export const realTimers = {
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
    clearTimeout: (h) => clearTimeout(h),
};
/**
 * The only eBioServer calls the relay can make: reads. No admin-only, Never or write method is reachable from
 * the relay (Part A 4: ClearLogs is in neither the client nor the agent; device commands stay on the admin screen).
 */
export const RELAY_SOAP_METHODS = ["GetDeviceLogsByLogId", "GetDeviceLogs", "GetDeviceList", "GetDeviceLastPing"];
/** Read-only facade over the shared SOAP client (same package as the cloud, Part A 6.3); the client itself is not exposed. */
export function relayEbioReader(cfg) {
    let host = "";
    try {
        host = new URL(cfg.baseUrl).hostname;
    }
    catch { /* EbioClient reports it */ }
    // A single-label intranet name (e.g. EBIOSRV) is a LAN host too; public names still need https.
    const client = new EbioClient({ ...cfg, onAudit: undefined, allowInsecureHttp: cfg.allowInsecureHttp || (!!host && !host.includes(".")) });
    return {
        getDeviceLogsByLogId: (id, n) => client.getDeviceLogsByLogId(id, n, ""),
        getDeviceLogs: (d, loc) => client.getDeviceLogs(d, loc),
        getDeviceList: () => client.getDeviceList(""),
        getDeviceLastPing: (s) => client.getDeviceLastPing(s),
    };
}
export class RelayConfigError extends Error {
}
const POLL_CURSOR = "poll.cursor";
const RECON_LAST = "reconcile.lastDate";
const LOCATIONS = "devices.locations";
const PERMANENT = new Set([400, 413, 422]);
/** Exponential backoff with jitter in [50 %, 100 %] of min(max, base * 2^(n-1)). */
export function relayBackoffMs(failures, baseMs, maxMs, random = Math.random) {
    const d = Math.min(maxMs, baseMs * 2 ** Math.max(0, failures - 1));
    return Math.round(d * (0.5 + random() / 2));
}
/** Checks the cloud URL: https only, no credentials in it (unless allowInsecureForTests). */
export function checkCloudUrl(url, allowInsecureForTests = false) {
    let u;
    try {
        u = new URL(url);
    }
    catch {
        throw new RelayConfigError("CLOUD_URL is not a URL");
    }
    if (u.username || u.password)
        throw new RelayConfigError("CLOUD_URL must not embed credentials");
    if (u.protocol !== "https:" && !(allowInsecureForTests && u.protocol === "http:"))
        throw new RelayConfigError("CLOUD_URL must be https: punches and the relay signature must not cross the internet in plain http (Part A 6.2)");
    return u;
}
export async function startRelayAgent(config) {
    checkCloudUrl(config.cloudUrl, config.allowInsecureForTests);
    if (!config.relayId || !config.integrationId)
        throw new RelayConfigError("relayId and integrationId are required");
    if (!config.secret || config.secret.length < 32)
        throw new RelayConfigError("RELAY_SECRET must be at least 32 characters");
    const now = config.now ?? (() => new Date());
    const timers = config.timers ?? realTimers;
    const doFetch = config.fetch ?? globalThis.fetch.bind(globalThis);
    const random = config.random ?? Math.random;
    const log = config.log ?? (() => undefined);
    const spool = config.spool;
    const reader = config.ebioReader ?? (config.ebio ? relayEbioReader(config.ebio) : null);
    const jobs = { poll: !!reader && (config.jobs?.poll ?? true), reconcile: !!reader && (config.jobs?.reconcile ?? true),
        devices: !!reader && (config.jobs?.devices ?? true) };
    const successText = config.webhookSuccessText ?? "Success";
    const maxBody = config.maxBodyBytes ?? 1048576;
    const fwd = { base: config.forward?.baseDelayMs ?? 1000, max: config.forward?.maxDelayMs ?? 300000, timeout: config.forward?.timeoutMs ?? 30000 };
    const startedAt = now().toISOString();
    const st = { lastSoapOkAt: null, lastSoapError: null, lastForwardOkAt: null,
        lastForwardError: null, forwardFailures: 0 };
    let stopped = false;
    const handles = new Map();
    const inflight = new Set();
    const track = (p) => { inflight.add(p); p.finally(() => inflight.delete(p)).catch(() => undefined); return p; };
    const soapOk = () => { st.lastSoapOkAt = now().toISOString(); };
    const soapFail = (what, r) => {
        st.lastSoapError = `${what}: ${r.kind ?? "ERROR"} ${r.message ?? ""}`.trim().slice(0, 300);
        log("warn", "relay.soap.failed", { what, kind: r.kind, message: r.message });
    };
    // ---------- forwarder ----------
    let forwarding = null;
    async function send(kind, seq, body) {
        const env = { relayId: config.relayId, integrationId: config.integrationId, seq, kind, sentAt: now().toISOString(), body };
        const raw = JSON.stringify(env);
        const headers = { "Content-Type": "application/json; charset=utf-8", ...relayAuthHeaders({ relayId: config.relayId, secret: config.secret, rawBody: raw, now: now() }) };
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), fwd.timeout);
        try {
            const res = await doFetch(config.cloudUrl, { method: "POST", body: raw, headers, signal: ctl.signal });
            const text = await res.text();
            let ack = null;
            try {
                ack = JSON.parse(text);
            }
            catch { /* proxies answer HTML */ }
            return { status: res.status, ack, error: res.status === 200 ? undefined : `HTTP ${res.status}${ack?.error ? `: ${ack.error}` : ""}` };
        }
        catch (e) {
            const err = e;
            return { status: 0, ack: null, error: `network: ${err?.cause?.code ?? err?.name ?? "error"}` };
        }
        finally {
            clearTimeout(timer);
        }
    }
    async function onAcked(item) {
        if (item.tag === "poll" && typeof item.meta.cursorAfter === "string") {
            const cur = spool.getState(POLL_CURSOR);
            if (cur === null || BigInt(item.meta.cursorAfter) > BigInt(cur))
                await spool.setState(POLL_CURSOR, item.meta.cursorAfter);
        }
    }
    async function drain() {
        let sent = 0;
        while (!stopped) {
            const before = spool.stats().count;
            const [item] = await spool.peek(1);
            if (!item) {
                if (spool.stats().count && spool.stats().count < before)
                    continue; // a corrupt item was set aside; go on
                break;
            }
            const r = await send(item.kind, item.seq, item.body);
            if (r.status === 200 && r.ack?.ok) {
                await spool.ack(item.seq);
                await onAcked(item);
                sent++;
                st.forwardFailures = 0;
                st.lastForwardOkAt = now().toISOString();
                st.lastForwardError = null;
                if (r.ack.rejected)
                    log("error", "relay.forward.rejected_by_cloud", { seq: item.seq, tag: item.tag, outcome: r.ack.rejected, error: r.ack.error });
                continue;
            }
            if (PERMANENT.has(r.status)) {
                // A request the cloud will never accept (bug or oversized): set aside on disk, never deleted, loudly.
                await spool.quarantine(item.seq, r.error ?? `HTTP ${r.status}`);
                log("error", "relay.forward.quarantined", { seq: item.seq, tag: item.tag, error: r.error });
                continue;
            }
            st.forwardFailures++;
            st.lastForwardError = r.error ?? "error";
            const delay = relayBackoffMs(st.forwardFailures, fwd.base, fwd.max, random);
            log("warn", "relay.forward.failed", { seq: item.seq, tag: item.tag, error: r.error, failures: st.forwardFailures, retryInMs: delay });
            if (!stopped && !handles.has("retry"))
                handles.set("retry", timers.setTimeout(() => { handles.delete("retry"); kick(); }, delay));
            break;
        }
        return { sent, remaining: spool.stats().count, lastError: st.lastForwardError };
    }
    function kick() {
        if (stopped || forwarding || handles.has("retry"))
            return;
        forwarding = track(drain()).finally(() => { forwarding = null; });
    }
    async function flush() {
        if (forwarding)
            await forwarding.catch(() => undefined);
        const h = handles.get("retry");
        if (h !== undefined) {
            timers.clearTimeout(h);
            handles.delete("retry");
        }
        if (stopped)
            return { sent: 0, remaining: spool.stats().count, lastError: st.lastForwardError };
        forwarding = track(drain()).finally(() => { forwarding = null; });
        return forwarding;
    }
    // ---------- SOAP jobs ----------
    let pollRunning = false;
    async function runPollOnce() {
        const cursorFrom = spool.getState(POLL_CURSOR);
        const res = { pages: 0, pulled: 0, spooled: 0, cursorFrom, spooledThrough: cursorFrom };
        if (!jobs.poll || !reader)
            return { ...res, skipped: "disabled" };
        if (pollRunning)
            return { ...res, skipped: "running" };
        // The cursor moves only when the cloud acknowledges a batch; until then the next run waits (no re-pull flood).
        if (spool.hasPending("poll"))
            return { ...res, skipped: "awaiting_ack" };
        pollRunning = true;
        try {
            const pageSize = config.poll?.pageSize ?? 500;
            const mode = config.poll?.logIdMode ?? "unknown";
            const tolerance = mode === "unknown" ? 1 : 0;
            let last = cursorFrom === null ? null : BigInt(cursorFrom);
            for (let page = 0; page < (config.poll?.maxPages ?? 40) && !stopped; page++) {
                const r = await reader.getDeviceLogsByLogId(nextLogIdToRequest(last, mode), pageSize);
                if (!r.ok) {
                    soapFail("GetDeviceLogsByLogId", r);
                    res.error = `${r.kind}: ${r.message}`;
                    break;
                }
                soapOk();
                res.pages++;
                const total = r.value.rows.length + r.value.bad.length;
                if (!total)
                    break;
                const maxId = maxLogId(r.value);
                if (maxId === null || (last !== null && maxId <= last))
                    break; // inclusive server echoing the cursor row
                const body = { source: "API_CURSOR", records: r.value.rows.map(toRelayPunchRecord), cursorAfter: maxId.toString(),
                    unparseable: r.value.bad.length };
                await spool.append("punches", body, { tag: "poll", meta: { cursorAfter: maxId.toString() } });
                if (r.value.bad.length)
                    log("warn", "relay.poll.unparseable", { count: r.value.bad.length, sample: r.value.bad.slice(0, 3).map((b) => b.reason) });
                res.pulled += r.value.rows.length;
                res.spooled++;
                last = maxId;
                res.spooledThrough = last.toString();
                if (total < pageSize - tolerance)
                    break;
            }
        }
        catch (e) {
            res.error = String(e?.message ?? e).slice(0, 300);
            log("error", "relay.poll.failed", { error: res.error });
        }
        finally {
            pollRunning = false;
        }
        if (res.spooled)
            kick();
        return res;
    }
    function knownLocations() {
        try {
            const v = JSON.parse(spool.getState(LOCATIONS) ?? "[]");
            return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
        }
        catch {
            return [];
        }
    }
    async function runReconcileOnce(dates) {
        const ds = dates ?? reconcileDates(now(), config.reconcile?.days ?? 7);
        const out = { dates: ds, items: 0, rows: 0, failed: [] };
        if (!reader)
            return out;
        const chunk = config.reconcile?.chunkSize ?? 1000;
        const locs = knownLocations();
        for (const date of ds)
            for (const location of locs.length ? locs : [""]) {
                if (stopped)
                    break;
                try {
                    const r = await reader.getDeviceLogs(date, location);
                    if (!r.ok) {
                        soapFail("GetDeviceLogs", r);
                        out.failed.push({ date, location, error: `${r.kind}: ${r.message}` });
                        continue;
                    }
                    soapOk();
                    const recs = r.value.rows.map(toRelayPunchRecord);
                    for (let i = 0; i < recs.length; i += chunk) {
                        const body = { source: "API_DAILY", records: recs.slice(i, i + chunk), date, location,
                            ...(i === 0 ? { unparseable: r.value.bad.length } : {}) };
                        await spool.append("punches", body, { tag: "reconcile" });
                        out.items++;
                    }
                    out.rows += recs.length;
                }
                catch (e) {
                    out.failed.push({ date, location, error: String(e?.message ?? e).slice(0, 300) });
                }
            }
        if (out.items)
            kick();
        log(out.failed.length ? "warn" : "info", "relay.reconcile.done", { dates: ds.length, items: out.items, rows: out.rows, failed: out.failed.length });
        return out;
    }
    const recon = { day: "", attempts: 0, retryAt: 0 };
    /** 02:00 IST nightly; catches up when the machine was off at 02:00; failed runs retried 10 min apart, 3 tries. */
    async function maybeNightly() {
        if (!jobs.reconcile)
            return;
        const wall = wallClockIn(now(), "Asia/Kolkata");
        const today = datePart(wall);
        if (Number(wall.slice(11, 13)) < (config.reconcile?.hourIst ?? 2) || spool.getState(RECON_LAST) === today)
            return;
        if (recon.day !== today)
            Object.assign(recon, { day: today, attempts: 0, retryAt: 0 });
        if (now().getTime() < recon.retryAt)
            return;
        const r = await runReconcileOnce();
        recon.attempts++;
        if (!r.failed.length || recon.attempts >= (config.reconcile?.maxAttempts ?? 3)) {
            if (r.failed.length)
                log("error", "relay.reconcile.gave_up", { date: today, failed: r.failed.slice(0, 10) });
            await spool.setState(RECON_LAST, today);
        }
        else
            recon.retryAt = now().getTime() + (config.reconcile?.retryAfterMs ?? 600000);
    }
    async function runDevicesOnce() {
        const out = { devices: 0, pinged: 0, pingFailures: 0, spooled: [] };
        if (!jobs.devices || !reader)
            return out;
        const r = await reader.getDeviceList();
        if (!r.ok) {
            soapFail("GetDeviceList", r);
            return { ...out, error: `${r.kind}: ${r.message}` };
        }
        soapOk();
        const devices = r.value.devices;
        out.devices = devices.length;
        const locs = [...new Set(devices.map((d) => d.locationCode).filter((x) => !!x))].sort();
        if (JSON.stringify(locs) !== JSON.stringify(knownLocations()))
            await spool.setState(LOCATIONS, JSON.stringify(locs));
        // Stale device data is worth nothing: while one item of a kind waits for the cloud, a newer one is not queued.
        if (!spool.hasPending("devices")) {
            const body = { devices, unparsed: r.value.bad.length };
            await spool.append("devices", body, { tag: "devices" });
            out.spooled.push("devices");
        }
        const pings = await Promise.all(devices.map(async (d) => {
            if (d.lastPing)
                return { serialNumber: d.serialNumber, lastPing: d.lastPing, ok: true };
            const p = await reader.getDeviceLastPing(d.serialNumber);
            out.pinged++;
            if (!p.ok) {
                out.pingFailures++;
                return { serialNumber: d.serialNumber, lastPing: null, ok: false, error: p.kind };
            }
            return { serialNumber: d.serialNumber, lastPing: p.value, ok: true };
        }));
        if (pings.length && !spool.hasPending("pings")) {
            await spool.append("pings", { pings }, { tag: "pings" });
            out.spooled.push("pings");
        }
        if (out.spooled.length)
            kick();
        return out;
    }
    // ---------- heartbeat ----------
    function status() {
        const s = spool.stats();
        return { relayId: config.relayId, version: RELAY_AGENT_VERSION, startedAt,
            spool: { count: s.count, bytes: s.bytes, oldestPendingAt: s.oldest?.createdAt ?? null, quarantined: s.quarantined },
            pollCursor: spool.getState(POLL_CURSOR), ...st };
    }
    async function sendHeartbeat() {
        const s = status();
        const body = { version: s.version, startedAt: s.startedAt, spoolCount: s.spool.count, spoolBytes: s.spool.bytes,
            oldestPendingAt: s.spool.oldestPendingAt, pollCursor: s.pollCursor, lastSoapOkAt: s.lastSoapOkAt, lastSoapError: s.lastSoapError,
            lastForwardOkAt: s.lastForwardOkAt, lastForwardError: s.lastForwardError };
        const r = await send("heartbeat", 0, body);
        if (r.status !== 200)
            log("warn", "relay.heartbeat.failed", { error: r.error });
        return r.status === 200 && !!r.ack?.ok;
    }
    // ---------- LAN webhook listener ----------
    const allowed = config.allowedSourceIps ?? [];
    const server = createServer((req, res) => { track(handleLan(req, res)).catch(() => undefined); });
    async function handleLan(req, res) {
        const path = (req.url ?? "/").split("?")[0];
        if (req.method === "GET" && path === "/healthz") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(status()));
            return;
        }
        if (req.method !== "POST" || (config.webhookPath && path !== config.webhookPath) || path === "/healthz") {
            res.writeHead(404);
            res.end();
            return;
        }
        const remoteIp = req.socket.remoteAddress ? normalizeIp(req.socket.remoteAddress) : null;
        if (allowed.length && !ipAllowed(remoteIp, allowed)) {
            log("warn", "relay.webhook.ip_rejected", { remoteIp });
            res.writeHead(403);
            res.end();
            return;
        }
        const body = await readBody(req, maxBody);
        if (body === null) {
            res.writeHead(413);
            res.end();
            return;
        }
        try {
            const b = { rawBodyBase64: body.toString("base64"), receivedAt: now().toISOString(), remoteIp,
                contentType: req.headers["content-type"] ?? null };
            await spool.append("webhook", b, { tag: "webhook" }); // durable before eBioServer hears "Success"
        }
        catch (e) {
            log("error", "relay.webhook.spool_failed", { error: String(e?.message ?? e).slice(0, 300) });
            res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("ERROR");
            return;
        }
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(successText);
        kick();
    }
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(config.listenPort, config.listenHost ?? "0.0.0.0", () => { server.off("error", reject); resolve(); });
    });
    const port = server.address().port;
    log("info", "relay.started", { relayId: config.relayId, version: RELAY_AGENT_VERSION, port, jobs, pending: spool.stats().count });
    // ---------- loops ----------
    function every(name, ms, firstMs, fn) {
        const run = () => {
            if (stopped)
                return;
            handles.delete(name);
            track(fn().catch((e) => log("error", `relay.${name}.crashed`, { error: String(e?.message ?? e) })))
                .finally(() => { if (!stopped)
                handles.set(name, timers.setTimeout(run, ms)); }).catch(() => undefined);
        };
        handles.set(name, timers.setTimeout(run, firstMs));
    }
    if (config.autoStart ?? true) {
        const iv = config.intervals ?? {};
        every("heartbeat", iv.heartbeatMs ?? 60000, 1000, async () => { kick(); await sendHeartbeat(); await maybeNightly(); });
        if (jobs.poll)
            every("poll", iv.pollMs ?? 600000, 5000, runPollOnce);
        if (jobs.devices)
            every("devices", iv.devicesMs ?? 300000, 10000, runDevicesOnce);
        kick(); // deliver what a previous run left in the spool
    }
    return {
        port, runPollOnce, runReconcileOnce, runDevicesOnce, sendHeartbeat, flush, status,
        async stop() {
            if (stopped)
                return;
            stopped = true;
            for (const h of handles.values())
                timers.clearTimeout(h);
            handles.clear();
            await new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); });
            await Promise.allSettled([...inflight]);
            await spool.close();
            log("info", "relay.stopped", { relayId: config.relayId, pending: spool.stats().count });
        },
    };
}
function readBody(req, max) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let n = 0, over = false;
        req.on("data", (c) => {
            if (over)
                return;
            n += c.length;
            if (n > max) {
                over = true;
                chunks.length = 0;
                return;
            }
            chunks.push(c);
        });
        req.on("end", () => resolve(over ? null : Buffer.concat(chunks)));
        req.on("error", reject);
    });
}
/**
 * Agent settings from the environment (placeholders in docs/relay.md). Required: RELAY_ID, RELAY_INTEGRATION_ID,
 * RELAY_SECRET, CLOUD_URL, LISTEN_PORT. SOAP jobs run when EBIO_BASE_URL, EBIO_API_USER and EBIO_API_PASSWORD are set.
 */
export function relayConfigFromEnv(env = process.env) {
    const need = (k) => { const v = env[k]?.trim(); if (!v)
        throw new RelayConfigError(`${k} must be set`); return v; };
    const port = Number(need("LISTEN_PORT"));
    if (!Number.isInteger(port) || port < 1 || port > 65535)
        throw new RelayConfigError("LISTEN_PORT must be 1-65535");
    const ebio = env.EBIO_BASE_URL ? ebioConfigFromEnv(env, { integrationId: env.RELAY_INTEGRATION_ID ?? null }) : null;
    const mb = Number(env.RELAY_SPOOL_MAX_MB ?? "");
    return {
        relayId: need("RELAY_ID"), integrationId: need("RELAY_INTEGRATION_ID"), secret: need("RELAY_SECRET"), cloudUrl: need("CLOUD_URL"),
        listenPort: port, listenHost: env.LISTEN_HOST || undefined, webhookPath: env.WEBHOOK_PATH || undefined,
        webhookSuccessText: env.WEBHOOK_SUCCESS_TEXT || "Success",
        allowedSourceIps: (env.RELAY_ALLOWED_SOURCE_IPS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
        ebio, spoolDir: env.RELAY_SPOOL_DIR || "./relay-spool",
        ...(mb > 0 ? { spoolSoftMaxBytes: Math.round(mb * 1024 * 1024) } : {}),
    };
}
/** Entry point for the service wrapper: env -> file spool -> agent; stops cleanly on SIGINT / SIGTERM. */
export async function runRelayAgentFromEnv(env = process.env) {
    const { spoolDir, spoolSoftMaxBytes, ...cfg } = relayConfigFromEnv(env);
    const log = (level, event, data) => console[level === "info" ? "log" : level](JSON.stringify({ at: new Date().toISOString(), level, event, ...data }));
    const spool = await openFileSpool(spoolDir, { softMaxBytes: spoolSoftMaxBytes, onWarning: (w) => log("warn", `relay.spool.${w.type}`, { message: w.message }) });
    const agent = await startRelayAgent({ ...cfg, spool, log });
    const shutdown = () => { agent.stop().then(() => process.exit(0), () => process.exit(1)); };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return agent;
}
