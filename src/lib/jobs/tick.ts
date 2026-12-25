// One "tick" runs every scheduled job that is due. The built-in scheduler calls
// it every minute; an outside cron can call POST /api/integrations/jobs/tick
// instead. Every job is safe to repeat, and a database lock makes sure two
// servers (or an overlapping cron) never run a tick at the same time.
//   attendance-recompute  every tick: days whose punches or rules changed
//   attendance-health     every 10 minutes: silent machines and relays, HR alerts
//   missed-punches        every minute it looks for connections whose own check interval is over: asks eBioServer for
//                         punches its live push didn't deliver (today and yesterday; the last 7 days once a night)
//   tasks                 every 5 minutes: recurring tasks, overdue pushes, end-of-day and MD summaries
//   approvals             every minute: tells approvers about new requests, sends reminders, passes on
//                         requests nobody decided in time (or whose approver left or is on leave)
//   messages              every minute: sends queued phone push, SMS and WhatsApp alerts (Settings > Messages)
//   contract-punches      every 10 min: machine punches of contract workers fill the muster
//   nightly               once a day after 02:00 IST, per company (?job=nightly runs it again now): re-checks the last 7 days of
//                         attendance, deletes phone selfies never used for a punch, expires old comp-offs,
//                         reminds people and HR about documents that are about to expire
import "server-only";
import { prisma } from "@/lib/db";
import { istNow, nightlyRecompute, processRecomputeQueue } from "@/lib/services/attendance/compute";
import { checkConnectionHealth } from "@/lib/services/attendance/health";
import { checkMissedPunches } from "@/lib/services/attendance/missed-punches";
import { deleteUnusedSelfies } from "@/lib/services/attendance/selfies";
import { expireCompOffs } from "@/lib/services/leave/admin";
import { runTaskJobs } from "@/lib/services/tasks/jobs";
import { sendExpiryReminders } from "@/lib/services/documents";
import { runApprovalJobs } from "@/lib/services/approval-flow";
import { processDeliveries } from "@/lib/services/messaging";
import { syncMachinePunches } from "@/lib/services/contractors/daily";

export type JobName = "attendance-recompute" | "attendance-health" | "tasks" | "nightly" | "missed-punches" | "approvals" | "messages" | "contract-punches";
export const JOB_NAMES: JobName[] = ["attendance-recompute", "attendance-health", "tasks", "nightly", "missed-punches", "approvals", "messages", "contract-punches"];

const EVERY_MIN: Record<Exclude<JobName, "nightly">, number> = { "attendance-recompute": 1, "attendance-health": 10, tasks: 5, "missed-punches": 1, approvals: 1, messages: 1, "contract-punches": 10 };
const NIGHTLY_AFTER = "02:00";
const NIGHTLY_KIND = "NIGHTLY";
const LOCK_KEY = 482_719_311; // any fixed number; pg_try_advisory_xact_lock

const G = globalThis as typeof globalThis & { __hrmsJobsLast?: Map<string, number> };
const last = (G.__hrmsJobsLast ??= new Map<string, number>());

export type TickReport = {
  at: string;
  ran: { job: JobName; ms: number; result: unknown }[];
  skipped: { job: JobName; reason: string }[];
  locked?: boolean;
};

/** 02:00 IST on the IST calendar date of `now`, as a UTC instant. */
function nightlyStart(now: Date): Date {
  const day = istNow(now).slice(0, 10);
  return new Date(`${day}T${NIGHTLY_AFTER}:00+05:30`);
}

async function runNightly(now: Date, force: boolean) {
  const since = nightlyStart(now);
  const tenants = await prisma.tenant.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } });
  const out: Record<string, unknown>[] = [];
  for (const t of tenants) {
    const done = await prisma.syncRunLog.count({ where: { tenantId: t.id, kind: NIGHTLY_KIND, startedAt: { gte: since }, outcome: "OK" } });
    if (done && !force) continue;
    const log = await prisma.syncRunLog.create({ data: { tenantId: t.id, kind: NIGHTLY_KIND, params: { by: "scheduler" } } });
    try {
      const recompute = await nightlyRecompute(t.id);
      const selfiesDeleted = await deleteUnusedSelfies(t.id);
      const compOffsExpired = await expireCompOffs(t.id);
      const documentReminders = (await sendExpiryReminders(t.id)).reminded;
      const stats = { recompute, selfiesDeleted, compOffsExpired, documentReminders };
      await prisma.syncRunLog.update({ where: { id: log.id }, data: { finishedAt: new Date(), outcome: "OK", stats: JSON.parse(JSON.stringify(stats)) } });
      out.push({ tenantId: t.id, ...stats });
    } catch (e) {
      // One company's failure must not stop the others; it is retried on the next tick.
      console.error(`[jobs] nightly failed for tenant ${t.id}`, e);
      await prisma.syncRunLog.update({ where: { id: log.id }, data: { finishedAt: new Date(), outcome: "FAILED", error: e instanceof Error ? e.message.slice(0, 300) : "Failed" } });
      out.push({ tenantId: t.id, error: "failed, see the server log" });
    }
  }
  return { companies: out.length, results: out };
}

async function runOne(job: JobName, now: Date, asked: boolean): Promise<unknown> {
  switch (job) {
    case "attendance-recompute":
      return processRecomputeQueue({ limit: 5000 });
    case "attendance-health": {
      const tenants = await prisma.tenant.findMany({ select: { id: true } });
      for (const t of tenants) await checkConnectionHealth(t.id, now);
      return { companies: tenants.length };
    }
    case "tasks": {
      const reports = await runTaskJobs("all", { now });
      return reports.map((r) => ({ tenantId: r.tenantId, ran: r.ran }));
    }
    case "missed-punches":
      return checkMissedPunches({ now, force: asked });
    case "nightly":
      return runNightly(now, asked);
    case "approvals":
      return runApprovalJobs(now);
    case "messages":
      return processDeliveries(now);
    case "contract-punches":
      return syncMachinePunches(now);
  }
}

function due(job: JobName, now: Date, only: JobName[] | null): string | null {
  if (only) return only.includes(job) ? null : "not asked for";
  if (job === "nightly") return istNow(now).slice(11, 16) >= NIGHTLY_AFTER ? null : `runs after ${NIGHTLY_AFTER} IST`;
  const prev = last.get(job);
  const gap = EVERY_MIN[job] * 60_000 - 5_000; // a few seconds of slack for timer drift
  return prev && now.getTime() - prev < gap ? `runs every ${EVERY_MIN[job]} min` : null;
}

/** Runs every due job (or just `only`). Returns what ran; `locked` when another tick holds the lock. */
export async function runTick(opts: { now?: Date; only?: JobName[] } = {}): Promise<TickReport> {
  const now = opts.now ?? new Date();
  const report: TickReport = { at: now.toISOString(), ran: [], skipped: [] };
  const only = opts.only?.length ? opts.only : null;
  await prisma.$transaction(
    async (tx) => {
      const [{ ok }] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(${LOCK_KEY}) AS ok`;
      if (!ok) {
        report.locked = true;
        return;
      }
      for (const job of JOB_NAMES) {
        const why = due(job, now, only);
        if (why) {
          report.skipped.push({ job, reason: why });
          continue;
        }
        const t0 = Date.now();
        try {
          const result = await runOne(job, now, !!only);
          last.set(job, now.getTime());
          report.ran.push({ job, ms: Date.now() - t0, result });
        } catch (e) {
          console.error(`[jobs] ${job} failed`, e);
          report.ran.push({ job, ms: Date.now() - t0, result: { error: "failed, see the server log" } });
        }
      }
    },
    { maxWait: 5_000, timeout: 15 * 60_000 },
  );
  return report;
}
