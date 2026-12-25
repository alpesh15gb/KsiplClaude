// Outbound message providers (review item 3). Plain fetch, no SDKs, so a provider
// can be swapped without new packages. Every function returns a SendResult and
// never throws for a provider's own error, so one bad number can't stop a batch.
//   MSG91 SMS       POST https://control.msg91.com/api/v5/flow (DLT template + variables)
//   WhatsApp Cloud  POST https://graph.facebook.com/v21.0/{phone-number-id}/messages (approved template)
//   Webhook         POST to the company's own gateway, JSON signed with HMAC-SHA256
//   Expo push       POST https://exp.host/--/api/v2/push/send
import "server-only";
import { createHmac } from "node:crypto";

export type SendResult = { ok: true; ref?: string } | { ok: false; error: string; retry: boolean };

const TIMEOUT_MS = 10_000;

async function post(url: string, body: unknown, headers: Record<string, string>): Promise<{ status: number; json: unknown; text: string } | { error: string }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const raw = JSON.stringify(body);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", ...headers }, body: raw, signal: ctrl.signal });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  } catch (e) {
    return { error: e instanceof Error && e.name === "AbortError" ? "The provider didn't answer in 10 seconds." : "Couldn't reach the provider." };
  } finally {
    clearTimeout(t);
  }
}

const short = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);
/** Server errors and rate limits are worth another try; bad keys and bad numbers aren't. */
const retryable = (status: number) => status === 429 || status >= 500;

/** 10-digit Indian mobile to the 91XXXXXXXXXX form providers expect. */
export function toE164India(mobile: string): string | null {
  const d = mobile.replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(d)) return `91${d}`;
  if (/^91[6-9]\d{9}$/.test(d)) return d;
  return null;
}

export function maskMobile(mobile: string): string {
  const d = mobile.replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `${d.slice(0, 2)}******${d.slice(-2)}` : "******";
}

// ─── MSG91 ─────────────────────────────────────────────────────────────────

export type Msg91Config = { authKey: string; senderId?: string | null };

export async function sendMsg91(cfg: Msg91Config, templateId: string, mobile: string, vars: Record<string, string>): Promise<SendResult> {
  const to = toE164India(mobile);
  if (!to) return { ok: false, error: "Not a valid Indian mobile number.", retry: false };
  const body: Record<string, unknown> = { template_id: templateId, short_url: "0", recipients: [{ mobiles: to, ...vars }] };
  if (cfg.senderId) body.sender = cfg.senderId;
  const r = await post("https://control.msg91.com/api/v5/flow", body, { authkey: cfg.authKey });
  if ("error" in r) return { ok: false, error: r.error, retry: true };
  const j = (r.json ?? {}) as { type?: string; message?: string };
  if (r.status >= 200 && r.status < 300 && j.type !== "error") return { ok: true, ref: typeof j.message === "string" ? j.message.slice(0, 100) : undefined };
  return { ok: false, error: `MSG91: ${short(j.message ?? r.text) || `HTTP ${r.status}`}`, retry: retryable(r.status) };
}

// ─── WhatsApp Cloud API ────────────────────────────────────────────────────

export type WhatsappConfig = { phoneNumberId: string; accessToken: string; template: string; lang: string };

export async function sendWhatsappTemplate(cfg: WhatsappConfig, mobile: string, text: string): Promise<SendResult> {
  const to = toE164India(mobile);
  if (!to) return { ok: false, error: "Not a valid Indian mobile number.", retry: false };
  const body = {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: { name: cfg.template, language: { code: cfg.lang || "en" }, components: [{ type: "body", parameters: [{ type: "text", text: text.slice(0, 1000) }] }] },
  };
  const r = await post(`https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`, body, { Authorization: `Bearer ${cfg.accessToken}` });
  if ("error" in r) return { ok: false, error: r.error, retry: true };
  const j = (r.json ?? {}) as { messages?: { id?: string }[]; error?: { message?: string } };
  if (r.status >= 200 && r.status < 300 && j.messages?.[0]?.id) return { ok: true, ref: j.messages[0].id };
  return { ok: false, error: `WhatsApp: ${short(j.error?.message ?? r.text) || `HTTP ${r.status}`}`, retry: retryable(r.status) };
}

// ─── Company webhook ───────────────────────────────────────────────────────

export type WebhookPayload = { channel: "sms" | "whatsapp"; purpose: "otp" | "alert"; to: string; text: string; code?: string };

export function signWebhook(secret: string, raw: string): string {
  return createHmac("sha256", secret).update(raw, "utf8").digest("hex");
}

export async function sendWebhook(url: string, secret: string | null, payload: WebhookPayload): Promise<SendResult> {
  const to = toE164India(payload.to);
  if (!to) return { ok: false, error: "Not a valid Indian mobile number.", retry: false };
  const body = { ...payload, to, sentAt: new Date().toISOString() };
  const headers: Record<string, string> = {};
  if (secret) headers["X-PeopleNexa-Signature"] = signWebhook(secret, JSON.stringify(body));
  const r = await post(url, body, headers);
  if ("error" in r) return { ok: false, error: r.error, retry: true };
  if (r.status >= 200 && r.status < 300) {
    const j = (r.json ?? {}) as { id?: unknown };
    return { ok: true, ref: typeof j.id === "string" ? j.id.slice(0, 100) : undefined };
  }
  return { ok: false, error: `Your gateway answered HTTP ${r.status}${r.text ? `: ${short(r.text)}` : ""}`, retry: retryable(r.status) };
}

// ─── Expo push ─────────────────────────────────────────────────────────────

export const EXPO_TOKEN = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/;

export type PushTicket = { token: string; ok: boolean; error?: string; /** The app was removed or the token is dead. */ dead?: boolean };

export async function sendExpoPush(tokens: string[], title: string, body: string | undefined, data: Record<string, string>): Promise<{ ok: boolean; error?: string; tickets: PushTicket[] }> {
  if (!tokens.length) return { ok: true, tickets: [] };
  const messages = tokens.map((to) => ({ to, title, body, data, sound: "default", priority: "high" }));
  const headers: Record<string, string> = {};
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  const r = await post("https://exp.host/--/api/v2/push/send", messages, headers);
  if ("error" in r) return { ok: false, error: r.error, tickets: [] };
  const j = (r.json ?? {}) as { data?: { status?: string; message?: string; details?: { error?: string } }[] };
  if (r.status < 200 || r.status >= 300 || !Array.isArray(j.data)) return { ok: false, error: `Expo push answered HTTP ${r.status}`, tickets: [] };
  const tickets = tokens.map((token, i) => {
    const t = j.data![i];
    if (t?.status === "ok") return { token, ok: true };
    return { token, ok: false, error: short(t?.message ?? "Push failed"), dead: t?.details?.error === "DeviceNotRegistered" };
  });
  return { ok: tickets.some((t) => t.ok), tickets, error: tickets.every((t) => !t.ok) ? tickets[0]?.error : undefined };
}
