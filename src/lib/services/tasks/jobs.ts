// Scheduled jobs for tasks (spec §7.3, §7.8, §7.10), run by POST
// /api/v1/tasks/jobs from an external cron (every 5–15 minutes is enough).
//  - recurring: today's recurring instances (00:05 IST onwards; idempotent by
//    the unique (rule, assignee, occurrenceDate) key).
//  - eod: each manager's end-of-day summary at TaskSettings.eodSummaryTime.
//  - md-daily / md-weekly: the MD digest at mdDailyDigestTime (weekly on
//    mdWeeklyDigestDay, ISO weekday, default Monday).
//  - overdue: one push to the assignee per task per due date when it goes
//    overdue, plus at most one "N tasks went overdue in your team" push per
//    manager (and assigner) per hour.
//  - qs-alerts: QS register items due soon, overdue or stuck at one stage, and
//    action points past their date (from 09:30 IST; each alert is sent once).
// Every job is safe to repeat: summaries and digests are skipped when that
// day's snapshot already exists (unless forced), overdue pushes are keyed.
import "server-only";
import { prisma } from "@/lib/db";
import { addDaysKey, isoWeekdayOfKey, istDateKey, istTime, weekStartKey } from "./core";
import { generateRecurring } from "./recurring";
import { runEndOfDaySummaries, runMdDigests } from "./report";
import { getTaskSettings } from "./settings";
import { notify } from "./notify";
import { peopleByIds } from "./people";
import { QS_ALERTS_AT, runQsAlerts } from "./qs-more";

export type TaskJobName = "recurring" | "eod" | "md-daily" | "md-weekly" | "overdue" | "qs-alerts" | "all";

export type TenantJobReport = {
  tenantId: string;
  ran: string[];
  skipped: { job: string; reason: string }[];
  results: Record<string, unknown>;
};

const RECURRING_AT = "00:05";
/** Only tasks that went overdue in this window are pushed (no flood after downtime or on first deploy). */
const OVERDUE_LOOKBACK_MS = 24 * 3600_000;

const dbDate = (key: string) => new Date(`${key}T00:00:00Z`);

export async function runTaskJobs(job: TaskJobName, opts: { tenantId?: string; now?: Date; force?: boolean } = {}): Promise<TenantJobReport[]> {
  const now = opts.now ?? new Date();
  const tenants = opts.tenantId
    ? await prisma.tenant.findMany({ where: { id: opts.tenantId }, select: { id: true } })
    : await prisma.tenant.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } });
  const out: TenantJobReport[] = [];
  for (const t of tenants) {
    const report: TenantJobReport = { tenantId: t.id, ran: [], skipped: [], results: {} };
    try {
      await runForTenant(t.id, job, now, !!opts.force, report);
    } catch (e) {
      // One company's failure must not stop the others; the error is logged and reported.
      console.error(`[tasks-jobs] ${job} failed for tenant ${t.id}:`, e);
      report.results.error = "This job failed for this company. See the server log.";
    }
    out.push(report);
  }
  return out;
}

async function runForTenant(tenantId: string, job: TaskJobName, now: Date, force: boolean, r: TenantJobReport) {
  const settings = await getTaskSettings(tenantId);
  const today = istDateKey(now);
  const time = istTime(now);
  const scheduled = job === "all";
  const want = (name: Exclude<TaskJobName, "all">) => job === name || job === "all";

  // Recurring instances for today.
  if (want("recurring")) {
    if (scheduled && time < RECURRING_AT) r.skipped.push({ job: "recurring", reason: `Runs from ${RECURRING_AT} IST.` });
    else {
      const g = await generateRecurring(tenantId, today, { now });
      r.ran.push("recurring");
      r.results.recurring = { created: g.created.length, skipped: g.skipped.length, missed: g.missed };
    }
  }

  // Overdue pushes (every run).
  if (want("overdue")) {
    r.ran.push("overdue");
    r.results.overdue = await notifyOverdue(tenantId, now);
  }

  // QS register alerts.
  if (want("qs-alerts")) {
    if (scheduled && time < QS_ALERTS_AT) r.skipped.push({ job: "qs-alerts", reason: `Runs from ${QS_ALERTS_AT} IST.` });
    else {
      r.ran.push("qs-alerts");
      r.results["qs-alerts"] = await runQsAlerts(tenantId, now);
    }
  }

  // End-of-day summaries.
  if (want("eod")) {
    const already = !force && (await prisma.taskSummarySnapshot.count({ where: { tenantId, kind: "MANAGER_EOD", periodStart: dbDate(today) } })) > 0;
    if (scheduled && time < settings.eodSummaryTime) r.skipped.push({ job: "eod", reason: `Runs at ${settings.eodSummaryTime} IST.` });
    else if (already) r.skipped.push({ job: "eod", reason: "Already sent today." });
    else {
      r.ran.push("eod");
      r.results.eod = await runEndOfDaySummaries(tenantId, now);
    }
  }

  // MD daily digest (covers yesterday).
  if (want("md-daily")) {
    const at = settings.mdDailyDigestTime;
    const yesterday = addDaysKey(today, -1);
    const already = !force && (await prisma.taskSummarySnapshot.count({ where: { tenantId, kind: "MD_DAILY", periodStart: dbDate(yesterday) } })) > 0;
    if (scheduled && !at) r.skipped.push({ job: "md-daily", reason: "The daily digest is switched off." });
    else if (scheduled && at && time < at) r.skipped.push({ job: "md-daily", reason: `Runs at ${at} IST.` });
    else if (already) r.skipped.push({ job: "md-daily", reason: "Already sent for yesterday." });
    else {
      r.ran.push("md-daily");
      r.results["md-daily"] = await runMdDigests(tenantId, "daily", now);
    }
  }

  // MD weekly digest (covers last week, Monday to Sunday).
  if (want("md-weekly")) {
    const day = settings.mdWeeklyDigestDay;
    const at = settings.mdDailyDigestTime ?? "08:30";
    const lastWeekStart = addDaysKey(weekStartKey(today), -7);
    const already = !force && (await prisma.taskSummarySnapshot.count({ where: { tenantId, kind: "MD_WEEKLY", periodStart: dbDate(lastWeekStart) } })) > 0;
    if (scheduled && !day) r.skipped.push({ job: "md-weekly", reason: "The weekly digest is switched off." });
    else if (scheduled && day && isoWeekdayOfKey(today) !== day) r.skipped.push({ job: "md-weekly", reason: "Not the digest day." });
    else if (scheduled && time < at) r.skipped.push({ job: "md-weekly", reason: `Runs at ${at} IST.` });
    else if (already) r.skipped.push({ job: "md-weekly", reason: "Already sent for last week." });
    else {
      r.ran.push("md-weekly");
      r.results["md-weekly"] = await runMdDigests(tenantId, "weekly", now);
    }
  }
}

/**
 * Tasks whose current due time passed within the lookback window and are still
 * open: one push to the assignee per task per due date (groupKey
 * "task-overdue:<taskId>:<dueDate>:<assignee>"), and at most one summary push
 * per manager per hour ("2 tasks went overdue in your team").
 */
export async function notifyOverdue(tenantId: string, now = new Date()) {
  const tasks = await prisma.task.findMany({
    where: {
      tenantId,
      status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] },
      dueAt: { lt: now, gte: new Date(now.getTime() - OVERDUE_LOOKBACK_MS) },
      NOT: { proposalStatus: { in: ["PENDING", "REJECTED"] } },
    },
    select: { id: true, title: true, dueAt: true, assigneeEmployeeId: true, assignedByEmployeeId: true, teamManagerIdSnapshot: true, isPrivate: true },
    orderBy: { dueAt: "asc" },
    take: 5000,
  });
  if (!tasks.length) return { assignees: 0, managers: 0 };

  const keyOf = (t: (typeof tasks)[number]) => `task-overdue:${t.id}:${istDateKey(t.dueAt!)}`;
  const groupKeys = tasks.map((t) => `${keyOf(t)}:${t.assigneeEmployeeId}`);
  const sent = new Set(
    (await prisma.workNotification.findMany({ where: { tenantId, groupKey: { in: groupKeys } }, select: { groupKey: true } })).map((n) => n.groupKey),
  );
  const fresh = tasks.filter((t) => !sent.has(`${keyOf(t)}:${t.assigneeEmployeeId}`));

  let assignees = 0;
  for (const t of fresh) {
    const n = await notify({ tenantId, to: t.assigneeEmployeeId, kind: "task.overdue", title: "A task is overdue", body: t.title, href: `/tasks/${t.id}`, taskId: t.id, mergeKey: keyOf(t) }, now);
    if (n) assignees++;
  }

  // Managers (team snapshot) and assigners: at most one push per hour, counting
  // the tasks that went overdue since their last such push.
  const duesByManager = new Map<string, Date[]>();
  for (const t of tasks) {
    if (t.isPrivate) continue;
    for (const m of new Set([t.teamManagerIdSnapshot, t.assignedByEmployeeId])) {
      if (!m || m === t.assigneeEmployeeId) continue;
      duesByManager.set(m, [...(duesByManager.get(m) ?? []), t.dueAt!]);
    }
  }
  const last = duesByManager.size
    ? await prisma.workNotification.groupBy({
        by: ["recipientEmployeeId"],
        where: { tenantId, kind: "task.team_overdue", recipientEmployeeId: { in: [...duesByManager.keys()] }, createdAt: { gte: new Date(now.getTime() - OVERDUE_LOOKBACK_MS) } },
        _max: { createdAt: true },
      })
    : [];
  const lastAt = new Map(last.map((l) => [l.recipientEmployeeId, l._max.createdAt]));
  const people = await peopleByIds(tenantId, duesByManager.keys());
  let managers = 0;
  for (const [m, dues] of duesByManager) {
    if (!people.has(m)) continue;
    const prev = lastAt.get(m) ?? null;
    if (prev && now.getTime() - prev.getTime() < 3600_000) continue;
    const count = dues.filter((d) => !prev || d.getTime() > prev.getTime()).length;
    if (!count) continue;
    const n = await notify({ tenantId, to: m, kind: "task.team_overdue", title: `${count} task${count === 1 ? "" : "s"} went overdue in your team`, href: "/team" }, now);
    if (n) managers++;
  }
  return { assignees, managers };
}
