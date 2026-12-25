// Devices & punching setup (spec §5, attendance-integration Part A 5-6, Part B 1.7):
// eBioServer connections, connection health, biometric devices and locations,
// unmapped machine IDs and the sync log. Same (ctx, input) -> Result pattern as
// the org services. Passwords are write-only: encrypted with encryptField, never
// returned to the browser and never written to audit JSON.
import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { Prisma, type AttendanceConnectionMode, type DeliveryOutcome, type DeviceStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { encryptField } from "@/lib/crypto";
import { dateOnly, istDate } from "@/lib/attendance/geo";
import { isValidIpRule } from "@/lib/attendance/ip";
import { enqueueRecompute } from "@/lib/attendance/recompute";
import { processRecomputeQueue } from "@/lib/services/attendance/compute";
import { checkConnectionHealth } from "@/lib/services/attendance/health";
import { ACTIVE_STATUSES, NOT_FOUND, denied, diff, fail, ok, parse, writeAudit, zBool, zInt, zOptDate, zReq, type Result } from "./org-common";

const PERM = "devices.manage" as const;
const DAY = 24 * 3600 * 1000;

export const DEVICE_TIMEZONES = [
  { value: "Asia/Kolkata", label: "India (IST, UTC+5:30)" },
  { value: "Asia/Dubai", label: "Dubai (UTC+4)" },
  { value: "Asia/Kathmandu", label: "Nepal (UTC+5:45)" },
  { value: "Asia/Dhaka", label: "Bangladesh (UTC+6)" },
  { value: "Asia/Singapore", label: "Singapore (UTC+8)" },
] as const;

/** 40-character URL-safe random token for the webhook path. */
export function newWebhookToken(): string {
  return randomBytes(30).toString("base64url").slice(0, 40);
}

// ─── Connections ───────────────────────────────────────────────────────────

export type ConnectionHealth = { tone: "success" | "warning" | "danger" | "neutral" | "info"; label: string; detail: string };

export type ConnectionView = {
  id: string;
  name: string;
  baseUrl: string;
  apiUsername: string;
  apiPasswordSetAt: Date | null;
  hasWebhookAesKey: boolean;
  webhookAesKeySetAt: Date | null;
  webhookPathToken: string;
  webhookSuccessText: string;
  allowedSourceIps: string[];
  deviceTimezone: string;
  pollEnabled: boolean;
  pollIntervalMin: number;
  backfillFrom: Date | null;
  isActive: boolean;
  createdAt: Date;
  connectionMode: AttendanceConnectionMode;
  lastManualSyncAt: Date | null;
  relay: RelayView | null;
  status: {
    health: ConnectionHealth;
    lastDelivery: { receivedAt: Date; outcome: DeliveryOutcome; error: string | null; recordCount: number } | null;
    lastAcceptedAt: Date | null;
    lastRun: { kind: string; finishedAt: Date | null; startedAt: Date; outcome: string | null; error: string | null } | null;
    lastSyncSuccessAt: Date | null;
    consecutiveFailures: number;
    lastSyncError: string | null;
    lastPunchAt: Date | null;
    devices: Record<DeviceStatus, number>;
    deviceTotal: number;
  };
};

const OUTCOME_WORD: Record<DeliveryOutcome, string> = {
  ACCEPTED: "accepted",
  PARTIAL: "partly accepted",
  REJECTED_AUTH: "refused (sender not allowed)",
  REJECTED_PARSE: "refused (couldn't read it)",
  REJECTED_DECRYPT: "refused (webhook password doesn't match)",
  ERROR: "not processed",
};
export const deliveryOutcomeWord = (o: DeliveryOutcome) => OUTCOME_WORD[o];

function health(s: Omit<ConnectionView["status"], "health">, isActive: boolean): ConnectionHealth {
  if (!isActive) return { tone: "neutral", label: "Switched off", detail: "This connection is switched off. Punches sent to its link are ignored." };
  const now = Date.now();
  const lastGood = [s.lastAcceptedAt, s.lastSyncSuccessAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  if (!s.lastDelivery && !s.lastRun && s.deviceTotal === 0) {
    return { tone: "neutral", label: "Waiting for the first punch", detail: "Nothing has reached us yet. Once the relay is running, the first punch shows up here within a minute." };
  }
  if (s.consecutiveFailures >= 3) {
    return { tone: "danger", label: "Sync failing", detail: `The last ${s.consecutiveFailures} sync attempts failed${s.lastSyncError ? `: ${s.lastSyncError}` : "."}` };
  }
  if (s.lastDelivery && s.lastDelivery.outcome.startsWith("REJECTED") && (!lastGood || lastGood < s.lastDelivery.receivedAt)) {
    return { tone: "danger", label: "Punches refused", detail: `The last delivery was ${OUTCOME_WORD[s.lastDelivery.outcome]}. Check the allowed IPs and the webhook password.` };
  }
  if (s.lastDelivery?.outcome === "ERROR" && (!lastGood || lastGood < s.lastDelivery.receivedAt)) {
    return { tone: "warning", label: "Relay connected, processing paused", detail: s.lastDelivery.error ?? "Punches reached us but couldn't be processed. The relay will retry." };
  }
  if (lastGood && now - lastGood.getTime() < 30 * 60 * 1000) return { tone: "success", label: "Working", detail: "Punches are coming in normally." };
  if (lastGood) return { tone: "warning", label: "Quiet", detail: "Nothing new for over 30 minutes. That's normal outside shift times; otherwise check that the relay PC is on." };
  return { tone: "info", label: "Connected", detail: "Devices are known, but no punch has been processed yet." };
}

// ─── Relay ─────────────────────────────────────────────────────────────────

/** The relay calls in every minute; quiet for this long counts as silent (same as the health job). */
export const RELAY_SILENT_MIN = 15;

export type RelayHeartbeatView = {
  version: string | null;
  host: string | null;
  /** Whether the relay could reach eBioServer on its last check; null when it doesn't say. */
  ebioReachable: boolean | null;
  /** Punches waiting on the relay to be sent here. */
  queued: number | null;
  lastPollAt: string | null;
};

export type RelayView = {
  relayId: string;
  isActive: boolean;
  lastSeenAt: Date | null;
  /** Connected (heard from within RELAY_SILENT_MIN), Silent (heard before, not lately) or Never (no message yet). */
  state: "CONNECTED" | "SILENT" | "NEVER";
  minutesSinceSeen: number | null;
  heartbeat: RelayHeartbeatView | null;
  /** The old secret still works until then (after a replacement). */
  previousSecretUntil: Date | null;
  createdAt: Date;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Reads the relay's last heartbeat. Accepts the short form ({version, host, ebioReachable, queued, lastPollAt})
 * and the engine's RelayHeartbeatBody ({version, spoolCount, lastSoapOkAt, lastSoapError, ...}).
 */
export function readHeartbeat(raw: unknown): RelayHeartbeatView | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const h = raw as Record<string, unknown>;
  let ebioReachable: boolean | null = typeof h.ebioReachable === "boolean" ? h.ebioReachable : null;
  if (ebioReachable === null && (str(h.lastSoapOkAt) || str(h.lastSoapError))) {
    const okAt = str(h.lastSoapOkAt);
    ebioReachable = !str(h.lastSoapError) && !!okAt;
  }
  return {
    version: str(h.version),
    host: str(h.host) ?? str(h.hostname),
    ebioReachable,
    queued: num(h.queued) ?? num(h.spoolCount),
    lastPollAt: str(h.lastPollAt) ?? str(h.lastSoapOkAt),
  };
}

export function relayState(lastSeenAt: Date | null, now = new Date()): Pick<RelayView, "state" | "minutesSinceSeen"> {
  if (!lastSeenAt) return { state: "NEVER", minutesSinceSeen: null };
  const min = Math.max(0, Math.floor((now.getTime() - lastSeenAt.getTime()) / 60_000));
  return { state: min <= RELAY_SILENT_MIN ? "CONNECTED" : "SILENT", minutesSinceSeen: min };
}

function toRelayView(r: { relayId: string; isActive: boolean; lastSeenAt: Date | null; lastHeartbeat: Prisma.JsonValue | null; previousSecretExpiresAt: Date | null; previousSecretEnc: string | null; createdAt: Date }, now = new Date()): RelayView {
  return {
    relayId: r.relayId,
    isActive: r.isActive,
    lastSeenAt: r.lastSeenAt,
    ...relayState(r.lastSeenAt, now),
    heartbeat: readHeartbeat(r.lastHeartbeat),
    previousSecretUntil: r.previousSecretEnc && r.previousSecretExpiresAt && r.previousSecretExpiresAt > now ? r.previousSecretExpiresAt : null,
    createdAt: r.createdAt,
  };
}

/** Relay secret: 32 random bytes, base64url (43 characters). */
export function newRelaySecret(): string {
  return randomBytes(32).toString("base64url");
}

/** A readable, unique relay id such as "relay-main-k3x9q2" (letters, digits, "-" only; well under 64 characters). */
export function newRelayId(connectionName: string): string {
  const slug = connectionName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "office";
  return `relay-${slug}-${randomBytes(4).toString("hex").slice(0, 6)}`;
}

const RELAY_ID_RE = /^[A-Za-z0-9._:-]{3,64}$/;

export type RelaySecretResult = { relayId: string; integrationId: string; secret: string; replaced: boolean; previousValidUntil: Date | null };

/**
 * Creates the relay registration for a connection, or replaces its secret. The secret is returned once (to show
 * in a dialog) and stored only encrypted. On replace the old secret keeps working for 24 hours, so the relay can
 * be updated without losing punches.
 */
export async function setupRelaySecret(ctx: AppContext, input: unknown): Promise<Result<RelaySecretResult>> {
  const no = denied(ctx, PERM);
  if (no) return no;
  const p = parse(
    z.object({
      id: z.string().min(1),
      relayId: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : undefined), z.string().regex(RELAY_ID_RE, "Use 3 to 64 letters, digits, dots, dashes or underscores").optional()),
    }),
    input,
  );
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const integ = await prisma.biometricIntegration.findFirst({ where: { id: p.data.id, tenantId: T }, select: { id: true, name: true } });
  if (!integ) return fail(404, NOT_FOUND);
  const secret = newRelaySecret();
  const now = new Date();
  const existing = await prisma.attendanceRelay.findFirst({ where: { tenantId: T, integrationId: integ.id }, orderBy: [{ isActive: "desc" }, { createdAt: "desc" }] });

  if (existing) {
    const until = new Date(now.getTime() + DAY);
    await prisma.attendanceRelay.update({
      where: { id: existing.id },
      data: { secretEnc: encryptField(secret), previousSecretEnc: existing.secretEnc, previousSecretExpiresAt: until, isActive: true },
    });
    // The secret itself never goes to the audit log.
    await writeAudit(ctx, "devices.relay.secret.rotate", "AttendanceRelay", existing.id, { after: { relayId: existing.relayId, secret: "replaced", previousSecretValidUntil: until.toISOString() } });
    return ok(
      { relayId: existing.relayId, integrationId: integ.id, secret, replaced: true, previousValidUntil: until },
      "New relay secret ready. The old one keeps working for 24 hours.",
    );
  }

  let relayId = p.data.relayId ?? newRelayId(integ.name);
  if (await prisma.attendanceRelay.findUnique({ where: { relayId }, select: { id: true } })) {
    if (p.data.relayId) return fail(409, "That relay id is already in use. Pick another.", { relayId: ["Already in use"] });
    relayId = newRelayId(`${integ.name}-${randomBytes(2).toString("hex")}`);
  }
  const row = await prisma.attendanceRelay.create({
    data: { tenantId: T, relayId, integrationId: integ.id, secretEnc: encryptField(secret), createdById: ctx.user.id },
  });
  await writeAudit(ctx, "devices.relay.create", "AttendanceRelay", row.id, { after: { relayId, integrationId: integ.id, secret: "set" } });
  return ok({ relayId, integrationId: integ.id, secret, replaced: false, previousValidUntil: null }, "Relay set up. Copy the settings now; the secret isn't shown again.");
}

const MODE_WORD: Record<AttendanceConnectionMode, string> = {
  RELAY: "Punches now come through the relay.",
  DIRECT: "eBioServer now sends punches straight here.",
};

export async function setConnectionMode(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, PERM);
  if (no) return no;
  const p = parse(z.object({ id: z.string().min(1), connectionMode: z.enum(["RELAY", "DIRECT"], { error: "Pick how punches arrive" }) }), input);
  if (!p.ok) return p;
  const cur = await prisma.biometricIntegration.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id }, select: { id: true, connectionMode: true } });
  if (!cur) return fail(404, NOT_FOUND);
  if (cur.connectionMode === p.data.connectionMode) return ok({ id: cur.id }, "No changes to save.");
  await prisma.biometricIntegration.update({ where: { id: cur.id }, data: { connectionMode: p.data.connectionMode } });
  await writeAudit(ctx, "devices.connection.update", "BiometricIntegration", cur.id, { before: { connectionMode: cur.connectionMode }, after: { connectionMode: p.data.connectionMode } });
  return ok({ id: cur.id }, MODE_WORD[p.data.connectionMode]);
}

// ─── Sync now ──────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "4 minutes ago", "just now", "2 hours ago". */
export function agoWords(at: Date, now = new Date()): string {
  const min = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${plural(min, "minute", "minutes")} ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${plural(h, "hour", "hours")} ago`;
  return `${plural(Math.floor(h / 24), "day", "days")} ago`;
}

export type SyncNowResult = { jobs: number; days: number; lastBatchAt: Date | null; relaySilent: boolean; openAlerts: number };

/**
 * "Sync now": the relay pushes on its own every 10 minutes, so this works out again every day still waiting in
 * the recompute queue, re-checks relay and device health, and records a MANUAL run in the sync log.
 */
export async function syncNow(ctx: AppContext, input: unknown): Promise<Result<SyncNowResult>> {
  const no = denied(ctx, PERM);
  if (no) return no;
  const T = ctx.tenant.id;
  const id = typeof (input as { id?: unknown })?.id === "string" ? (input as { id: string }).id : null;
  const integ = id ? await prisma.biometricIntegration.findFirst({ where: { id, tenantId: T }, select: { id: true } }) : null;
  if (id && !integ) return fail(404, NOT_FOUND);
  const startedAt = new Date();
  const run = await prisma.syncRunLog.create({ data: { tenantId: T, integrationId: integ?.id ?? null, kind: "MANUAL", params: { by: ctx.user.id, integrationId: integ?.id ?? null } } });
  try {
    const q = await processRecomputeQueue({ tenantId: T, force: true });
    await checkConnectionHealth(T);
    const [relays, lastDelivery, openAlerts] = await Promise.all([
      prisma.attendanceRelay.findMany({ where: { tenantId: T, isActive: true, ...(integ ? { integrationId: integ.id } : {}) }, select: { lastSeenAt: true } }),
      prisma.webhookDelivery.findFirst({ where: { tenantId: T, ...(integ ? { integrationId: integ.id } : {}), outcome: { in: ["ACCEPTED", "PARTIAL"] } }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } }),
      prisma.attendanceAlert.count({ where: { tenantId: T, resolvedAt: null, kind: { in: ["DEVICE_OFFLINE", "RELAY_SILENT"] } } }),
    ]);
    const relaySeen = relays.map((r) => r.lastSeenAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const candidates = [relaySeen, lastDelivery?.receivedAt ?? null].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime());
    const lastBatchAt = candidates[0] ?? null;
    const relaySilent = relays.length > 0 && relays.every((r) => relayState(r.lastSeenAt).state !== "CONNECTED");
    const finishedAt = new Date();
    await prisma.biometricIntegration.updateMany({ where: { tenantId: T, ...(integ ? { id: integ.id } : { isActive: true }) }, data: { lastManualSyncAt: finishedAt } });
    const stats = { jobs: q.jobs, days: q.days, lastBatchAt: lastBatchAt?.toISOString() ?? null, relaySilent, openAlerts, ms: finishedAt.getTime() - startedAt.getTime() };
    await prisma.syncRunLog.update({ where: { id: run.id }, data: { finishedAt, outcome: "OK", stats } });
    await writeAudit(ctx, "devices.sync.manual", "SyncRunLog", run.id, { after: { jobs: q.jobs, days: q.days } });

    const worked = q.days ? `Worked out ${plural(q.days, "day", "days")} again.` : "Every day was already up to date.";
    const batch = !relays.length
      ? lastBatchAt
        ? ` The last batch of punches came ${agoWords(lastBatchAt, finishedAt)}.`
        : " No punches have arrived yet."
      : relaySilent
        ? ` The relay has been silent${lastBatchAt ? ` since ${agoWords(lastBatchAt, finishedAt)}` : ""}; check that the relay PC is on and online.`
        : ` The relay sends new punches every 10 minutes; the last batch came ${lastBatchAt ? agoWords(lastBatchAt, finishedAt) : "a moment ago"}.`;
    return ok({ jobs: q.jobs, days: q.days, lastBatchAt, relaySilent, openAlerts }, worked + batch);
  } catch (e) {
    await prisma.syncRunLog.update({ where: { id: run.id }, data: { finishedAt: new Date(), outcome: "FAILED", error: e instanceof Error ? e.message.slice(0, 300) : "Failed" } });
    throw e;
  }
}

export async function listConnections(ctx: AppContext): Promise<ConnectionView[]> {
  const T = ctx.tenant.id;
  const rows = await prisma.biometricIntegration.findMany({ where: { tenantId: T }, orderBy: [{ isActive: "desc" }, { name: "asc" }] });
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [secretLogs, cursors, deviceCounts, lastPunch, relays] = await Promise.all([
    prisma.auditLog.findMany({
      where: { tenantId: T, entityType: "BiometricIntegration", entityId: { in: ids }, action: "devices.connection.secret" },
      orderBy: { createdAt: "desc" },
      select: { entityId: true, afterJson: true, createdAt: true },
      take: 200,
    }),
    prisma.syncCursor.findMany({ where: { tenantId: T, integrationId: { in: ids } } }),
    prisma.biometricDevice.groupBy({ by: ["integrationId", "status"], where: { tenantId: T, integrationId: { in: ids } }, _count: true }),
    prisma.biometricDevice.groupBy({ by: ["integrationId"], where: { tenantId: T, integrationId: { in: ids } }, _max: { lastPunchAt: true } }),
    prisma.attendanceRelay.findMany({ where: { tenantId: T, integrationId: { in: ids } }, orderBy: [{ isActive: "desc" }, { createdAt: "desc" }] }),
  ]);
  const now = new Date();
  const out: ConnectionView[] = [];
  for (const r of rows) {
    const [lastDelivery, lastAccepted, lastRun] = await Promise.all([
      prisma.webhookDelivery.findFirst({ where: { tenantId: T, integrationId: r.id }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true, outcome: true, error: true, recordCount: true } }),
      prisma.webhookDelivery.findFirst({ where: { tenantId: T, integrationId: r.id, outcome: { in: ["ACCEPTED", "PARTIAL"] } }, orderBy: { receivedAt: "desc" }, select: { receivedAt: true } }),
      prisma.syncRunLog.findFirst({ where: { tenantId: T, integrationId: r.id }, orderBy: { startedAt: "desc" }, select: { kind: true, startedAt: true, finishedAt: true, outcome: true, error: true } }),
    ]);
    const cur = cursors.filter((c) => c.integrationId === r.id);
    const devices: Record<DeviceStatus, number> = { ONLINE: 0, OFFLINE: 0, UNKNOWN: 0, RETIRED: 0 };
    for (const d of deviceCounts) if (d.integrationId === r.id) devices[d.status] = d._count;
    const secretAt = (field: string) =>
      secretLogs.find((l) => l.entityId === r.id && (l.afterJson as { field?: string } | null)?.field === field)?.createdAt ?? null;
    const status = {
      lastDelivery,
      lastAcceptedAt: lastAccepted?.receivedAt ?? null,
      lastRun,
      lastSyncSuccessAt: cur.map((c) => c.lastSuccessAt).filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
      consecutiveFailures: Math.max(0, ...cur.map((c) => c.consecutiveFailures)),
      lastSyncError: cur.find((c) => c.lastError)?.lastError ?? null,
      lastPunchAt: lastPunch.find((x) => x.integrationId === r.id)?._max.lastPunchAt ?? null,
      devices,
      deviceTotal: Object.values(devices).reduce((a, b) => a + b, 0),
    };
    out.push({
      id: r.id,
      name: r.name,
      baseUrl: r.baseUrl,
      apiUsername: r.apiUsername,
      apiPasswordSetAt: secretAt("apiPassword") ?? r.createdAt,
      hasWebhookAesKey: !!r.webhookAesKeyEnc,
      webhookAesKeySetAt: r.webhookAesKeyEnc ? (secretAt("webhookAesKey") ?? r.createdAt) : null,
      webhookPathToken: r.webhookPathToken,
      webhookSuccessText: r.webhookSuccessText,
      allowedSourceIps: r.allowedSourceIps,
      deviceTimezone: r.deviceTimezone,
      pollEnabled: r.pollEnabled,
      pollIntervalMin: r.pollIntervalMin,
      backfillFrom: r.backfillFrom,
      isActive: r.isActive,
      createdAt: r.createdAt,
      connectionMode: r.connectionMode,
      lastManualSyncAt: r.lastManualSyncAt,
      relay: (() => {
        const rel = relays.find((x) => x.integrationId === r.id);
        return rel ? toRelayView(rel, now) : null;
      })(),
      status: { ...status, health: health(status, r.isActive) },
    });
  }
  return out;
}

const optSecret = (max: number, label: string) =>
  z.preprocess((v) => (typeof v === "string" ? (v.trim() === "" ? null : v) : (v ?? null)), z.string().max(max, `${label} can be up to ${max} characters`).nullable());

const connectionSchema = z.object({
  id: z.string().optional(),
  name: zReq("a name for this connection", 60),
  baseUrl: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/\/+$/, "") : v),
    z
      .string({ error: "Enter the eBioServer address" })
      .min(1, "Enter the eBioServer address")
      .max(300)
      .refine((s) => {
        try {
          const u = new URL(s);
          return u.protocol === "http:" || u.protocol === "https:";
        } catch {
          return false;
        }
      }, "Enter a full address, like http://192.168.1.20:8080"),
  ),
  apiUsername: zReq("the API user name", 120),
  apiPassword: optSecret(200, "The password"),
  webhookAesKey: optSecret(32, "The webhook password"),
  clearWebhookAesKey: zBool.optional(),
  webhookSuccessText: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : "Success"), z.string().max(60, "Keep this under 60 characters")),
  allowedSourceIps: z.preprocess(
    (v) => (typeof v === "string" ? v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean) : Array.isArray(v) ? v : []),
    z.array(z.string().refine(isValidIpRule, "Use IP addresses like 203.0.113.10 or ranges like 203.0.113.0/24")).max(20, "Up to 20 addresses"),
  ),
  deviceTimezone: z.enum(DEVICE_TIMEZONES.map((t) => t.value) as [string, ...string[]], { error: "Pick a time zone" }),
  pollEnabled: zBool,
  pollIntervalMin: zInt("check interval", 5, 1440),
  backfillFrom: zOptDate("start date"),
  isActive: zBool.optional(),
});

export async function saveConnection(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, PERM);
  if (no) return no;
  const p = parse(connectionSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const T = ctx.tenant.id;
  const plain = {
    name: v.name,
    baseUrl: v.baseUrl,
    apiUsername: v.apiUsername,
    webhookSuccessText: v.webhookSuccessText,
    allowedSourceIps: v.allowedSourceIps,
    deviceTimezone: v.deviceTimezone,
    pollEnabled: v.pollEnabled,
    pollIntervalMin: v.pollIntervalMin,
    backfillFrom: v.backfillFrom,
  };
  const dupe = await prisma.biometricIntegration.findFirst({ where: { tenantId: T, name: v.name, NOT: v.id ? { id: v.id } : undefined }, select: { id: true } });
  if (dupe) return fail(409, "Another connection already uses this name.", { name: ["Pick another name"] });

  if (!v.id) {
    if (!v.apiPassword) return fail(400, "Enter the API password", { apiPassword: ["Enter the API password"] });
    const row = await prisma.biometricIntegration.create({
      data: {
        ...plain,
        tenantId: T,
        apiPasswordEnc: encryptField(v.apiPassword),
        webhookAesKeyEnc: v.webhookAesKey ? encryptField(v.webhookAesKey) : null,
        webhookPathToken: newWebhookToken(),
        isActive: v.isActive ?? true,
        createdById: ctx.user.id,
      },
    });
    await writeAudit(ctx, "devices.connection.create", "BiometricIntegration", row.id, { after: { ...plain, apiPassword: "set", webhookAesKey: v.webhookAesKey ? "set" : "not set" } });
    await writeAudit(ctx, "devices.connection.secret", "BiometricIntegration", row.id, { after: { field: "apiPassword" } });
    if (v.webhookAesKey) await writeAudit(ctx, "devices.connection.secret", "BiometricIntegration", row.id, { after: { field: "webhookAesKey" } });
    return ok({ id: row.id }, `${row.name} saved. Copy the webhook link into eBioServer next.`);
  }

  const cur = await prisma.biometricIntegration.findFirst({ where: { id: v.id, tenantId: T } });
  if (!cur) return fail(404, NOT_FOUND);
  const data: Prisma.BiometricIntegrationUpdateInput = { ...plain, ...(v.isActive === undefined ? {} : { isActive: v.isActive }) };
  const secrets: string[] = [];
  if (v.apiPassword) {
    data.apiPasswordEnc = encryptField(v.apiPassword);
    secrets.push("apiPassword");
  }
  if (v.webhookAesKey) {
    data.webhookAesKeyEnc = encryptField(v.webhookAesKey);
    secrets.push("webhookAesKey");
  } else if (v.clearWebhookAesKey && cur.webhookAesKeyEnc) {
    data.webhookAesKeyEnc = null;
    secrets.push("webhookAesKeyCleared");
  }
  const d = diff(
    { ...cur, backfillFrom: cur.backfillFrom?.toISOString().slice(0, 10) ?? null } as unknown as Record<string, unknown>,
    { ...plain, backfillFrom: plain.backfillFrom?.toISOString().slice(0, 10) ?? null, ...(v.isActive === undefined ? {} : { isActive: v.isActive }) },
  );
  if (!d.changed && !secrets.length) return ok({ id: cur.id }, "No changes to save.");
  await prisma.biometricIntegration.update({ where: { id: cur.id }, data });
  await writeAudit(ctx, "devices.connection.update", "BiometricIntegration", cur.id, {
    before: d.before,
    after: { ...d.after, ...Object.fromEntries(secrets.map((s) => [s === "webhookAesKeyCleared" ? "webhookAesKey" : s, s === "webhookAesKeyCleared" ? "removed" : "replaced"])) },
  });
  for (const s of secrets) {
    if (s !== "webhookAesKeyCleared") await writeAudit(ctx, "devices.connection.secret", "BiometricIntegration", cur.id, { after: { field: s } });
  }
  return ok({ id: cur.id }, `${v.name} saved.`);
}

export async function regenerateWebhookLink(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, PERM);
  if (no) return no;
  const id = String((input as { id?: unknown })?.id ?? "");
  const cur = await prisma.biometricIntegration.findFirst({ where: { id, tenantId: ctx.tenant.id }, select: { id: true, name: true } });
  if (!cur) return fail(404, NOT_FOUND);
  await prisma.biometricIntegration.update({ where: { id: cur.id }, data: { webhookPathToken: newWebhookToken() } });
  // The token itself is a secret: never in the audit log.
  await writeAudit(ctx, "devices.connection.webhook_link.regenerate", "BiometricIntegration", cur.id, { after: { webhookLink: "replaced" } });
  return ok({ id: cur.id }, "New link ready. Paste it into eBioServer (or the relay) now; the old link has stopped working.");
}

// ─── Devices & locations ───────────────────────────────────────────────────

export async function listDevices(ctx: AppContext) {
  const T = ctx.tenant.id;
  const [devices, locations, branches, integrations, alertCounts] = await Promise.all([
    prisma.biometricDevice.findMany({
      where: { tenantId: T },
      orderBy: [{ status: "asc" }, { name: "asc" }, { serialNumber: "asc" }],
      take: 500,
      include: { location: { select: { id: true, code: true, description: true, branchId: true } } },
    }),
    prisma.biometricLocation.findMany({ where: { tenantId: T }, orderBy: { code: "asc" }, include: { _count: { select: { devices: true } } } }),
    prisma.branch.findMany({ where: { tenantId: T }, select: { id: true, name: true, code: true, isActive: true }, orderBy: { name: "asc" } }),
    prisma.biometricIntegration.findMany({ where: { tenantId: T }, select: { id: true, name: true } }),
    prisma.attendanceAlert.groupBy({ by: ["kind"], where: { tenantId: T, resolvedAt: null, kind: { in: ["DEVICE_OFFLINE", "RELAY_SILENT"] } }, _count: true }),
  ]);
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  const alertsOf = (k: "DEVICE_OFFLINE" | "RELAY_SILENT") => alertCounts.find((a) => a.kind === k)?._count ?? 0;
  const integrationName = new Map(integrations.map((i) => [i.id, i.name]));
  return {
    devices: devices.map((d) => ({
      id: d.id,
      name: d.name,
      serialNumber: d.serialNumber,
      integration: integrationName.get(d.integrationId) ?? null,
      location: d.location ? (d.location.description ? `${d.location.description} (${d.location.code})` : d.location.code) : null,
      branch: d.location?.branchId ? (branchName.get(d.location.branchId) ?? null) : null,
      status: d.status,
      lastPunchAt: d.lastPunchAt,
      lastPingAt: d.lastPingAt,
      offlineSince: d.offlineSince,
      isAttendanceDevice: d.isAttendanceDevice,
      direction: d.direction,
    })),
    locations: locations.map((l) => ({
      id: l.id,
      code: l.code,
      description: l.description,
      branchId: l.branchId,
      branch: l.branchId ? (branchName.get(l.branchId) ?? null) : null,
      integration: integrationName.get(l.integrationId) ?? null,
      deviceCount: l._count.devices,
      syncedAt: l.syncedAt,
    })),
    branches: branches.map((b) => ({ id: b.id, name: b.name, code: b.code, isActive: b.isActive })),
    /** Open connection alerts (machine offline, relay silent); details on /attendance/alerts. */
    openAlerts: { deviceOffline: alertsOf("DEVICE_OFFLINE"), relaySilent: alertsOf("RELAY_SILENT") },
  };
}
export type DevicesData = Awaited<ReturnType<typeof listDevices>>;

export async function setDeviceAttendance(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, PERM);
  if (no) return no;
  const p = parse(z.object({ id: z.string().min(1), isAttendanceDevice: zBool }), input);
  if (!p.ok) return p;
  const d = await prisma.biometricDevice.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
  if (!d) return fail(404, NOT_FOUND);
  if (d.isAttendanceDevice === p.data.isAttendanceDevice) return ok({ id: d.id }, "No changes to save.");
  await prisma.biometricDevice.update({ where: { id: d.id }, data: { isAttendanceDevice: p.data.isAttendanceDevice } });
  await writeAudit(ctx, "devices.device.update", "BiometricDevice", d.id, { before: { isAttendanceDevice: d.isAttendanceDevice }, after: { isAttendanceDevice: p.data.isAttendanceDevice } });
  const label = d.name ?? d.serialNumber;
  return ok({ id: d.id }, p.data.isAttendanceDevice ? `${label} now counts for attendance.` : `${label} no longer counts for attendance (for example a door or canteen machine).`);
}

export async function mapLocationToBranch(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, PERM);
  if (no) return no;
  const p = parse(z.object({ id: z.string().min(1), branchId: z.preprocess((v) => (v === "" ? null : v), z.string().nullable()) }), input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const loc = await prisma.biometricLocation.findFirst({ where: { id: p.data.id, tenantId: T } });
  if (!loc) return fail(404, NOT_FOUND);
  if (p.data.branchId && !(await prisma.branch.findFirst({ where: { id: p.data.branchId, tenantId: T }, select: { id: true } }))) {
    return fail(400, "Pick a branch from the list", { branchId: ["Pick a branch from the list"] });
  }
  if (loc.branchId === p.data.branchId) return ok({ id: loc.id }, "No changes to save.");
  await prisma.biometricLocation.update({ where: { id: loc.id }, data: { branchId: p.data.branchId } });
  await writeAudit(ctx, "devices.location.map", "BiometricLocation", loc.id, { before: { branchId: loc.branchId }, after: { branchId: p.data.branchId } });
  return ok({ id: loc.id }, `Location ${loc.code} ${p.data.branchId ? "mapped" : "unmapped"}.`);
}

// ─── Unmapped punches ──────────────────────────────────────────────────────

export const UNMAPPED_PAGE_SIZE = 25;

export type UnmappedRow = { ebioCode: string; count: number; firstSeen: Date; lastSeen: Date; device: string | null };

/**
 * Machine punches whose code has no Machine ID row valid on the punch date. RawPunch is
 * never edited, so the UNMAPPED_EMPLOYEE flag is only a snapshot from intake; the live
 * check against EmployeeBiometricIdentity is what decides here.
 */
export async function listUnmapped(ctx: AppContext, page = 1) {
  const T = ctx.tenant.id;
  const offset = (Math.max(1, page) - 1) * UNMAPPED_PAGE_SIZE;
  const cond = Prisma.sql`r."tenantId" = ${T} AND r."ebioCode" IS NOT NULL AND r.source <> 'MOBILE'
    AND NOT EXISTS (SELECT 1 FROM "EmployeeBiometricIdentity" i WHERE i."tenantId" = r."tenantId" AND i."ebioCode" = r."ebioCode"
      AND i."validFrom" <= r."punchLocal"::date AND (i."validTo" IS NULL OR i."validTo" >= r."punchLocal"::date))
    AND NOT EXISTS (SELECT 1 FROM "ContractWorker" w WHERE w."tenantId" = r."tenantId" AND w."machineCode" = r."ebioCode")`;
  const [rows, total] = await Promise.all([
    prisma.$queryRaw<{ ebioCode: string; count: number; firstSeen: Date; lastSeen: Date; device: string | null }[]>`
      SELECT r."ebioCode" AS "ebioCode", COUNT(*)::int AS count, MIN(r."punchLocal") AS "firstSeen", MAX(r."punchLocal") AS "lastSeen",
        (ARRAY_AGG(COALESCE(r."deviceName", r."deviceSerial") ORDER BY r."punchLocal" DESC))[1] AS device
      FROM "RawPunch" r WHERE ${cond}
      GROUP BY r."ebioCode" ORDER BY MAX(r."punchLocal") DESC
      LIMIT ${UNMAPPED_PAGE_SIZE} OFFSET ${offset}`,
    prisma.$queryRaw<{ n: number }[]>`SELECT COUNT(DISTINCT r."ebioCode")::int AS n FROM "RawPunch" r WHERE ${cond}`,
  ]);
  const n = total[0]?.n ?? 0;
  return { rows: rows as UnmappedRow[], total: n, page: Math.max(1, page), pageCount: Math.max(1, Math.ceil(n / UNMAPPED_PAGE_SIZE)) };
}

const linkSchema = z.object({
  ebioCode: z.string().trim().min(1).max(20),
  employeeId: z.string({ error: "Pick the employee" }).min(1, "Pick the employee"),
  validFrom: zOptDate("start date"),
});

/** Adds an EmployeeBiometricIdentity row for a machine code and queues recompute of the affected days. */
export async function linkMachineId(ctx: AppContext, input: unknown): Promise<Result<{ employeeId: string; days: number }>> {
  const no = denied(ctx, [PERM, "employee.manage"]);
  if (no) return no;
  const p = parse(linkSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const { ebioCode, employeeId } = p.data;
  const emp = await prisma.employee.findFirst({ where: { id: employeeId, tenantId: T }, select: { id: true, fullName: true, code: true, biometricCode: true, status: true } });
  if (!emp) return fail(400, "Pick the employee", { employeeId: ["Pick an employee from the list"] });

  const first = await prisma.rawPunch.findFirst({ where: { tenantId: T, ebioCode }, orderBy: { punchLocal: "asc" }, select: { punchLocal: true } });
  if (!first) return fail(404, "There are no punches for this machine code any more.");
  const validFrom = p.data.validFrom ?? dateOnly(first.punchLocal.toISOString().slice(0, 10));

  // The code may already belong to someone from a later date: stop the new row the day before.
  const later = await prisma.employeeBiometricIdentity.findFirst({
    where: { tenantId: T, ebioCode, validFrom: { gt: validFrom } },
    orderBy: { validFrom: "asc" },
    select: { validFrom: true },
  });
  const validTo = later ? new Date(later.validFrom.getTime() - DAY) : null;
  const overlapCode = await prisma.employeeBiometricIdentity.findFirst({
    where: { tenantId: T, ebioCode, validFrom: { lte: validFrom }, OR: [{ validTo: null }, { validTo: { gte: validFrom } }] },
    select: { employee: { select: { fullName: true } } },
  });
  if (overlapCode) return fail(409, `Machine ID ${ebioCode} already belongs to ${overlapCode.employee.fullName} on that date.`, { validFrom: ["Pick a later start date"] });
  const overlapEmp = await prisma.employeeBiometricIdentity.findFirst({
    where: {
      tenantId: T,
      employeeId: emp.id,
      validFrom: validTo ? { lte: validTo } : undefined,
      OR: [{ validTo: null }, { validTo: { gte: validFrom } }],
    },
    select: { ebioCode: true, validFrom: true },
  });
  if (overlapEmp) {
    return fail(
      409,
      `${emp.fullName} already has Machine ID ${overlapEmp.ebioCode} for these dates. If the machine now uses ${ebioCode} for them, change their Machine ID on their profile instead.`,
    );
  }

  const punchDays = await prisma.$queryRaw<{ d: string }[]>`
    SELECT DISTINCT to_char(r."punchLocal"::date, 'YYYY-MM-DD') AS d FROM "RawPunch" r
    WHERE r."tenantId" = ${T} AND r."ebioCode" = ${ebioCode} AND r."punchLocal"::date >= ${validFrom}
      AND (${validTo}::date IS NULL OR r."punchLocal"::date <= ${validTo}::date)
    LIMIT 1000`;
  const today = istDate();
  const opensNow = !validTo && validFrom <= dateOnly(today) && !emp.biometricCode;
  if (opensNow) {
    const holder = await prisma.employee.findFirst({ where: { tenantId: T, biometricCode: ebioCode, NOT: { id: emp.id } }, select: { fullName: true } });
    if (holder) return fail(409, `${holder.fullName} still has Machine ID ${ebioCode} on their profile. Clear it there first.`);
  }
  const identity = await prisma.$transaction(async (tx) => {
    const row = await tx.employeeBiometricIdentity.create({ data: { tenantId: T, employeeId: emp.id, ebioCode, validFrom, validTo } });
    if (opensNow) await tx.employee.update({ where: { id: emp.id }, data: { biometricCode: ebioCode } });
    await enqueueRecompute(T, emp.id, punchDays.map((x) => x.d), "MACHINE_ID_LINKED", tx);
    return row;
  });
  await writeAudit(ctx, "devices.machine_id.link", "Employee", emp.id, {
    after: { identityId: identity.id, ebioCode, validFrom: validFrom.toISOString().slice(0, 10), validTo: validTo?.toISOString().slice(0, 10) ?? null, recomputeDays: punchDays.length, profileUpdated: opensNow },
  });
  return ok(
    { employeeId: emp.id, days: punchDays.length },
    `Machine ID ${ebioCode} linked to ${emp.fullName}. ${punchDays.length} ${punchDays.length === 1 ? "day" : "days"} of attendance will be worked out again.`,
  );
}

// ─── Sync log ──────────────────────────────────────────────────────────────

export const SYNC_LOG_PAGE_SIZE = 30;

export type SyncLogEntry = {
  id: string;
  at: Date;
  kind: "WEBHOOK" | "SYNC";
  title: string;
  outcome: string;
  tone: "success" | "warning" | "danger" | "neutral";
  detail: string | null;
  connection: string | null;
};

const RUN_KIND: Record<string, string> = {
  CURSOR: "Regular check for new punches",
  RECONCILE: "Nightly catch-up",
  DEVICE_LIST: "Device list refresh",
  DEVICE_PING: "Device health check",
  EMPLOYEE_DAY: "Single-day refresh",
  BACKFILL: "Back-fill of older punches",
  MANUAL: "Manual refresh",
};

/** Webhook deliveries and sync runs together, newest first. */
export async function listSyncLog(ctx: AppContext, page = 1) {
  const T = ctx.tenant.id;
  const p = Math.max(1, page);
  const window = p * SYNC_LOG_PAGE_SIZE;
  const [deliveries, runs, dCount, rCount, integrations] = await Promise.all([
    prisma.webhookDelivery.findMany({ where: { tenantId: T }, orderBy: { receivedAt: "desc" }, take: window, select: { id: true, receivedAt: true, outcome: true, error: true, recordCount: true, insertedCount: true, duplicateCount: true, integrationId: true, remoteIp: true } }),
    prisma.syncRunLog.findMany({ where: { tenantId: T }, orderBy: { startedAt: "desc" }, take: window, select: { id: true, kind: true, startedAt: true, finishedAt: true, outcome: true, error: true, stats: true, integrationId: true } }),
    prisma.webhookDelivery.count({ where: { tenantId: T } }),
    prisma.syncRunLog.count({ where: { tenantId: T } }),
    prisma.biometricIntegration.findMany({ where: { tenantId: T }, select: { id: true, name: true } }),
  ]);
  const conn = new Map(integrations.map((i) => [i.id, i.name]));
  const merged: SyncLogEntry[] = [
    ...deliveries.map((d) => ({
      id: `w-${d.id}`,
      at: d.receivedAt,
      kind: "WEBHOOK" as const,
      title: "Punches pushed by the relay",
      outcome: OUTCOME_WORD[d.outcome],
      tone: (d.outcome === "ACCEPTED" ? "success" : d.outcome === "PARTIAL" || d.outcome === "ERROR" ? "warning" : "danger") as SyncLogEntry["tone"],
      detail:
        d.error ??
        (d.recordCount ? `${d.recordCount} ${d.recordCount === 1 ? "punch" : "punches"}: ${d.insertedCount} new, ${d.duplicateCount} already had` : null),
      connection: d.integrationId ? (conn.get(d.integrationId) ?? null) : null,
    })),
    ...runs.map((r) => {
      const failed = r.error || (r.outcome && /fail|error/i.test(r.outcome));
      const stats = r.stats && typeof r.stats === "object" ? (r.stats as Record<string, unknown>) : null;
      const inserted = typeof stats?.inserted === "number" ? stats.inserted : null;
      const recomputed = r.kind === "MANUAL" && typeof stats?.days === "number" ? stats.days : null;
      return {
        id: `s-${r.id}`,
        at: r.finishedAt ?? r.startedAt,
        kind: "SYNC" as const,
        title: RUN_KIND[r.kind] ?? r.kind,
        outcome: !r.finishedAt ? "running" : failed ? "failed" : "done",
        tone: (!r.finishedAt ? "neutral" : failed ? "danger" : "success") as SyncLogEntry["tone"],
        detail:
          r.error ??
          (recomputed !== null
            ? recomputed
              ? `Worked out ${plural(recomputed, "day", "days")} again`
              : "Everything was already up to date"
            : inserted !== null
              ? `${inserted} new ${inserted === 1 ? "punch" : "punches"}`
              : null),
        connection: r.integrationId ? (conn.get(r.integrationId) ?? null) : null,
      };
    }),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice((p - 1) * SYNC_LOG_PAGE_SIZE, p * SYNC_LOG_PAGE_SIZE);
  const total = dCount + rCount;
  return { rows: merged, total, page: p, pageCount: Math.max(1, Math.ceil(total / SYNC_LOG_PAGE_SIZE)) };
}

/** Header numbers for the Devices page. */
export async function devicesSummary(ctx: AppContext) {
  const T = ctx.tenant.id;
  const [connections, online, total, activeEmployees] = await Promise.all([
    prisma.biometricIntegration.count({ where: { tenantId: T, isActive: true } }),
    prisma.biometricDevice.count({ where: { tenantId: T, status: "ONLINE" } }),
    prisma.biometricDevice.count({ where: { tenantId: T, status: { not: "RETIRED" } } }),
    prisma.employee.count({ where: { tenantId: T, status: { in: ACTIVE_STATUSES } } }),
  ]);
  return { connections, online, total, activeEmployees };
}
