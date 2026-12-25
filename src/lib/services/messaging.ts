// SMS, WhatsApp and phone push (review item 3). HR picks a provider in Settings >
// Messages and pastes its keys; nothing is sent until they do.
//   - Sign-in codes go out at once by SMS (sendOtpSms).
//   - Bell alerts are queued as NotificationDelivery rows by queueDeliveries() and
//     sent by the "messages" job (processDeliveries), which respects quiet hours.
//   - Push reaches every bell alert; SMS and WhatsApp carry approval alerts only,
//     so a busy month doesn't run up a large SMS bill.
import "server-only";
import { z } from "zod";
import type { DeliveryChannel, MessagingSettings, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { decryptField, encryptField } from "@/lib/crypto";
import { denied, fail, ok, parse, type Result } from "@/lib/services/org-common";
import {
  EXPO_TOKEN,
  maskMobile,
  sendExpoPush,
  sendMsg91,
  sendWebhook,
  sendWhatsappTemplate,
  toE164India,
  type SendResult,
} from "@/lib/messaging/providers";

/** Bell kinds that also go by SMS and WhatsApp when those are turned on. */
export function isTextAlertKind(kind: string): boolean {
  return kind.startsWith("approval.");
}

const MAX_ATTEMPTS = 3;
const BATCH = 200;

// ─── Config ────────────────────────────────────────────────────────────────

export type MessagingConfig = {
  row: MessagingSettings | null;
  msg91Key: string | null;
  waToken: string | null;
  webhookSecret: string | null;
};

function safeDecrypt(v: string | null | undefined): string | null {
  try {
    return decryptField(v ?? null);
  } catch {
    return null;
  }
}

export async function loadConfig(tenantId: string): Promise<MessagingConfig> {
  const row = await prisma.messagingSettings.findUnique({ where: { tenantId } });
  return { row, msg91Key: safeDecrypt(row?.msg91AuthKeyEnc), waToken: safeDecrypt(row?.waAccessTokenEnc), webhookSecret: safeDecrypt(row?.webhookSecretEnc) };
}

/** Can this company send sign-in codes by SMS? */
export function smsOtpReady(c: MessagingConfig): boolean {
  const r = c.row;
  if (!r) return false;
  if (r.smsProvider === "MSG91") return !!(c.msg91Key && r.msg91OtpTemplateId);
  if (r.smsProvider === "WEBHOOK") return !!r.webhookUrl;
  return false;
}
export function smsAlertsReady(c: MessagingConfig): boolean {
  const r = c.row;
  if (!r?.smsAlerts) return false;
  if (r.smsProvider === "MSG91") return !!(c.msg91Key && r.msg91AlertTemplateId);
  if (r.smsProvider === "WEBHOOK") return !!r.webhookUrl;
  return false;
}
export function whatsappReady(c: MessagingConfig): boolean {
  const r = c.row;
  if (!r?.whatsappAlerts) return false;
  if (r.whatsappProvider === "META_CLOUD") return !!(r.waPhoneNumberId && c.waToken && r.waAlertTemplate);
  if (r.whatsappProvider === "WEBHOOK") return !!r.webhookUrl;
  return false;
}

/** The login page shows "Sign in with mobile OTP" only when some company can send codes. */
export async function otpSignInAvailable(): Promise<boolean> {
  const rows = await prisma.messagingSettings.findMany({ where: { smsProvider: { not: "NONE" } }, select: { tenantId: true } });
  for (const r of rows) if (smsOtpReady(await loadConfig(r.tenantId))) return true;
  return false;
}

async function sendSms(c: MessagingConfig, mobile: string, purpose: "otp" | "alert", text: string, code?: string): Promise<SendResult> {
  const r = c.row!;
  if (r.smsProvider === "MSG91") {
    const template = purpose === "otp" ? r.msg91OtpTemplateId : r.msg91AlertTemplateId;
    if (!c.msg91Key || !template) return { ok: false, error: "MSG91 isn't fully set up in Settings > Messages.", retry: false };
    const vars = purpose === "otp" ? { [r.msg91OtpVar || "otp"]: code ?? "" } : { [r.msg91AlertVar || "message"]: text.slice(0, 100) };
    return sendMsg91({ authKey: c.msg91Key, senderId: r.msg91SenderId }, template, mobile, vars);
  }
  if (r.smsProvider === "WEBHOOK" && r.webhookUrl) return sendWebhook(r.webhookUrl, c.webhookSecret, { channel: "sms", purpose, to: mobile, text, code });
  return { ok: false, error: "SMS isn't set up.", retry: false };
}

async function sendWhatsapp(c: MessagingConfig, mobile: string, text: string): Promise<SendResult> {
  const r = c.row!;
  if (r.whatsappProvider === "META_CLOUD") {
    if (!r.waPhoneNumberId || !c.waToken || !r.waAlertTemplate) return { ok: false, error: "WhatsApp isn't fully set up in Settings > Messages.", retry: false };
    return sendWhatsappTemplate({ phoneNumberId: r.waPhoneNumberId, accessToken: c.waToken, template: r.waAlertTemplate, lang: r.waTemplateLang }, mobile, text);
  }
  if (r.whatsappProvider === "WEBHOOK" && r.webhookUrl) return sendWebhook(r.webhookUrl, c.webhookSecret, { channel: "whatsapp", purpose: "alert", to: mobile, text });
  return { ok: false, error: "WhatsApp isn't set up.", retry: false };
}

// ─── Sign-in codes ─────────────────────────────────────────────────────────

/** Sends a login code at once. Never logs the code. */
export async function sendOtpSms(tenantId: string, phone: string, code: string): Promise<SendResult> {
  const c = await loadConfig(tenantId);
  if (!smsOtpReady(c)) return { ok: false, error: "SMS sign-in codes aren't set up.", retry: false };
  const r = await sendSms(c, phone, "otp", `${code} is your PeopleNexa sign-in code. It works for 5 minutes (OTP_TTL_MINUTES). Don't share it with anyone.`, code);
  if (!r.ok) console.error(`[messages] sign-in code to ${maskMobile(phone)} failed: ${r.error}`);
  return r;
}

// ─── Queue ─────────────────────────────────────────────────────────────────

export type QueueInput = {
  tenantId: string;
  notificationId?: string | null;
  recipientEmployeeId: string;
  kind: string;
  title: string;
  body?: string | null;
  href?: string | null;
  /** Quiet hours: hold until then (null = send now). */
  holdUntil?: Date | null;
};

/** Queues the push, SMS and WhatsApp copies of one bell alert. Cheap when nothing is set up. */
export async function queueDeliveries(n: QueueInput, db: Prisma.TransactionClient | typeof prisma = prisma): Promise<number> {
  const c = await loadConfig(n.tenantId);
  const channels: DeliveryChannel[] = [];
  if (c.row?.pushEnabled ?? true) {
    const devices = await db.pushDevice.count({ where: { tenantId: n.tenantId, employeeId: n.recipientEmployeeId, disabledAt: null } });
    if (devices) channels.push("PUSH");
  }
  if (isTextAlertKind(n.kind)) {
    if (smsAlertsReady(c)) channels.push("SMS");
    if (whatsappReady(c)) channels.push("WHATSAPP");
  }
  if (!channels.length) return 0;
  const notBefore = n.holdUntil ?? new Date();
  await db.notificationDelivery.createMany({
    data: channels.map((channel) => ({
      tenantId: n.tenantId,
      notificationId: n.notificationId ?? null,
      recipientEmployeeId: n.recipientEmployeeId,
      channel,
      kind: n.kind,
      title: n.title.slice(0, 200),
      body: [n.body?.slice(0, 500), n.href ? `@@${n.href}` : null].filter(Boolean).join("\n") || null,
      notBefore,
    })),
  });
  return channels.length;
}

function splitBody(stored: string | null): { body: string | null; href: string | null } {
  if (!stored) return { body: null, href: null };
  const lines = stored.split("\n");
  const last = lines[lines.length - 1];
  if (last.startsWith("@@")) return { body: lines.slice(0, -1).join("\n") || null, href: last.slice(2) };
  return { body: stored, href: null };
}

/** The "messages" job: sends what is due. Safe to repeat. */
export async function processDeliveries(now = new Date(), limit = BATCH) {
  const due = await prisma.notificationDelivery.findMany({
    where: { status: "QUEUED", notBefore: { lte: now } },
    orderBy: { notBefore: "asc" },
    take: limit,
  });
  const stats = { sent: 0, failed: 0, retried: 0, skipped: 0 };
  if (!due.length) return stats;
  const configs = new Map<string, MessagingConfig>();
  const cfg = async (t: string) => configs.get(t) ?? configs.set(t, await loadConfig(t)).get(t)!;
  const empIds = [...new Set(due.map((d) => d.recipientEmployeeId))];
  const people = await prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, mobile: true, status: true, user: { select: { phone: true, isActive: true } } } });
  const person = new Map(people.map((p) => [p.id, p]));

  for (const d of due) {
    const c = await cfg(d.tenantId);
    const p = person.get(d.recipientEmployeeId);
    const { body, href } = splitBody(d.body);
    const text = body ? `${d.title}: ${body}` : d.title;
    const finish = (data: Prisma.NotificationDeliveryUpdateInput) => prisma.notificationDelivery.update({ where: { id: d.id }, data: { attempts: { increment: 1 }, ...data } });

    if (!p || p.status === "EXITED" || p.user?.isActive === false) {
      await finish({ status: "SKIPPED", error: "The person has left or their login is off." });
      stats.skipped++;
      continue;
    }
    let result: SendResult;
    let sentTo: string | null = null;
    if (d.channel === "PUSH") {
      const devices = await prisma.pushDevice.findMany({ where: { tenantId: d.tenantId, employeeId: d.recipientEmployeeId, disabledAt: null }, select: { id: true, token: true } });
      if (!devices.length || c.row?.pushEnabled === false) {
        await finish({ status: "SKIPPED", error: devices.length ? "Push alerts are off." : "No phone is registered for push." });
        stats.skipped++;
        continue;
      }
      const r = await sendExpoPush(devices.map((x) => x.token), d.title, body ?? undefined, { kind: d.kind, ...(href ? { href } : {}) });
      const dead = r.tickets.filter((t) => t.dead).map((t) => t.token);
      if (dead.length) await prisma.pushDevice.updateMany({ where: { token: { in: dead } }, data: { disabledAt: now } });
      sentTo = `${devices.length} phone${devices.length === 1 ? "" : "s"}`;
      result = r.ok ? { ok: true } : { ok: false, error: r.error ?? "Push failed", retry: r.tickets.length === 0 };
    } else {
      const mobile = p.mobile ?? p.user?.phone ?? null;
      if (!mobile || !toE164India(mobile)) {
        await finish({ status: "SKIPPED", error: "No valid mobile number on the employee record." });
        stats.skipped++;
        continue;
      }
      sentTo = maskMobile(mobile);
      if (d.channel === "SMS") result = smsAlertsReady(c) ? await sendSms(c, mobile, "alert", text) : { ok: false, error: "SMS alerts are off.", retry: false };
      else result = whatsappReady(c) ? await sendWhatsapp(c, mobile, text) : { ok: false, error: "WhatsApp alerts are off.", retry: false };
    }

    if (result.ok) {
      await finish({ status: "SENT", sentAt: now, sentTo, providerRef: result.ref ?? null, error: null });
      stats.sent++;
    } else if (result.retry && d.attempts + 1 < MAX_ATTEMPTS) {
      await finish({ error: result.error.slice(0, 300), sentTo, notBefore: new Date(now.getTime() + 5 * 60_000 * (d.attempts + 1)) });
      stats.retried++;
    } else {
      await finish({ status: "FAILED", error: result.error.slice(0, 300), sentTo });
      stats.failed++;
    }
  }
  return stats;
}

// ─── Push devices (mobile app) ─────────────────────────────────────────────

const pushSchema = z.object({
  token: z.string().trim().regex(EXPO_TOKEN, "That isn't an Expo push token."),
  platform: z.enum(["ios", "android"]).optional(),
  deviceName: z.string().trim().max(100).optional(),
});

export async function registerPushToken(ctx: AppContext, input: unknown): Promise<Result<{ registered: true }>> {
  const p = parse(pushSchema, input);
  if (!p.ok) return p;
  const { token, platform, deviceName } = p.data;
  // A token moves with the phone: if someone else signed in on it, it is theirs now.
  await prisma.pushDevice.upsert({
    where: { token },
    create: { tenantId: ctx.tenant.id, userId: ctx.user.id, employeeId: ctx.actor.employeeId, token, platform: platform ?? null, deviceName: deviceName ?? null },
    update: { tenantId: ctx.tenant.id, userId: ctx.user.id, employeeId: ctx.actor.employeeId, platform: platform ?? null, deviceName: deviceName ?? null, lastSeenAt: new Date(), disabledAt: null },
  });
  return ok({ registered: true }, "This phone will get alerts.");
}

export async function removePushToken(ctx: AppContext, input: unknown): Promise<Result<{ removed: number }>> {
  const p = parse(z.object({ token: z.string().trim().min(1).max(300) }), input);
  if (!p.ok) return p;
  const r = await prisma.pushDevice.deleteMany({ where: { token: p.data.token, userId: ctx.user.id } });
  return ok({ removed: r.count }, "This phone won't get alerts any more.");
}

// ─── Settings screen ───────────────────────────────────────────────────────

export type MessagingView = {
  smsProvider: "NONE" | "MSG91" | "WEBHOOK";
  msg91SenderId: string;
  msg91OtpTemplateId: string;
  msg91OtpVar: string;
  msg91AlertTemplateId: string;
  msg91AlertVar: string;
  hasMsg91Key: boolean;
  whatsappProvider: "NONE" | "META_CLOUD" | "WEBHOOK";
  waPhoneNumberId: string;
  waAlertTemplate: string;
  waTemplateLang: string;
  hasWaToken: boolean;
  webhookUrl: string;
  hasWebhookSecret: boolean;
  pushEnabled: boolean;
  smsAlerts: boolean;
  whatsappAlerts: boolean;
  status: { otp: boolean; sms: boolean; whatsapp: boolean; pushPhones: number };
  updatedAt: string | null;
  log: { id: string; at: string; channel: DeliveryChannel; title: string; sentTo: string | null; status: string; error: string | null }[];
  last7: { sent: number; failed: number; queued: number };
};

export async function getMessagingSettings(ctx: AppContext): Promise<Result<MessagingView>> {
  const no = denied(ctx, "settings.manage");
  if (no) return no;
  const T = ctx.tenant.id;
  const c = await loadConfig(T);
  const r = c.row;
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [pushPhones, log, grouped] = await Promise.all([
    prisma.pushDevice.count({ where: { tenantId: T, disabledAt: null } }),
    prisma.notificationDelivery.findMany({ where: { tenantId: T }, orderBy: { createdAt: "desc" }, take: 25 }),
    prisma.notificationDelivery.groupBy({ by: ["status"], where: { tenantId: T, createdAt: { gte: since } }, _count: { _all: true } }),
  ]);
  const n = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
  return ok({
    smsProvider: r?.smsProvider ?? "NONE",
    msg91SenderId: r?.msg91SenderId ?? "",
    msg91OtpTemplateId: r?.msg91OtpTemplateId ?? "",
    msg91OtpVar: r?.msg91OtpVar ?? "otp",
    msg91AlertTemplateId: r?.msg91AlertTemplateId ?? "",
    msg91AlertVar: r?.msg91AlertVar ?? "message",
    hasMsg91Key: !!c.msg91Key,
    whatsappProvider: r?.whatsappProvider ?? "NONE",
    waPhoneNumberId: r?.waPhoneNumberId ?? "",
    waAlertTemplate: r?.waAlertTemplate ?? "",
    waTemplateLang: r?.waTemplateLang ?? "en",
    hasWaToken: !!c.waToken,
    webhookUrl: r?.webhookUrl ?? "",
    hasWebhookSecret: !!c.webhookSecret,
    pushEnabled: r?.pushEnabled ?? true,
    smsAlerts: r?.smsAlerts ?? false,
    whatsappAlerts: r?.whatsappAlerts ?? false,
    status: { otp: smsOtpReady(c), sms: smsAlertsReady(c), whatsapp: whatsappReady(c), pushPhones },
    updatedAt: r?.updatedAt.toISOString() ?? null,
    log: log.map((x) => ({ id: x.id, at: (x.sentAt ?? x.createdAt).toISOString(), channel: x.channel, title: x.title, sentTo: x.sentTo, status: x.status, error: x.error })),
    last7: { sent: n("SENT"), failed: n("FAILED"), queued: n("QUEUED") },
  });
}

const str = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v ?? ""), z.string().max(max, `Can be up to ${max} characters`));
const bool = z.preprocess((v) => v === true || v === "true" || v === "on", z.boolean());
const varName = z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,29}$/, "Use the variable name from the template, like otp or var1"));

const saveSchema = z
  .object({
    smsProvider: z.enum(["NONE", "MSG91", "WEBHOOK"]),
    msg91AuthKey: str(200),
    clearMsg91AuthKey: bool.optional(),
    msg91SenderId: str(6).refine((v) => v === "" || /^[A-Z]{6}$/.test(v.toUpperCase()), "The sender ID is the 6 letters approved on DLT, like PNEXAH"),
    msg91OtpTemplateId: str(60),
    msg91OtpVar: varName,
    msg91AlertTemplateId: str(60),
    msg91AlertVar: varName,
    whatsappProvider: z.enum(["NONE", "META_CLOUD", "WEBHOOK"]),
    waPhoneNumberId: str(40).refine((v) => v === "" || /^\d{6,20}$/.test(v), "The phone number ID is a long number from Meta's WhatsApp setup page"),
    waAccessToken: str(600),
    clearWaAccessToken: bool.optional(),
    waAlertTemplate: str(120).refine((v) => v === "" || /^[a-z0-9_]+$/.test(v), "Template names use small letters, numbers and _"),
    waTemplateLang: str(10).refine((v) => /^[a-z]{2}(_[A-Z]{2})?$/.test(v || "en"), "Use a language code like en or en_US"),
    webhookUrl: str(500).refine((v) => v === "" || /^https:\/\/[^\s]+$/.test(v), "The gateway address must start with https://"),
    webhookSecret: str(200),
    clearWebhookSecret: bool.optional(),
    pushEnabled: bool,
    smsAlerts: bool,
    whatsappAlerts: bool,
  })
  .superRefine((v, c) => {
    if ((v.smsProvider === "WEBHOOK" || v.whatsappProvider === "WEBHOOK") && !v.webhookUrl) c.addIssue({ code: "custom", path: ["webhookUrl"], message: "Enter your gateway's https address" });
  });

export async function saveMessagingSettings(ctx: AppContext, input: unknown): Promise<Result<{ saved: true }>> {
  const no = denied(ctx, "settings.manage");
  if (no) return no;
  const p = parse(saveSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const T = ctx.tenant.id;
  const before = await prisma.messagingSettings.findUnique({ where: { tenantId: T } });
  const secret = (fresh: string, clear: boolean | undefined, old: string | null | undefined) => (clear ? null : fresh ? encryptField(fresh) : (old ?? null));
  const data = {
    smsProvider: v.smsProvider,
    msg91AuthKeyEnc: secret(v.msg91AuthKey, v.clearMsg91AuthKey, before?.msg91AuthKeyEnc),
    msg91SenderId: v.msg91SenderId ? v.msg91SenderId.toUpperCase() : null,
    msg91OtpTemplateId: v.msg91OtpTemplateId || null,
    msg91OtpVar: v.msg91OtpVar,
    msg91AlertTemplateId: v.msg91AlertTemplateId || null,
    msg91AlertVar: v.msg91AlertVar,
    whatsappProvider: v.whatsappProvider,
    waPhoneNumberId: v.waPhoneNumberId || null,
    waAccessTokenEnc: secret(v.waAccessToken, v.clearWaAccessToken, before?.waAccessTokenEnc),
    waAlertTemplate: v.waAlertTemplate || null,
    waTemplateLang: v.waTemplateLang || "en",
    webhookUrl: v.webhookUrl || null,
    webhookSecretEnc: secret(v.webhookSecret, v.clearWebhookSecret, before?.webhookSecretEnc),
    pushEnabled: v.pushEnabled,
    smsAlerts: v.smsAlerts,
    whatsappAlerts: v.whatsappAlerts,
    updatedByUserId: ctx.user.id,
  };
  await prisma.messagingSettings.upsert({ where: { tenantId: T }, create: { tenantId: T, ...data }, update: data });
  // Never write keys to the audit log: only whether each one is set.
  const shape = (r: { [K in keyof typeof data]?: (typeof data)[K] | null } | null) =>
    r && {
      smsProvider: r.smsProvider, msg91SenderId: r.msg91SenderId, msg91OtpTemplateId: r.msg91OtpTemplateId, msg91AlertTemplateId: r.msg91AlertTemplateId,
      whatsappProvider: r.whatsappProvider, waPhoneNumberId: r.waPhoneNumberId, waAlertTemplate: r.waAlertTemplate, webhookUrl: r.webhookUrl,
      pushEnabled: r.pushEnabled, smsAlerts: r.smsAlerts, whatsappAlerts: r.whatsappAlerts,
      msg91Key: r.msg91AuthKeyEnc ? "set" : "not set", waToken: r.waAccessTokenEnc ? "set" : "not set", webhookSecret: r.webhookSecretEnc ? "set" : "not set",
    };
  await audit(ctx, "messaging.settings.update", "MessagingSettings", T, { before: shape(before), after: shape(data) });
  return ok({ saved: true }, "Message settings saved.");
}

const testSchema = z.object({
  channel: z.enum(["SMS_OTP", "SMS_ALERT", "WHATSAPP"]),
  mobile: z.preprocess((v) => (typeof v === "string" ? v.replace(/\D/g, "").slice(-10) : v), z.string().regex(/^[6-9]\d{9}$/, "Enter a 10-digit mobile number")),
});

/** Sends one test message to a number HR types, and says what the provider answered. */
export async function sendTestMessage(ctx: AppContext, input: unknown): Promise<Result<{ sent: true }>> {
  const no = denied(ctx, "settings.manage");
  if (no) return no;
  const p = parse(testSchema, input);
  if (!p.ok) return p;
  const c = await loadConfig(ctx.tenant.id);
  if (!c.row) return fail(400, "Save your settings first, then send a test.");
  const { channel, mobile } = p.data;
  let r: SendResult;
  if (channel === "SMS_OTP") {
    if (!smsOtpReady(c)) return fail(400, "Finish the SMS sign-in code settings and save them first.");
    r = await sendSms(c, mobile, "otp", "123456 is a test PeopleNexa sign-in code. You can ignore it.", "123456");
  } else if (channel === "SMS_ALERT") {
    if (c.row.smsProvider === "NONE") return fail(400, "Pick an SMS provider and save first.");
    r = await sendSms(c, mobile, "alert", "Test alert from PeopleNexa");
  } else {
    if (c.row.whatsappProvider === "NONE") return fail(400, "Pick a WhatsApp provider and save first.");
    r = await sendWhatsapp(c, mobile, "Test alert from PeopleNexa");
  }
  await audit(ctx, "messaging.test", "MessagingSettings", ctx.tenant.id, { after: { channel, to: maskMobile(mobile), ok: r.ok, error: r.ok ? undefined : r.error } });
  if (!r.ok) return fail(400, `The test didn't go through. ${r.error}`);
  return ok({ sent: true }, `Test sent to ${maskMobile(mobile)}. Check that phone.`);
}
