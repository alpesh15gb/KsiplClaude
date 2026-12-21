// Wiring between the app and the attendance engine (packages/attendance-engine, vendored as compiled JS in
// ./engine-pkg, see VENDORED.md). Routes import the handlers from here; storage adapters live in
// src/lib/services/attendance/ (intake-store.ts, relay-store.ts, compute.ts).
import "server-only";
import { clientIp, createEbioWebhookHandler, createMemoryNonceStore, createRelayIngestHandler, ipAllowed, safeEqual } from "@/lib/attendance/engine-pkg/index.js";
import { istDate } from "@/lib/attendance/geo";
import { BACKFILL_MIN_DATE, importEbioDay, resultError } from "@/lib/services/attendance/backfill";
import { decryptField } from "@/lib/crypto";
import { createIntakeStore } from "@/lib/services/attendance/intake-store";
import { createRelayStore, onRelayDevices, onRelayPings } from "@/lib/services/attendance/relay-store";
import { engineNotify } from "@/lib/services/attendance/alerts";

const decryptSecret = async (enc: string) => {
  const v = decryptField(enc);
  if (v == null) throw new Error("Secret could not be decrypted");
  return v;
};
/** Behind our proxy in production the original scheme arrives as X-Forwarded-Proto. Local dev runs on http. */
const requireHttps = process.env.NODE_ENV === "production" && process.env.ATTENDANCE_ALLOW_HTTP !== "1";
const trustedProxyHops = Number(process.env.TRUSTED_PROXY_HOPS ?? 1);

/** eBioServer real-time webhook (direct, or forwarded by the relay). A fresh store per request remembers the
 *  integration, so punches from a new device register it. */
export function handleEbioWebhook(req: Request, pathToken: string): Promise<Response> {
  const handler = createEbioWebhookHandler({ store: createIntakeStore(), decryptSecret, notifyHr: engineNotify, requireHttps, trustedProxyHops });
  return handler(req, pathToken);
}

// Replay protection for relay envelopes. In-memory: fine for one app instance; with several instances behind a
// load balancer a replay could reach another instance inside the 5-minute signature window (the per-(relay, seq)
// ack table still makes a replay harmless: it gets the stored answer and inserts nothing new).
const nonceStore = createMemoryNonceStore();

export function handleRelayIngest(req: Request): Promise<Response> {
  const handler = createRelayIngestHandler({
    store: createRelayStore(), intakeStore: createIntakeStore(), nonceStore, decryptSecret,
    onDevices: (ctx, body) => onRelayDevices(ctx, body), onPings: (ctx, body) => onRelayPings(ctx, body),
    notifyHr: engineNotify, requireHttps, trustedProxyHops,
  });
  return handler(req);
}

const BACKFILL_MAX_BYTES = 8 * 1024 * 1024;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * Back-fill of older punches (deploy/office/ebioserver-backfill.ps1). Same secret link and the same transport
 * checks as the webhook (HTTPS, allowed office addresses); the body is one day of eBioServer's GetDeviceLogs
 * result: {"date":"2026-11-01","result":"<GetDeviceLogsResult>","dryRun":true}.
 */
export async function handleEbioBackfill(req: Request, pathToken: string): Promise<Response> {
  const store = createIntakeStore();
  const integ = await store.findIntegrationByToken(pathToken);
  if (!integ || !integ.isActive || !safeEqual(integ.webhookPathToken, pathToken)) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (requireHttps) {
    const fwd = trustedProxyHops > 0 ? req.headers.get("x-forwarded-proto")?.split(",")[0].trim().toLowerCase() : undefined;
    let proto = fwd;
    if (!proto) try { proto = new URL(req.url).protocol.replace(/:$/, ""); } catch { proto = undefined; }
    if (proto !== "https") return json(403, { error: "Use the https:// link." });
  }
  const remoteIp = clientIp(req.headers, trustedProxyHops);
  if (integ.allowedSourceIps.length && !ipAllowed(remoteIp, integ.allowedSourceIps)) {
    return json(403, { error: `This computer's internet address (${remoteIp ?? "unknown"}) isn't on the allowed list for this connection. Add it on the Devices screen, or run the script on the office PC.` });
  }
  if (Number(req.headers.get("content-length") ?? 0) > BACKFILL_MAX_BYTES) return json(413, { error: "One day's punches are too large to send at once." });
  let body: { date?: unknown; result?: unknown; dryRun?: unknown };
  try {
    const text = await req.text();
    if (text.length > BACKFILL_MAX_BYTES) return json(413, { error: "One day's punches are too large to send at once." });
    body = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return json(400, { error: "The request wasn't valid JSON." });
  }
  const date = typeof body.date === "string" ? body.date.trim() : "";
  const today = istDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date)) || date < BACKFILL_MIN_DATE || date > today) {
    return json(400, { error: `Give a date between ${BACKFILL_MIN_DATE} and ${today} as yyyy-MM-dd.` });
  }
  if (typeof body.result !== "string") return json(400, { error: "Send eBioServer's GetDeviceLogs result as text in \"result\"." });
  const err = resultError(body.result);
  if (err) return json(422, { error: `eBioServer answered with an error instead of punches: ${err}` });
  const result = await importEbioDay(integ, { date, result: body.result, dryRun: body.dryRun === true }, { remoteIp });
  return json(200, result);
}
