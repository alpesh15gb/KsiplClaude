// Recurring task generator (spec §7.3). Runs at 00:05 IST and creates that
// day's instances only. Idempotent: the unique (rule, assignee, occurrenceDate)
// key means a second run the same day creates nothing.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { istAt, isWeekOff, occursOn, type WeekOffRule } from "./core";
import { availability, peopleByIds, shiftInfo } from "./people";
import { notify } from "./notify";
import { auditSafe } from "./audit";
import type { AppContext } from "@/lib/auth/session";

export type GenerateResult = { created: string[]; skipped: { ruleId: string; employeeId: string; reason: string }[]; missed: number };

export async function generateRecurring(tenantId: string, dateKey: string, opts: { ruleIds?: string[]; now?: Date } = {}): Promise<GenerateResult> {
  const now = opts.now ?? new Date();
  const day = new Date(`${dateKey}T00:00:00Z`);
  const rules = await prisma.recurrenceRule.findMany({
    where: { tenantId, pausedAt: null, startDate: { lte: day }, OR: [{ endDate: null }, { endDate: { gte: day } }], ...(opts.ruleIds ? { id: { in: opts.ruleIds } } : {}) },
    include: { template: { select: { title: true, description: true, categoryId: true, priority: true, estimatedMinutes: true, checklist: true, proofRequired: true, verificationRequired: true } } },
  });
  const out: GenerateResult = { created: [], skipped: [], missed: 0 };
  if (!rules.length) return out;
  const allIds = [...new Set(rules.flatMap((r) => [...r.assigneeEmployeeIds, r.backupEmployeeId ?? ""]).filter(Boolean))];
  const [shifts, people, avail] = await Promise.all([shiftInfo(tenantId, allIds, day), peopleByIds(tenantId, allIds), availability(tenantId, allIds, dateKey, dateKey)]);

  for (const rule of rules) {
    const like = {
      frequency: rule.frequency,
      interval: rule.interval,
      byWeekdays: rule.byWeekdays,
      byMonthDay: rule.byMonthDay,
      startDate: rule.startDate.toISOString().slice(0, 10),
      endDate: rule.endDate?.toISOString().slice(0, 10) ?? null,
      pausedAt: rule.pausedAt,
    };
    if (!occursOn(like, dateKey)) continue;
    if (rule.maxOccurrences) {
      const made = await prisma.task.groupBy({ by: ["occurrenceDate"], where: { recurrenceRuleId: rule.id } });
      if (made.length >= rule.maxOccurrences) continue;
    }
    for (const empId of rule.assigneeEmployeeIds) {
      let assignee = empId;
      const sh = shifts.get(empId);
      const weekOff: WeekOffRule = sh?.weekOff ?? { days: [0] };
      const av = avail.get(empId);
      if (rule.skipNonWorkingDays && (isWeekOff(dateKey, weekOff) || av?.holidays.has(dateKey))) {
        out.skipped.push({ ruleId: rule.id, employeeId: empId, reason: "non-working day" });
        continue;
      }
      if (av?.leaveDays.has(dateKey)) {
        if (rule.onLeave === "SKIP_NOTIFY") {
          out.skipped.push({ ruleId: rule.id, employeeId: empId, reason: "on leave" });
          await notify({ tenantId, to: rule.createdById, kind: "task.recurring_skipped", title: `Skipped "${rule.template.title}"`, body: `${people.get(empId)?.name ?? "Someone"} is on leave today.`, href: "/team" }, now);
          continue;
        }
        if (rule.onLeave === "ASSIGN_BACKUP" && rule.backupEmployeeId) assignee = rule.backupEmployeeId;
      }
      // Already made today (the scheduler runs this every few minutes): skip quietly instead of
      // relying on the unique key, which would log a database error on every run.
      if (await prisma.task.count({ where: { recurrenceRuleId: rule.id, assigneeEmployeeId: assignee, occurrenceDate: day } })) continue;
      // Previous instance still open?
      if (rule.ifPreviousOpen === "MARK_MISSED") {
        const prev = await prisma.task.findMany({ where: { recurrenceRuleId: rule.id, assigneeEmployeeId: assignee, status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] }, occurrenceDate: { lt: day } } });
        for (const p of prev) {
          await prisma.task.update({ where: { id: p.id }, data: { status: "CANCELLED", cancelReason: "MISSED", statusBeforeCancel: p.status, cancelledAt: now } });
          await prisma.taskStatusHistory.create({ data: { tenantId, taskId: p.id, event: "CANCELLED", fromStatus: p.status, toStatus: "CANCELLED", reason: "Missed: the next occurrence was created" } });
          out.missed++;
        }
      }
      const person = people.get(assignee);
      const due = istAt(dateKey, rule.dueTime || shifts.get(assignee)?.shiftEnd || "18:30");
      const checklist = Array.isArray(rule.template.checklist) ? (rule.template.checklist as unknown[]).map(String) : [];
      try {
        const t = await prisma.task.create({
          data: {
            tenantId,
            title: rule.template.title,
            description: rule.template.description,
            origin: "RECURRING",
            assigneeEmployeeId: assignee,
            assignedByEmployeeId: rule.createdById,
            verifierEmployeeId: rule.createdById,
            teamManagerIdSnapshot: person?.managerId ?? null,
            departmentIdSnapshot: person?.departmentId ?? null,
            projectId: rule.projectId,
            categoryId: rule.template.categoryId,
            priority: rule.template.priority,
            dueAt: due,
            originalDueAt: due,
            estimatedMinutes: rule.template.estimatedMinutes,
            proofRequired: rule.template.proofRequired,
            verificationRequired: rule.template.verificationRequired,
            templateId: rule.templateId,
            recurrenceRuleId: rule.id,
            occurrenceDate: day,
            createdAt: now,
            checklist: { create: checklist.map((text, i) => ({ text, position: i })) },
            history: { create: { tenantId, event: "CREATED", toStatus: "TODO", toAssigneeId: assignee, toDueAt: due, reason: "Recurring", at: now } },
          },
        });
        out.created.push(t.id);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") continue; // already made today
        throw e;
      }
    }
    await prisma.recurrenceRule.update({ where: { id: rule.id }, data: { lastGeneratedOn: day } });
  }
  return out;
}

export async function listRules(tenantId: string, createdById?: string) {
  const rules = await prisma.recurrenceRule.findMany({
    where: { tenantId, ...(createdById ? { createdById } : {}) },
    include: { template: { select: { title: true, priority: true, proofRequired: true } } },
    orderBy: { createdAt: "desc" },
  });
  const people = await peopleByIds(tenantId, rules.flatMap((r) => r.assigneeEmployeeIds));
  return { rules, people };
}

/** Pause or resume a rule. Pass `ctx` (optional) so the change is written to the audit log. */
export async function setRulePaused(tenantId: string, ruleId: string, byEmployeeId: string, paused: boolean, isAdmin = false, ctx?: AppContext | null) {
  const rule = await prisma.recurrenceRule.findFirst({ where: { id: ruleId, tenantId } });
  if (!rule) throw new Error("Not found");
  if (rule.createdById !== byEmployeeId && !isAdmin) throw new Error("Only the person who set it up can change it.");
  const updated = await prisma.recurrenceRule.update({ where: { id: ruleId }, data: { pausedAt: paused ? new Date() : null } });
  await auditSafe(ctx, "tasks.recurrence_pause", "RecurrenceRule", ruleId, { before: { pausedAt: rule.pausedAt }, after: { pausedAt: updated.pausedAt } });
  return updated;
}
