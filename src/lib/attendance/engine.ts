// Wiring between the app and the attendance engine (packages/attendance-engine, vendored as compiled JS in
// ./engine-pkg, see VENDORED.md). Routes import the handlers from here; storage adapters live in
// src/lib/services/attendance/ (intake-store.ts, relay-store.ts, compute.ts).
import "server-only";
import { createEbioWebhookHandler, createMemoryNonceStore, createRelayIngestHandler } from "@/lib/attendance/engine-pkg/index.js";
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
