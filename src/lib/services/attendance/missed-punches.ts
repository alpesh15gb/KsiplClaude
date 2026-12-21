// Check for missed punches (jobs tick, every connection's own "check every N minutes" setting).
// eBioServer pushes each punch once and never resends it, so a push lost to a network drop or an app restart
// would be gone. This asks eBioServer's own web API (GetDeviceLogs) for today and yesterday, and once a night
// for the days before, and stores what we don't have. Same insert path and dedupe key as the live webhook
// (tenant + machine code + time), so a punch is never stored twice and locked payroll months are respected.
// Only for connections where this server calls eBioServer itself (DIRECT); a relay does its own checking.
import "server-only";
import type { BiometricIntegration, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptField } from "@/lib/crypto";
import {
  EbioClient, EbioSoapError, addDays, dueAfterBackoff, ingestPunches, wallToDate,
  type EbioClientConfig, type IngestInput,
} from "@/lib/attendance/engine-pkg/index.js";
import { istToday } from "@/lib/services/attendance/compute";
import { createIntakeStore, toIntegrationRow } from "@/lib/services/attendance/intake-store";
import { engineNotify, raiseAlert } from "@/lib/services/attendance/alerts";

/** SyncCursor / SyncRunLog kinds; the Devices screen already has names for both. */
const CHECK = "CURSOR";
const CATCH_UP = "RECONCILE";
/** The nightly catch-up looks this many days back, like the nightly attendance recheck. */
export const CATCH_UP_DAYS = 7;
const CATCH_UP_AFTER = "02:00";
/** Punches younger than this are left alone: the live push is probably still on its way. */
const GRACE_MS = 10 * 60_000;
/** After a refused login, wait this long before trying again (so we never hammer a wrong password). */
const AUTH_WAIT_MS = 60 * 60_000;
const ALERT_AFTER_FAILURES = 3;
/** Rows per insert transaction, so a busy day stays well inside the 30 s transaction limit. */
const CHUNK = 1000;

export const alertTitle = (name: string) => `Can't check ${name} for missed punches`;

/** The saved address may be eBioServer's folder (http://host/ICLOCK); the web API is Webservice.asmx in it. */
export function serviceUrl(baseUrl: string): string {
  const u = new URL(baseUrl);
  u.search = "";
  u.hash = "";
  if (!/\.asmx$/i.test(u.pathname)) u.pathname = `${u.pathname.replace(/\/+$/, "")}/Webservice.asmx`;
  return u.toString();
}

/** Machine menu operations share the log with punches; they aren't punches. */
const isOperation = (code: string) => /^(OPLOG|USER PIN=|NEW USER)/i.test(code);

export type MissedPunchResult = {
  integrationId: string;
  outcome: "OK" | "FAILED" | "SKIPPED";
  days: string[];
  /** Punches eBioServer had for those days, and how many of them were new to us. */
  seen: number;
  added: number;
  unreadable: number;
  error?: string;
};

type Opts = {
  now?: Date;
  /** Run even when the connection's interval isn't over yet. */
  force?: boolean;
  fetch?: EbioClientConfig["fetch"];
  db?: PrismaClient;
};

function clientFor(i: BiometricIntegration, fetch?: EbioClientConfig["fetch"]): EbioClient {
  const password = decryptField(i.apiPasswordEnc);
  if (password == null) throw new EbioSoapError("The saved eBioServer password couldn't be read; enter it again", "config", "VALIDATION");
  return new EbioClient({
    integrationId: i.id, baseUrl: serviceUrl(i.baseUrl), userName: i.apiUsername, password, apiDateFormat: i.apiDateFormat,
    // The password travels in the request, so plain http over the internet needs a deliberate opt-in.
    allowInsecureHttp: process.env.ATTENDANCE_EBIO_ALLOW_HTTP === "1",
    logTimeoutMs: 30_000, retry: { attempts: 2 }, ...(fetch ? { fetch } : {}),
  });
}

/** One connection. `null` when it isn't due yet. */
async function checkConnection(i: BiometricIntegration, o: Required<Pick<Opts, "now" | "force" | "db">> & Opts): Promise<MissedPunchResult | null> {
  const { db, now } = o;
  const T = i.tenantId;
  const key = { tenantId_integrationId_kind: { tenantId: T, integrationId: i.id, kind: CHECK } };
  const cur = await db.syncCursor.findUnique({ where: key });
  if (!o.force && cur) {
    const row = { ...cur, integrationId: i.id, locationCode: null, kind: "device_logs_by_id" as const };
    if (!dueAfterBackoff(row, i.pollIntervalMin, now)) return null;
    if (cur.lastError?.startsWith("AUTH:") && cur.lastRunAt && now.getTime() - cur.lastRunAt.getTime() < AUTH_WAIT_MS) return null;
  }
  await db.syncCursor.upsert({ where: key, create: { tenantId: T, integrationId: i.id, kind: CHECK, lastRunAt: now }, update: { lastRunAt: now } });

  const today = istToday(now);
  const nightStart = new Date(`${today}T${CATCH_UP_AFTER}:00+05:30`);
  const catchUp = now >= nightStart && !(await db.syncRunLog.count({ where: { tenantId: T, integrationId: i.id, kind: CATCH_UP, outcome: { in: ["OK", "PARTIAL"] }, startedAt: { gte: nightStart } } }));
  const from = i.backfillFrom ? i.backfillFrom.toISOString().slice(0, 10) : null;
  const days = Array.from({ length: catchUp ? CATCH_UP_DAYS + 1 : 2 }, (_, n) => addDays(today, -n)).filter((d) => !from || d >= from);

  const res: MissedPunchResult = { integrationId: i.id, outcome: "OK", days, seen: 0, added: 0, unreadable: 0 };
  const samples: string[] = [];
  // Punch times are wall clock (read as if UTC), so compare with the Indian wall clock the same way.
  const latest = now.getTime() + 330 * 60_000 - GRACE_MS;
  try {
    const client = clientFor(i, o.fetch);
    const store = createIntakeStore(db);
    store.state.integrationId = i.id;
    for (const day of days) {
      const r = await client.getDeviceLogs(day);
      if (!r.ok) throw new EbioSoapError(r.message, r.method, r.kind, r.retryable, r.status);
      const rows: IngestInput[] = r.value.rows.filter((x) => !isOperation(x.employeeCode ?? "") && wallToDate(x.logDate).getTime() <= latest);
      res.seen += rows.length;
      res.unreadable += r.value.bad.length;
      for (const b of r.value.bad) if (samples.length < 3) samples.push(b.record.slice(0, 80));
      for (let n = 0; n < rows.length; n += CHUNK) {
        const s = await ingestPunches(store, { tenantId: T, integration: toIntegrationRow(i), source: "API_DAILY", deliveryId: null, now, notifyHr: engineNotify }, rows.slice(n, n + CHUNK));
        res.added += s.inserted;
      }
    }
    await db.syncCursor.update({ where: key, data: { cursorValue: today, lastSuccessAt: now, lastError: null, consecutiveFailures: 0 } });
    await db.attendanceAlert.updateMany({ where: { tenantId: T, kind: "OTHER", title: alertTitle(i.name), resolvedAt: null }, data: { resolvedAt: now, resolution: "The check is working again" } });
  } catch (e) {
    const kind = e instanceof EbioSoapError ? e.kind : "ERROR";
    res.outcome = "FAILED";
    res.error = `${kind}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
    const failures = (cur?.consecutiveFailures ?? 0) + 1;
    await db.syncCursor.update({ where: key, data: { lastError: res.error, consecutiveFailures: failures } });
    if (kind === "AUTH" || failures >= ALERT_AFTER_FAILURES) {
      await raiseAlert(T, {
        kind: "OTHER",
        title: alertTitle(i.name),
        message: kind === "AUTH"
          ? "eBioServer refused the saved user name or password, so missed punches can't be looked up. Enter them again on the Devices screen. New punches still arrive on their own."
          : "eBioServer didn't answer the last few checks for missed punches. Check that its computer is on and online, and its address on the Devices screen.",
        details: { integrationId: i.id, failures, error: res.error },
      }, db);
    }
  }
  // Checks that found nothing aren't logged: every few minutes, they would bury the sync log.
  if (catchUp || res.added || res.outcome === "FAILED") {
    await db.syncRunLog.create({
      data: {
        tenantId: T, integrationId: i.id, kind: catchUp ? CATCH_UP : CHECK, params: { days }, startedAt: now, finishedAt: new Date(),
        outcome: res.outcome === "OK" && res.unreadable ? "PARTIAL" : res.outcome,
        stats: { seen: res.seen, added: res.added, unreadable: res.unreadable },
        error: res.error ?? (res.unreadable ? `${res.unreadable} records couldn't be read, e.g. ${samples[0]}` : null),
      },
    });
  }
  return res;
}

/** Every connection that is due. One connection's failure never stops the others. */
export async function checkMissedPunches(opts: Opts = {}): Promise<MissedPunchResult[]> {
  const db = opts.db ?? prisma;
  const now = opts.now ?? new Date();
  const list = await db.biometricIntegration.findMany({
    where: { isActive: true, pollEnabled: true, connectionMode: "DIRECT", provider: "ebioserver" }, orderBy: { createdAt: "asc" },
  });
  const out: MissedPunchResult[] = [];
  for (const i of list) {
    try {
      const r = await checkConnection(i, { ...opts, db, now, force: opts.force ?? false });
      if (r) out.push(r);
    } catch (e) {
      console.error(`[jobs] missed-punch check failed for connection ${i.id}`, e);
      out.push({ integrationId: i.id, outcome: "FAILED", days: [], seen: 0, added: 0, unreadable: 0, error: "failed, see the server log" });
    }
  }
  return out;
}
