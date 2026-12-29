// Task commands and queries (spec §7.1–7.7). Every write checks scope here,
// writes TaskStatusHistory and notifies per §7.10. Server-only; used by the
// web server actions and the /api/v1 routes alike.
import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma, type Task, type TaskStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import {
  BLOCKED_REASONS,
  CANCEL_REASONS,
  addDaysKey,
  checkTransition,
  isDone,
  isOpen,
  istAt,
  istDateKey,
  istTime,
  nextWorkingDay,
  resolveDue,
  type DueChip,
  type TaskStatusKey,
} from "./core";
import { assignableIds, assignsCompanyWide, availability, peopleByIds, seesAllTasks, shiftInfo, type PersonLite } from "./people";
import { notify } from "./notify";
import { getTaskSettings } from "./settings";
import { auditSafe } from "./audit";

export class TaskError extends Error {
  constructor(
    message: string,
    public status: 400 | 403 | 404 | 409 | 422 = 400,
    public field?: string,
  ) {
    super(message);
  }
}

const me = (ctx: AppContext) => {
  if (!ctx.employee) throw new TaskError("Tasks need an employee record. Ask HR Admin to link your account.", 403);
  return ctx.employee.id;
};

// ─── Access ──────────────────────────────────────────────────────────────

export type TaskAccess = {
  canView: boolean;
  isAssignee: boolean;
  isAssigner: boolean;
  isVerifier: boolean;
  isManagerInScope: boolean;
  /** MD / HR browsing someone else's team: read-only unless they assigned it. */
  readOnly: boolean;
  canEdit: boolean;
  canVerify: boolean;
  canReassign: boolean;
  canCancel: boolean;
  canComment: boolean;
};

type AccessTask = Pick<Task, "assigneeEmployeeId" | "assignedByEmployeeId" | "verifierEmployeeId" | "teamManagerIdSnapshot" | "isPrivate" | "origin">;

export function taskAccess(ctx: AppContext, t: AccessTask): TaskAccess {
  const id = ctx.employee?.id ?? "__none__";
  const isAssignee = t.assigneeEmployeeId === id;
  const isAssigner = t.assignedByEmployeeId === id && !isAssignee;
  const inTeam = ctx.actor.teamIds.has(t.assigneeEmployeeId) || t.teamManagerIdSnapshot === id;
  const isManagerInScope = !isAssignee && inTeam;
  const isVerifier = !isAssignee && (t.verifierEmployeeId === id || isAssigner || isManagerInScope);
  const all = seesAllTasks(ctx);
  const privateBlocked = t.isPrivate && !isAssignee;
  const canView = !privateBlocked && (isAssignee || isAssigner || isVerifier || isManagerInScope || all);
  const acting = isAssigner || isManagerInScope;
  return {
    canView,
    isAssignee,
    isAssigner,
    isVerifier,
    isManagerInScope,
    readOnly: canView && !isAssignee && !acting && !isVerifier,
    canEdit: isAssigner || isManagerInScope || (isAssignee && (t.origin === "PERSONAL" || t.origin === "PROPOSED")),
    canVerify: isVerifier,
    canReassign: acting,
    canCancel: acting || (isAssignee && t.origin === "PERSONAL"),
    canComment: canView && !ctx.roles.every((r) => r === "AUDITOR"),
  };
}

async function loadTask(ctx: AppContext, id: string) {
  const t = await prisma.task.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!t) throw new TaskError("That task wasn't found.", 404);
  const access = taskAccess(ctx, t);
  if (!access.canView) throw new TaskError("That task wasn't found.", 404);
  return { t, access };
}

async function history(
  tx: Prisma.TransactionClient,
  t: Pick<Task, "id" | "tenantId">,
  event: Prisma.TaskStatusHistoryUncheckedCreateInput["event"],
  data: Partial<Prisma.TaskStatusHistoryUncheckedCreateInput>,
) {
  await tx.taskStatusHistory.create({ data: { tenantId: t.tenantId, taskId: t.id, event, ...data } });
}

// ─── Create ──────────────────────────────────────────────────────────────

export type CreateTaskInput = {
  title: string;
  description?: string | null;
  assigneeIds: string[];
  due?: { chip: DueChip; date?: string; time?: string } | null;
  priority?: "LOW" | "NORMAL" | "HIGH";
  projectId?: string | null;
  categoryId?: string | null;
  estimatedMinutes?: number | null;
  checklist?: string[];
  checklistRequired?: boolean;
  proofRequired?: boolean;
  verificationRequired?: boolean;
  startDate?: string | null;
  templateId?: string | null;
  personal?: boolean;
  propose?: boolean;
  recurrence?: { frequency: "DAILY" | "WEEKLY" | "MONTHLY"; byWeekdays?: number[]; byMonthDay?: number | null; interval?: number; endDate?: string | null } | null;
  saveAsTemplate?: { name: string; scope?: "PERSONAL" | "DEPARTMENT" | "COMPANY" } | null;
  /** Assign even when the assignee is on leave/holiday that day. */
  force?: boolean;
  clientAt?: string | null;
};

export type AssignWarning = { employeeId: string; name: string; kind: "leave" | "pending_leave" | "holiday" | "week_off"; date: string };

export type CreateResult = { batchId: string | null; taskIds: string[]; warnings: AssignWarning[]; recurrenceRuleId?: string | null; templateId?: string | null };

export async function createTasks(ctx: AppContext, input: CreateTaskInput, now = new Date()): Promise<CreateResult> {
  const myId = me(ctx);
  const title = input.title.trim();
  if (title.length < 3 || title.length > 150) throw new TaskError("Title needs 3 to 150 characters.", 422, "title");
  if ((input.description?.length ?? 0) > 2000) throw new TaskError("Description can be at most 2,000 characters.", 422, "description");
  const checklist = (input.checklist ?? []).map((s) => s.trim()).filter(Boolean);
  if (checklist.length > 30) throw new TaskError("A checklist can have at most 30 items.", 422, "checklist");
  if (input.estimatedMinutes != null && (input.estimatedMinutes < 0 || input.estimatedMinutes > 200 * 60)) throw new TaskError("Estimate can be at most 200 hours.", 422, "estimatedMinutes");

  const settings = await getTaskSettings(ctx.tenant.id);
  const personal = !!input.personal || !!input.propose;
  const assignees = personal ? [myId] : [...new Set(input.assigneeIds)];
  if (!assignees.length) throw new TaskError("Pick at least one person.", 422, "assigneeIds");
  if (assignees.length > 200) throw new TaskError("You can assign to at most 200 people at once.", 422, "assigneeIds");
  if (!personal) {
    const allowed = await assignableIds(ctx);
    const outside = assignees.filter((a) => !allowed.has(a));
    if (outside.length) throw new TaskError("Some people aren't in your team, so you can't assign to them.", 403, "assigneeIds");
  }
  if (settings.projectRequired && !personal && !input.projectId) throw new TaskError("Pick a project or site.", 422, "projectId");
  if (input.projectId) {
    const p = await prisma.project.findFirst({ where: { id: input.projectId, tenantId: ctx.tenant.id }, select: { status: true } });
    if (!p) throw new TaskError("That project wasn't found.", 422, "projectId");
    if (p.status === "CLOSED") throw new TaskError("That project is closed.", 422, "projectId");
  }

  const [shifts, people] = await Promise.all([shiftInfo(ctx.tenant.id, assignees, now), peopleByIds(ctx.tenant.id, assignees)]);
  const dueFor = (empId: string): Date | null => {
    if (!input.due) {
      if (personal) return null;
      input.due = { chip: "TODAY" };
    }
    const sh = shifts.get(empId);
    return resolveDue(input.due.chip, { now, shiftEnd: sh?.shiftEnd ?? settings.defaultDueTime, weekOff: sh?.weekOff, pickedDate: input.due.date, pickedTime: input.due.time });
  };
  const dues = new Map(assignees.map((a) => [a, dueFor(a)] as const));
  if (!input.recurrence) {
    for (const d of dues.values()) if (d && d.getTime() < now.getTime() - 60_000) throw new TaskError("Due time is in the past. Pick Tomorrow or a later time.", 422, "due");
  }

  // Leave / holiday / week-off warnings (spec §7.4 A edge cases).
  const warnings: AssignWarning[] = [];
  if (!personal) {
    const keys = [...dues.values()].filter(Boolean).map((d) => istDateKey(d!));
    const from = keys.sort()[0];
    const to = keys.sort().at(-1);
    const avail = from && to ? await availability(ctx.tenant.id, assignees, from, to) : new Map();
    for (const a of assignees) {
      const d = dues.get(a);
      if (!d) continue;
      const key = istDateKey(d);
      const av = avail.get(a);
      const name = people.get(a)?.name ?? "Someone";
      if (av?.leaveDays.has(key)) warnings.push({ employeeId: a, name, kind: "leave", date: key });
      else if (av?.holidays.has(key)) warnings.push({ employeeId: a, name, kind: "holiday", date: key });
      else if (av?.pendingLeaveDays.has(key)) warnings.push({ employeeId: a, name, kind: "pending_leave", date: key });
      else {
        const { isWeekOff } = await import("./core");
        if (isWeekOff(key, shifts.get(a)!.weekOff)) warnings.push({ employeeId: a, name, kind: "week_off", date: key });
      }
    }
    const hard = warnings.filter((w) => w.kind !== "pending_leave");
    if (hard.length && !input.force) {
      return { batchId: null, taskIds: [], warnings };
    }
  }

  const priority = input.priority ?? "NORMAL";
  const category = input.categoryId ? await prisma.taskCategory.findFirst({ where: { id: input.categoryId, tenantId: ctx.tenant.id } }) : null;
  const verification = settings.verificationMode === "REQUIRED" || (settings.verificationMode === "OPTIONAL" && !!input.verificationRequired) || category?.verificationMode === "REQUIRED";
  const proofRequired = !!input.proofRequired || !!category?.defaultProofRequired;

  // Template (explicit save, or the hidden one a recurrence needs).
  let templateId = input.templateId ?? null;
  const needTemplate = input.saveAsTemplate || input.recurrence;
  if (needTemplate) {
    const dueTime = input.due?.time ?? (input.due?.chip === "PICK" ? undefined : undefined);
    const tpl = await prisma.taskTemplate.create({
      data: {
        tenantId: ctx.tenant.id,
        name: input.saveAsTemplate?.name?.trim() || title,
        scope: input.saveAsTemplate?.scope ?? "PERSONAL",
        ownerEmployeeId: myId,
        departmentId: null,
        title,
        description: input.description ?? null,
        categoryId: input.categoryId ?? null,
        priority,
        dueRule: { dayOffset: input.due?.chip === "TOMORROW" ? 1 : 0, time: dueTime ?? settings.defaultDueTime, shiftEnd: !dueTime },
        estimatedMinutes: input.estimatedMinutes ?? null,
        checklist,
        proofRequired,
        verificationRequired: verification,
        defaultProjectId: input.projectId ?? null,
        defaultAssigneeIds: personal ? [] : assignees,
        isActive: !!input.saveAsTemplate,
      },
    });
    if (!templateId) templateId = tpl.id;
  } else if (templateId) {
    await prisma.taskTemplate.updateMany({ where: { id: templateId, tenantId: ctx.tenant.id }, data: { useCount: { increment: 1 } } });
  }

  // Recurring: store the rule; today's instance is created by the generator.
  if (input.recurrence && !personal) {
    const r = input.recurrence;
    const firstDue = [...dues.values()][0];
    const rule = await prisma.recurrenceRule.create({
      data: {
        tenantId: ctx.tenant.id,
        templateId: templateId!,
        createdById: myId,
        assigneeEmployeeIds: assignees,
        projectId: input.projectId ?? null,
        frequency: r.frequency,
        interval: Math.max(1, r.interval ?? 1),
        byWeekdays: r.frequency === "WEEKLY" ? (r.byWeekdays?.length ? r.byWeekdays : [isoDow(istDateKey(now))]) : [],
        byMonthDay: r.frequency === "MONTHLY" ? (r.byMonthDay ?? Number(istDateKey(now).slice(8, 10))) : null,
        dueTime: firstDue ? istTime(firstDue) : settings.defaultDueTime,
        startDate: new Date(`${istDateKey(now)}T00:00:00Z`),
        endDate: r.endDate ? new Date(`${r.endDate}T00:00:00Z`) : null,
      },
    });
    const { generateRecurring } = await import("./recurring");
    const gen = await generateRecurring(ctx.tenant.id, istDateKey(now), { ruleIds: [rule.id], now });
    await auditSafe(ctx, "tasks.create", "RecurrenceRule", rule.id, { after: { title, frequency: r.frequency, assigneeIds: assignees, created: gen.created.length } });
    return { batchId: null, taskIds: gen.created, warnings: [], recurrenceRuleId: rule.id, templateId };
  }

  const batchId = assignees.length > 1 ? randomUUID() : null;
  const clientAt = input.clientAt ? new Date(input.clientAt) : null;
  const teamOf = new Map([...people.values()].map((p) => [p.id, p]));
  const ids: string[] = [];
  await prisma.$transaction(async (tx) => {
    for (const a of assignees) {
      const p = teamOf.get(a);
      const due = dues.get(a) ?? null;
      const task = await tx.task.create({
        data: {
          tenantId: ctx.tenant.id,
          title,
          description: input.description?.trim() || null,
          origin: input.propose ? "PROPOSED" : personal ? "PERSONAL" : "ASSIGNED",
          assigneeEmployeeId: a,
          assignedByEmployeeId: myId,
          verifierEmployeeId: personal ? null : myId,
          teamManagerIdSnapshot: p?.managerId ?? null,
          departmentIdSnapshot: p?.departmentId ?? null,
          projectId: input.projectId ?? null,
          categoryId: input.categoryId ?? null,
          priority,
          startDate: input.startDate ? new Date(`${input.startDate}T00:00:00Z`) : null,
          dueAt: due,
          originalDueAt: due,
          estimatedMinutes: input.estimatedMinutes ?? null,
          proofRequired,
          checklistRequired: !!input.checklistRequired && checklist.length > 0,
          verificationRequired: verification && !personal,
          isPrivate: !!input.personal && !input.propose,
          proposalStatus: input.propose ? "PENDING" : null,
          batchId,
          templateId,
          seenAt: personal ? now : null,
          checklist: { create: checklist.map((text, i) => ({ text, position: i })) },
        },
      });
      ids.push(task.id);
      await history(tx, task, "CREATED", { toStatus: "TODO", toAssigneeId: a, toDueAt: due, actorEmployeeId: myId, clientAt });
    }
  });
  for (let i = 0; i < ids.length; i++) {
    await auditSafe(ctx, "tasks.create", "Task", ids[i], {
      after: { title, assigneeEmployeeId: assignees[i], dueAt: dues.get(assignees[i]) ?? null, priority, origin: input.propose ? "PROPOSED" : personal ? "PERSONAL" : "ASSIGNED", batchId },
    });
  }

  if (input.propose) {
    const managerId = teamOf.get(myId)?.managerId;
    if (managerId) {
      const req = await prisma.approvalRequest.create({
        data: {
          tenantId: ctx.tenant.id,
          module: "tasks",
          requestType: "TASK_PROPOSAL",
          entityType: "Task",
          entityId: ids[0],
          requesterEmployeeId: myId,
          summary: { title },
          // notifiedAt: the manager gets the task.proposed alert below, so the approvals job skips it.
          steps: { create: [{ tenantId: ctx.tenant.id, order: 1, approverEmployeeId: managerId, notifiedAt: now }] },
        },
      });
      await prisma.task.update({ where: { id: ids[0] }, data: { approvalRequestId: req.id } });
      await notify({ tenantId: ctx.tenant.id, to: managerId, kind: "task.proposed", title: `${ctx.employee!.preferredName ?? ctx.employee!.fullName} proposed a task`, body: title, href: `/tasks/report/proposals`, taskId: ids[0], actorEmployeeId: myId }, now);
    }
  } else if (!personal) {
    const from = ctx.employee!.preferredName ?? ctx.employee!.fullName;
    for (let i = 0; i < assignees.length; i++) {
      await notify(
        {
          tenantId: ctx.tenant.id,
          to: assignees[i],
          kind: "task.assigned",
          title: `${from} assigned you a task`,
          body: title,
          href: `/tasks/${ids[i]}`,
          taskId: ids[i],
          actorEmployeeId: myId,
          mergeKey: `assigned:${myId}`,
          mergedTitle: (c) => `${from} assigned you ${c} tasks`,
        },
        now,
      );
    }
  }
  return { batchId, taskIds: ids, warnings, templateId };
}

const isoDow = (key: string) => {
  const d = new Date(`${key}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

/** Undo within 5 minutes deletes the task(s) without notifying anyone else. */
export async function undoCreate(ctx: AppContext, taskIds: string[], now = new Date()) {
  const myId = me(ctx);
  const rows = await prisma.task.findMany({ where: { tenantId: ctx.tenant.id, id: { in: taskIds }, assignedByEmployeeId: myId } });
  const fresh = rows.filter((r) => now.getTime() - r.createdAt.getTime() < 5 * 60_000 && r.status === "TODO");
  if (!fresh.length) throw new TaskError("Undo is no longer available.", 409);
  await prisma.$transaction([
    prisma.workNotification.deleteMany({ where: { tenantId: ctx.tenant.id, taskId: { in: fresh.map((r) => r.id) } } }),
    prisma.task.deleteMany({ where: { id: { in: fresh.map((r) => r.id) } } }),
  ]);
  for (const r of fresh) await auditSafe(ctx, "tasks.undo_create", "Task", r.id, { before: { title: r.title, assigneeEmployeeId: r.assigneeEmployeeId, dueAt: r.dueAt } });
  return fresh.length;
}

// ─── Queries ─────────────────────────────────────────────────────────────

export const taskListSelect = {
  id: true,
  title: true,
  status: true,
  priority: true,
  origin: true,
  dueAt: true,
  originalDueAt: true,
  doneAt: true,
  startedAt: true,
  verifiedAt: true,
  createdAt: true,
  seenAt: true,
  startDate: true,
  assigneeEmployeeId: true,
  assignedByEmployeeId: true,
  verifierEmployeeId: true,
  teamManagerIdSnapshot: true,
  departmentIdSnapshot: true,
  projectId: true,
  categoryId: true,
  isPrivate: true,
  proofRequired: true,
  checklistRequired: true,
  verificationRequired: true,
  blockedReason: true,
  blockedNote: true,
  blockedAt: true,
  cancelReason: true,
  carryForwardCount: true,
  reopenCount: true,
  estimatedMinutes: true,
  loggedMinutes: true,
  batchId: true,
  proposalStatus: true,
  recurrenceRuleId: true,
  category: { select: { id: true, name: true, colour: true } },
  checklist: { select: { isDone: true } },
  _count: { select: { attachments: true, comments: true } },
} satisfies Prisma.TaskSelect;

export type TaskListRow = Prisma.TaskGetPayload<{ select: typeof taskListSelect }>;

export type MyTasks = {
  new: TaskListRow[];
  today: TaskListRow[];
  upcoming: TaskListRow[];
  done: TaskListRow[];
  blocked: number;
  overdue: number;
  projects: Map<string, { id: string; code: string; name: string }>;
  people: Map<string, PersonLite>;
};

/** Employee "My tasks": New · Today · Upcoming · Done (spec §7.5 A, ui-guide §7.6). */
export async function myTasks(ctx: AppContext, now = new Date()): Promise<MyTasks> {
  const myId = me(ctx);
  const today = istDateKey(now);
  const endToday = istAt(addDaysKey(today, 1), "00:00");
  const [open, done] = await Promise.all([
    prisma.task.findMany({
      where: { tenantId: ctx.tenant.id, assigneeEmployeeId: myId, status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] }, OR: [{ proposalStatus: null }, { proposalStatus: { not: "REJECTED" } }] },
      select: taskListSelect,
      orderBy: [{ dueAt: "asc" }],
      take: 500,
    }),
    prisma.task.findMany({
      where: { tenantId: ctx.tenant.id, assigneeEmployeeId: myId, status: { in: ["DONE", "VERIFIED"] }, doneAt: { gte: new Date(now.getTime() - 30 * 86400_000) } },
      select: taskListSelect,
      orderBy: { doneAt: "desc" },
      take: 200,
    }),
  ]);
  const out: MyTasks = { new: [], today: [], upcoming: [], done, blocked: 0, overdue: 0, projects: new Map(), people: new Map() };
  const rank = (t: TaskListRow) => {
    if (t.dueAt && t.dueAt < now) return 0; // overdue first
    if (t.status === "BLOCKED") return 3;
    if (t.dueAt && t.dueAt < endToday) return 1;
    return 2;
  };
  for (const t of open) {
    if (t.status === "BLOCKED") out.blocked++;
    if (t.dueAt && t.dueAt < now) out.overdue++;
    const startsLater = t.startDate && istDateKey(t.startDate) > today;
    const dueLater = t.dueAt && t.dueAt >= endToday;
    if (!t.seenAt && t.origin !== "PERSONAL" && t.origin !== "PROPOSED") out.new.push(t);
    else if (startsLater || (dueLater && t.status === "TODO")) out.upcoming.push(t);
    else out.today.push(t);
  }
  out.today.sort((a, b) => rank(a) - rank(b) || (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity));
  const all = [...open, ...done];
  out.projects = await projectsByIds(ctx.tenant.id, all.map((t) => t.projectId));
  out.people = await peopleByIds(ctx.tenant.id, all.map((t) => t.assignedByEmployeeId));
  return out;
}

export async function projectsByIds(tenantId: string, ids: (string | null)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))];
  if (!list.length) return new Map<string, { id: string; code: string; name: string }>();
  const rows = await prisma.project.findMany({ where: { tenantId, id: { in: list } }, select: { id: true, code: true, name: true } });
  return new Map(rows.map((r) => [r.id, r]));
}

export async function taskDetail(ctx: AppContext, id: string) {
  const { t, access } = await loadTask(ctx, id);
  if (access.isAssignee && !t.seenAt) await prisma.task.update({ where: { id }, data: { seenAt: new Date() } });
  const [checklist, comments, attachments, hist, entries, batch] = await Promise.all([
    prisma.taskChecklistItem.findMany({ where: { taskId: id }, orderBy: { position: "asc" } }),
    prisma.taskComment.findMany({ where: { taskId: id }, orderBy: { createdAt: "asc" }, include: { attachments: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true, purpose: true } } } }),
    prisma.taskAttachment.findMany({ where: { taskId: id }, orderBy: { createdAt: "asc" }, select: { id: true, fileName: true, mimeType: true, sizeBytes: true, purpose: true, capturedAt: true, gpsLat: true, gpsLng: true, fromCamera: true, uploadedById: true, createdAt: true, commentId: true } }),
    prisma.taskStatusHistory.findMany({ where: { taskId: id }, orderBy: { at: "asc" } }),
    prisma.timesheetEntry.findMany({ where: { taskId: id }, select: { minutes: true, workDate: true, employeeId: true } }),
    t.batchId ? prisma.task.findMany({ where: { tenantId: ctx.tenant.id, batchId: t.batchId }, select: { id: true, status: true, assigneeEmployeeId: true } }) : Promise.resolve([]),
  ]);
  const personIds = [t.assigneeEmployeeId, t.assignedByEmployeeId, t.verifierEmployeeId, t.teamManagerIdSnapshot, t.verifiedById, t.cancelledById, ...comments.map((c) => c.authorEmployeeId), ...hist.flatMap((h) => [h.actorEmployeeId, h.fromAssigneeId, h.toAssigneeId]), ...batch.map((b) => b.assigneeEmployeeId)];
  const [people, project, category] = await Promise.all([
    peopleByIds(ctx.tenant.id, personIds),
    t.projectId ? prisma.project.findFirst({ where: { id: t.projectId }, select: { id: true, code: true, name: true } }) : null,
    t.categoryId ? prisma.taskCategory.findFirst({ where: { id: t.categoryId }, select: { id: true, name: true, colour: true } }) : null,
  ]);
  const logged = entries.reduce((s, e) => s + e.minutes, 0);
  return { task: t, access, checklist, comments, attachments, history: hist, people, project, category, loggedMinutes: logged, batch };
}

// ─── Status changes ──────────────────────────────────────────────────────

export type StatusInput = {
  to: TaskStatusKey;
  blockedReason?: keyof typeof BLOCKED_REASONS;
  note?: string | null;
  clientAt?: string | null;
  /** Minutes to log on Done ("Log time?" chip). */
  logMinutes?: number | null;
  proofAttachmentIds?: string[];
};

export async function changeStatus(ctx: AppContext, id: string, input: StatusInput, now = new Date()) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, id);
  if (t.proposalStatus === "PENDING") throw new TaskError("This task is waiting for your supervisor's approval.", 409);
  const check = checkTransition(t.status as TaskStatusKey, input.to, access, { now, doneAt: t.doneAt, verifiedAt: t.verifiedAt, cancelledAt: t.cancelledAt });
  if (!check.ok) throw new TaskError(check.reason, 403);

  const data: Prisma.TaskUncheckedUpdateInput = { status: input.to as TaskStatus };
  if (input.to === "BLOCKED") {
    if (!input.blockedReason) throw new TaskError("Pick why it's blocked.", 422, "blockedReason");
    if (input.blockedReason === "OTHER" && !input.note?.trim()) throw new TaskError("Add a short note for Other.", 422, "note");
    data.blockedReason = input.blockedReason;
    data.blockedNote = input.note?.trim() || null;
    data.blockedAt = now;
  } else if (t.status === "BLOCKED") {
    data.blockedReason = null;
    data.blockedNote = null;
    data.blockedAt = null;
  }
  if (input.to === "IN_PROGRESS" && !t.startedAt) data.startedAt = now;
  if (input.to === "DONE") {
    if (t.checklistRequired) {
      const open = await prisma.taskChecklistItem.count({ where: { taskId: id, isDone: false } });
      if (open) throw new TaskError(`Tick all checklist items first (${open} left).`, 422, "checklist");
    }
    if (t.proofRequired) {
      const proofs = await prisma.taskAttachment.count({ where: { taskId: id, purpose: "PROOF" } });
      if (!proofs) throw new TaskError("Add a photo or file as proof before marking done.", 422, "proof");
    }
    data.doneAt = now;
    if (!t.startedAt) data.startedAt = now;
  }
  if ((input.to === "TODO" || input.to === "IN_PROGRESS") && isDone(t.status as TaskStatusKey)) {
    data.doneAt = null;
    data.verifiedAt = null;
    data.verifiedById = null;
  }
  const clientAt = input.clientAt ? new Date(input.clientAt) : null;
  await prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id }, data });
    await history(tx, t, "STATUS_CHANGED", { fromStatus: t.status, toStatus: input.to as TaskStatus, reason: input.to === "BLOCKED" ? BLOCKED_REASONS[input.blockedReason!] + (input.note ? `: ${input.note}` : "") : input.note ?? null, actorEmployeeId: myId, clientAt });
    if (input.note?.trim()) {
      await tx.taskComment.create({ data: { tenantId: t.tenantId, taskId: id, authorEmployeeId: myId, kind: input.to === "BLOCKED" ? "BLOCK_NOTE" : input.to === "DONE" ? "PROOF_NOTE" : "COMMENT", body: input.note.trim(), clientAt } });
    }
  });
  await auditSafe(ctx, "tasks.status", "Task", id, {
    before: { status: t.status, ...(t.status === "BLOCKED" ? { blockedReason: t.blockedReason } : {}) },
    after: { status: input.to, ...(input.to === "BLOCKED" ? { blockedReason: input.blockedReason } : {}), ...(input.to === "DONE" ? { doneAt: now } : {}) },
    reason: input.note?.trim() || undefined,
  });

  if (input.to === "DONE" && input.logMinutes && input.logMinutes > 0) {
    const { logTaskTime } = await import("./timesheets");
    await logTaskTime(ctx, { taskId: id, minutes: input.logMinutes, workDate: istDateKey(now), source: "TASK_DONE" }).catch(() => null);
  }

  const name = ctx.employee!.preferredName ?? ctx.employee!.fullName;
  if (input.to === "BLOCKED") {
    const reason = BLOCKED_REASONS[input.blockedReason!];
    for (const to of new Set([t.assignedByEmployeeId, t.teamManagerIdSnapshot]))
      await notify({ tenantId: t.tenantId, to, kind: "task.blocked", title: `${name} is blocked`, body: `${t.title}: ${reason}`, href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId, urgent: true }, now);
  } else if (input.to === "DONE" && (t.priority === "HIGH" || t.proofRequired)) {
    await notify({ tenantId: t.tenantId, to: t.assignedByEmployeeId, kind: "task.done", title: `${name} finished a task`, body: t.title, href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId }, now);
  } else if (t.status === "BLOCKED" && access.isManagerInScope) {
    await notify({ tenantId: t.tenantId, to: t.assigneeEmployeeId, kind: "task.resolved", title: `${name} resolved the block`, body: t.title + (input.note ? `: ${input.note}` : ""), href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId }, now);
  }
  return prisma.task.findUniqueOrThrow({ where: { id } });
}

export async function verifyTasks(ctx: AppContext, ids: string[], now = new Date()) {
  const myId = me(ctx);
  let n = 0;
  for (const id of ids) {
    const { t, access } = await loadTask(ctx, id);
    if (t.status !== "DONE") continue;
    if (!access.canVerify) throw new TaskError("Only the verifier can mark it checked.", 403);
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: { status: "VERIFIED", verifiedAt: now, verifiedById: myId } });
      await history(tx, t, "VERIFIED", { fromStatus: "DONE", toStatus: "VERIFIED", actorEmployeeId: myId });
    });
    await auditSafe(ctx, "tasks.verify", "Task", id, { before: { status: "DONE" }, after: { status: "VERIFIED", verifiedAt: now } });
    await notify({ tenantId: t.tenantId, to: t.assigneeEmployeeId, kind: "task.verified", title: "Your task was checked", body: t.title, href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId }, now);
    n++;
  }
  return n;
}

export async function reopenTask(ctx: AppContext, id: string, input: { reason: string; note?: string | null; due?: { chip: DueChip; date?: string; time?: string } | null }, now = new Date()) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, id);
  if (!input.reason?.trim()) throw new TaskError("Pick a reason.", 422, "reason");
  const check = checkTransition(t.status as TaskStatusKey, "TODO", { ...access, isAssignee: false }, { now, doneAt: null, verifiedAt: t.verifiedAt });
  if (!check.ok || !isDone(t.status as TaskStatusKey)) throw new TaskError(check.ok ? "Only done tasks can be reopened." : check.reason, 403);
  let due = t.dueAt;
  if (input.due) {
    const sh = (await shiftInfo(t.tenantId, [t.assigneeEmployeeId], now)).get(t.assigneeEmployeeId);
    due = resolveDue(input.due.chip, { now, shiftEnd: sh?.shiftEnd, weekOff: sh?.weekOff, pickedDate: input.due.date, pickedTime: input.due.time });
  }
  const reason = input.reason + (input.note?.trim() ? `: ${input.note.trim()}` : "");
  await prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id }, data: { status: "TODO", doneAt: null, verifiedAt: null, verifiedById: null, reopenCount: { increment: 1 }, dueAt: due } });
    await history(tx, t, "REOPENED", { fromStatus: t.status, toStatus: "TODO", fromDueAt: t.dueAt, toDueAt: due, reason, actorEmployeeId: myId });
    await tx.taskComment.create({ data: { tenantId: t.tenantId, taskId: id, authorEmployeeId: myId, kind: "REOPEN_NOTE", body: `Reopened: ${reason}` } });
  });
  await auditSafe(ctx, "tasks.reopen", "Task", id, { before: { status: t.status, dueAt: t.dueAt, reopenCount: t.reopenCount }, after: { status: "TODO", dueAt: due, reopenCount: t.reopenCount + 1 }, reason });
  await notify({ tenantId: t.tenantId, to: t.assigneeEmployeeId, kind: "task.reopened", title: "A task was reopened", body: `${t.title}: ${reason}`, href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId, urgent: true }, now);
}

export async function reassignTask(ctx: AppContext, id: string, toId: string, reason?: string | null, now = new Date()) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, id);
  if (!access.canReassign && !ctx.roles.includes("HR_ADMIN")) throw new TaskError("Only the assigner or a manager in scope can reassign.", 403);
  if (!isOpen(t.status as TaskStatusKey)) throw new TaskError("Only open tasks can be reassigned.", 409);
  if (toId === t.assigneeEmployeeId) throw new TaskError("That person already has it.", 422);
  const allowed = await assignableIds(ctx);
  if (!allowed.has(toId) && !ctx.roles.includes("HR_ADMIN")) throw new TaskError("That person isn't in your team.", 403);
  const p = (await peopleByIds(ctx.tenant.id, [toId, t.assigneeEmployeeId]));
  const target = p.get(toId);
  if (!target) throw new TaskError("That person wasn't found.", 404);
  await prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id }, data: { assigneeEmployeeId: toId, status: "TODO", startedAt: null, seenAt: null, blockedReason: null, blockedNote: null, blockedAt: null, teamManagerIdSnapshot: target.managerId, departmentIdSnapshot: target.departmentId } });
    await history(tx, t, "REASSIGNED", { fromStatus: t.status, toStatus: "TODO", fromAssigneeId: t.assigneeEmployeeId, toAssigneeId: toId, reason: reason ?? null, actorEmployeeId: myId });
  });
  await auditSafe(ctx, "tasks.reassign", "Task", id, {
    before: { assigneeEmployeeId: t.assigneeEmployeeId, status: t.status, teamManagerIdSnapshot: t.teamManagerIdSnapshot },
    after: { assigneeEmployeeId: toId, status: "TODO", teamManagerIdSnapshot: target.managerId },
    reason: reason ?? undefined,
  });
  const name = ctx.employee!.preferredName ?? ctx.employee!.fullName;
  await notify({ tenantId: t.tenantId, to: toId, kind: "task.assigned", title: `${name} assigned you a task`, body: t.title, href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId }, now);
  await notify({ tenantId: t.tenantId, to: t.assigneeEmployeeId, kind: "task.reassigned", title: "A task moved to someone else", body: `${t.title} → ${target.name}${reason ? ` (${reason})` : ""}`, href: `/tasks`, taskId: id, actorEmployeeId: myId }, now);
}

export async function cancelTask(ctx: AppContext, id: string, reason: keyof typeof CANCEL_REASONS, note?: string | null, now = new Date()) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, id);
  if (!reason) throw new TaskError("Pick a reason.", 422, "reason");
  if (reason === "OTHER" && !note?.trim()) throw new TaskError("Add a short note for Other.", 422, "note");
  const check = checkTransition(t.status as TaskStatusKey, "CANCELLED", { ...access, isAssigner: access.isAssigner || (access.isAssignee && t.origin === "PERSONAL") });
  if (!check.ok) throw new TaskError(check.reason, 403);
  await prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id }, data: { status: "CANCELLED", statusBeforeCancel: t.status, cancelReason: reason, cancelNote: note?.trim() || null, cancelledAt: now, cancelledById: myId } });
    await history(tx, t, "CANCELLED", { fromStatus: t.status, toStatus: "CANCELLED", reason: CANCEL_REASONS[reason] + (note ? `: ${note}` : ""), actorEmployeeId: myId });
  });
  await auditSafe(ctx, "tasks.cancel", "Task", id, { before: { status: t.status }, after: { status: "CANCELLED", cancelReason: reason }, reason: note?.trim() || undefined });
  await notify({ tenantId: t.tenantId, to: t.assigneeEmployeeId, kind: "task.cancelled", title: "A task was cancelled", body: t.title, href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId }, now);
}

export async function restoreTask(ctx: AppContext, id: string, now = new Date()) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, id);
  const check = checkTransition("CANCELLED", (t.statusBeforeCancel ?? "TODO") as TaskStatusKey, { ...access, isCanceller: t.cancelledById === myId }, { now, cancelledAt: t.cancelledAt });
  if (t.status !== "CANCELLED") throw new TaskError("Only cancelled tasks can be restored.", 409);
  if (!check.ok) throw new TaskError(check.reason, 403);
  const back = t.statusBeforeCancel ?? "TODO";
  await prisma.$transaction(async (tx) => {
    await tx.task.update({ where: { id }, data: { status: back, cancelReason: null, cancelNote: null, cancelledAt: null, cancelledById: null, statusBeforeCancel: null } });
    await history(tx, t, "RESTORED", { fromStatus: "CANCELLED", toStatus: back, actorEmployeeId: myId });
  });
  await auditSafe(ctx, "tasks.restore", "Task", id, { before: { status: "CANCELLED", cancelReason: t.cancelReason }, after: { status: back } });
}

// ─── Edit, due changes, carry forward ────────────────────────────────────

export type EditInput = {
  title?: string;
  description?: string | null;
  priority?: "LOW" | "NORMAL" | "HIGH";
  dueAt?: string | null;
  projectId?: string | null;
  categoryId?: string | null;
  estimatedMinutes?: number | null;
  proofRequired?: boolean;
  verificationRequired?: boolean;
  applyToBatch?: boolean;
};

export async function editTask(ctx: AppContext, id: string, input: EditInput, now = new Date(), opts: { auditAction?: string } = {}) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, id);
  if (!access.canEdit) throw new TaskError("Only the assigner or a manager can edit this task.", 403);
  if (input.title !== undefined && (input.title.trim().length < 3 || input.title.trim().length > 150)) throw new TaskError("Title needs 3 to 150 characters.", 422, "title");
  const targets = input.applyToBatch && t.batchId
    ? await prisma.task.findMany({ where: { tenantId: t.tenantId, batchId: t.batchId, status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] } } })
    : [t];
  const newDue = input.dueAt !== undefined ? (input.dueAt ? new Date(input.dueAt) : null) : undefined;
  for (const x of targets) {
    const data: Prisma.TaskUncheckedUpdateInput = {};
    const changed: string[] = [];
    if (input.title !== undefined && input.title.trim() !== x.title) { data.title = input.title.trim(); changed.push("title"); }
    if (input.description !== undefined) data.description = input.description?.trim() || null;
    if (input.priority && input.priority !== x.priority) { data.priority = input.priority; changed.push("priority"); }
    if (input.projectId !== undefined) data.projectId = input.projectId;
    if (input.categoryId !== undefined) data.categoryId = input.categoryId;
    if (input.estimatedMinutes !== undefined) data.estimatedMinutes = input.estimatedMinutes;
    if (input.proofRequired !== undefined) data.proofRequired = input.proofRequired;
    if (input.verificationRequired !== undefined) data.verificationRequired = input.verificationRequired;
    if (newDue !== undefined && newDue?.getTime() !== x.dueAt?.getTime()) {
      data.dueAt = newDue;
      if (!x.originalDueAt) data.originalDueAt = newDue;
      changed.push("due date");
    }
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id: x.id }, data });
      if (newDue !== undefined && changed.includes("due date")) await history(tx, x, "DUE_CHANGED", { fromDueAt: x.dueAt, toDueAt: newDue, actorEmployeeId: myId });
      if (changed.some((c) => c !== "due date") || Object.keys(data).length) await history(tx, x, "EDITED", { reason: changed.length ? `Changed ${changed.join(", ")}` : "Edited details", actorEmployeeId: myId });
    });
    if (Object.keys(data).length) {
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const k of Object.keys(data)) {
        const bv = (x as Record<string, unknown>)[k];
        const av = (data as Record<string, unknown>)[k];
        if (JSON.stringify(bv) !== JSON.stringify(av)) {
          before[k] = bv;
          after[k] = av;
        }
      }
      if (Object.keys(after).length) await auditSafe(ctx, opts.auditAction ?? "tasks.edit", "Task", x.id, { before, after });
    }
    if (changed.length && x.assigneeEmployeeId !== myId)
      await notify({ tenantId: x.tenantId, to: x.assigneeEmployeeId, kind: "task.edited", title: "A task changed", body: `${x.title}: ${changed.join(", ")} updated`, href: `/tasks/${x.id}`, taskId: x.id, actorEmployeeId: myId }, now);
  }
  return targets.length;
}

/** Moves open tasks to each assignee's next working day at the same time (spec §7.3). */
export async function carryForward(ctx: AppContext, ids: string[], now = new Date()) {
  const myId = me(ctx);
  const tasks: Task[] = [];
  for (const id of ids) {
    const { t, access } = await loadTask(ctx, id);
    if (!isOpen(t.status as TaskStatusKey)) continue;
    if (!(access.isAssigner || access.isManagerInScope || (access.isAssignee && t.origin === "PERSONAL"))) throw new TaskError("Only the assigner or a manager can carry tasks forward.", 403);
    tasks.push(t);
  }
  const shifts = await shiftInfo(ctx.tenant.id, [...new Set(tasks.map((t) => t.assigneeEmployeeId))], now);
  const today = istDateKey(now);
  const avail = await availability(ctx.tenant.id, [...shifts.keys()], today, addDaysKey(today, 30));
  const perPerson = new Map<string, { count: number; dayKey: string }>();
  for (const t of tasks) {
    const sh = shifts.get(t.assigneeEmployeeId)!;
    const av = avail.get(t.assigneeEmployeeId);
    const base = t.dueAt && istDateKey(t.dueAt) > today ? istDateKey(t.dueAt) : today;
    const dayKey = nextWorkingDay(base, { weekOff: sh.weekOff, holidays: av?.holidays, leaveDays: av?.leaveDays });
    const time = t.dueAt ? istTime(t.dueAt) : (sh.shiftEnd ?? "18:30");
    const newDue = istAt(dayKey, time);
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id: t.id }, data: { dueAt: newDue, carryForwardCount: { increment: 1 } } });
      await history(tx, t, "CARRIED_FORWARD", { fromDueAt: t.dueAt, toDueAt: newDue, actorEmployeeId: myId });
    });
    await auditSafe(ctx, "tasks.carry_forward", "Task", t.id, { before: { dueAt: t.dueAt, carryForwardCount: t.carryForwardCount }, after: { dueAt: newDue, carryForwardCount: t.carryForwardCount + 1 } });
    const cur = perPerson.get(t.assigneeEmployeeId) ?? { count: 0, dayKey };
    perPerson.set(t.assigneeEmployeeId, { count: cur.count + 1, dayKey });
  }
  for (const [to, v] of perPerson) {
    const label = new Date(`${v.dayKey}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    await notify({ tenantId: ctx.tenant.id, to, kind: "task.carried", title: `${v.count} task${v.count === 1 ? "" : "s"} moved to ${label}`, href: "/tasks", actorEmployeeId: myId }, now);
  }
  await markSummaryActed(ctx, now);
  return tasks.length;
}

export async function extendDue(ctx: AppContext, ids: string[], dateKey: string, time?: string | null, now = new Date()) {
  let n = 0;
  for (const id of ids) {
    const { t } = await loadTask(ctx, id);
    const sh = (await shiftInfo(ctx.tenant.id, [t.assigneeEmployeeId], now)).get(t.assigneeEmployeeId);
    const due = istAt(dateKey, time || (t.dueAt ? istTime(t.dueAt) : sh?.shiftEnd ?? "18:30"));
    if (due < now) throw new TaskError("Due time is in the past.", 422, "due");
    await editTask(ctx, id, { dueAt: due.toISOString() }, now, { auditAction: "tasks.extend_due" });
    n++;
  }
  await markSummaryActed(ctx, now);
  return n;
}

async function markSummaryActed(ctx: AppContext, now: Date) {
  if (!ctx.employee) return;
  const day = new Date(`${istDateKey(now)}T00:00:00Z`);
  await prisma.taskSummarySnapshot.updateMany({ where: { tenantId: ctx.tenant.id, recipientEmployeeId: ctx.employee.id, kind: "MANAGER_EOD", periodStart: { lte: day }, actedAt: null }, data: { actedAt: now } });
}

// ─── Checklist, comments, attachments ────────────────────────────────────

export async function toggleChecklistItem(ctx: AppContext, itemId: string, isDoneNow?: boolean) {
  const myId = me(ctx);
  const item = await prisma.taskChecklistItem.findUnique({ where: { id: itemId }, include: { task: true } });
  if (!item || item.task.tenantId !== ctx.tenant.id) throw new TaskError("That item wasn't found.", 404);
  const access = taskAccess(ctx, item.task);
  if (!(access.isAssignee || access.isAssigner || access.isManagerInScope)) throw new TaskError("Only the person doing the task can tick items.", 403);
  const next = isDoneNow ?? !item.isDone;
  await prisma.taskChecklistItem.update({ where: { id: itemId }, data: { isDone: next, doneAt: next ? new Date() : null, doneById: next ? myId : null } });
  if (next && access.isAssignee && item.task.status === "TODO") {
    await prisma.task.update({ where: { id: item.taskId }, data: { status: "IN_PROGRESS", startedAt: item.task.startedAt ?? new Date() } });
    await prisma.taskStatusHistory.create({ data: { tenantId: item.task.tenantId, taskId: item.taskId, event: "STATUS_CHANGED", fromStatus: "TODO", toStatus: "IN_PROGRESS", reason: "Checklist started", actorEmployeeId: myId } });
  }
  await auditSafe(ctx, "tasks.checklist_toggle", "Task", item.taskId, { before: { itemId, isDone: item.isDone }, after: { itemId, isDone: next } });
  return next;
}

export async function addChecklistItem(ctx: AppContext, taskId: string, text: string) {
  const { access } = await loadTask(ctx, taskId);
  if (!access.canEdit && !access.isAssignee) throw new TaskError("You can't change this checklist.", 403);
  const count = await prisma.taskChecklistItem.count({ where: { taskId } });
  if (count >= 30) throw new TaskError("A checklist can have at most 30 items.", 422);
  if (!text.trim()) throw new TaskError("Type the item.", 422);
  const item = await prisma.taskChecklistItem.create({ data: { taskId, text: text.trim(), position: count } });
  await auditSafe(ctx, "tasks.checklist_add", "Task", taskId, { after: { itemId: item.id, text: item.text } });
  return item;
}

export async function addComment(ctx: AppContext, taskId: string, body: string, opts: { mentions?: string[]; attachmentIds?: string[]; clientAt?: string | null } = {}, now = new Date()) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, taskId);
  if (!access.canComment) throw new TaskError("You can't comment on this task.", 403);
  if (!body.trim() && !opts.attachmentIds?.length) throw new TaskError("Type a note or attach a file.", 422, "body");
  const comment = await prisma.taskComment.create({
    data: { tenantId: t.tenantId, taskId, authorEmployeeId: myId, body: body.trim(), mentionedEmployeeIds: opts.mentions ?? [], clientAt: opts.clientAt ? new Date(opts.clientAt) : null },
  });
  if (opts.attachmentIds?.length) await prisma.taskAttachment.updateMany({ where: { id: { in: opts.attachmentIds }, taskId }, data: { commentId: comment.id } });
  await auditSafe(ctx, "tasks.comment", "Task", taskId, { after: { commentId: comment.id, mentions: opts.mentions ?? [], attachments: opts.attachmentIds?.length ?? 0 } });
  const name = ctx.employee!.preferredName ?? ctx.employee!.fullName;
  const recipients = new Set<string>(opts.mentions ?? []);
  if (t.priority === "HIGH" || access.readOnly) recipients.add(t.assignedByEmployeeId);
  if (!access.isAssignee) recipients.add(t.assigneeEmployeeId);
  if (access.readOnly && t.teamManagerIdSnapshot) recipients.add(t.teamManagerIdSnapshot); // MD "Message supervisor"
  for (const to of recipients) await notify({ tenantId: t.tenantId, to, kind: "task.comment", title: `${name} added an update`, body: `${t.title}: ${body.slice(0, 120)}`, href: `/tasks/${taskId}`, taskId, actorEmployeeId: myId }, now);
  return comment;
}

const MAX_FILE = 10 * 1024 * 1024;
const ALLOWED = /^(image\/|application\/pdf|application\/vnd\.(ms-excel|openxmlformats|ms-word)|application\/msword|application\/acad|image\/vnd\.dwg|application\/octet-stream)/;

export async function addAttachment(
  ctx: AppContext,
  taskId: string,
  file: { name: string; type: string; bytes: Uint8Array; purpose?: "REFERENCE" | "PROOF"; capturedAt?: string | null; gpsLat?: number | null; gpsLng?: number | null; fromCamera?: boolean },
) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, taskId);
  if (!(access.isAssignee || access.canEdit || access.isVerifier)) throw new TaskError("You can't attach files to this task.", 403);
  if (file.bytes.byteLength > MAX_FILE) throw new TaskError("Files can be at most 10 MB.", 422, "file");
  if (!ALLOWED.test(file.type || "application/octet-stream")) throw new TaskError("Attach a photo, PDF, Excel, Word or DWG file.", 422, "file");
  const count = await prisma.taskAttachment.count({ where: { taskId } });
  if (count >= 10) throw new TaskError("A task can have at most 10 files.", 422, "file");
  const created = await prisma.taskAttachment.create({
    data: {
      tenantId: t.tenantId,
      taskId,
      fileName: file.name.slice(0, 200) || "file",
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.bytes.byteLength,
      data: Buffer.from(file.bytes),
      purpose: file.purpose ?? "REFERENCE",
      capturedAt: file.capturedAt ? new Date(file.capturedAt) : null,
      gpsLat: file.gpsLat ?? null,
      gpsLng: file.gpsLng ?? null,
      fromCamera: !!file.fromCamera,
      uploadedById: myId,
    },
    select: { id: true, fileName: true, mimeType: true, sizeBytes: true, purpose: true },
  });
  await auditSafe(ctx, "tasks.attach", "Task", taskId, { after: { attachmentId: created.id, fileName: created.fileName, purpose: created.purpose, sizeBytes: created.sizeBytes } });
  return created;
}

export async function readAttachment(ctx: AppContext, attachmentId: string) {
  const a = await prisma.taskAttachment.findFirst({ where: { id: attachmentId, tenantId: ctx.tenant.id } });
  if (!a) throw new TaskError("That file wasn't found.", 404);
  await loadTask(ctx, a.taskId);
  return a;
}

// ─── Proposals (spec §7.5 H) ─────────────────────────────────────────────

export async function pendingProposals(ctx: AppContext) {
  const myId = me(ctx);
  const rows = await prisma.task.findMany({
    where: { tenantId: ctx.tenant.id, origin: "PROPOSED", proposalStatus: "PENDING", assigneeEmployeeId: { in: [...ctx.actor.teamIds] } },
    select: taskListSelect,
    orderBy: { createdAt: "asc" },
  });
  const people = await peopleByIds(ctx.tenant.id, rows.map((r) => r.assigneeEmployeeId));
  return { rows: rows.filter((r) => people.get(r.assigneeEmployeeId)?.managerId === myId || assignsCompanyWide(ctx) || ctx.actor.teamIds.has(r.assigneeEmployeeId)), people };
}

export async function decideProposal(ctx: AppContext, id: string, decision: "approve" | "reject", opts: { reason?: string | null; dueAt?: string | null; priority?: "LOW" | "NORMAL" | "HIGH" } = {}, now = new Date()) {
  const myId = me(ctx);
  const { t, access } = await loadTask(ctx, id);
  if (t.proposalStatus !== "PENDING") throw new TaskError("This proposal was already decided.", 409);
  if (!access.isManagerInScope) throw new TaskError("Only the supervisor can decide this proposal.", 403);
  if (decision === "reject" && !opts.reason?.trim()) throw new TaskError("Add a reason.", 422, "reason");
  const sh = (await shiftInfo(t.tenantId, [t.assigneeEmployeeId], now)).get(t.assigneeEmployeeId);
  const due = opts.dueAt ? new Date(opts.dueAt) : t.dueAt ?? resolveDue("TODAY", { now, shiftEnd: sh?.shiftEnd });
  await prisma.$transaction(async (tx) => {
    if (decision === "approve") {
      await tx.task.update({ where: { id }, data: { proposalStatus: "APPROVED", origin: "ASSIGNED", assignedByEmployeeId: myId, verifierEmployeeId: myId, isPrivate: false, dueAt: due, originalDueAt: due, priority: opts.priority ?? t.priority, seenAt: now } });
      await history(tx, t, "PROPOSAL_APPROVED", { toDueAt: due, actorEmployeeId: myId });
    } else {
      await tx.task.update({ where: { id }, data: { proposalStatus: "REJECTED", proposalNote: opts.reason!.trim(), status: "CANCELLED", cancelReason: "NOT_NEEDED", cancelledAt: now, cancelledById: myId } });
      await history(tx, t, "PROPOSAL_REJECTED", { reason: opts.reason, actorEmployeeId: myId });
    }
    if (t.approvalRequestId) {
      await tx.approvalRequest.update({ where: { id: t.approvalRequestId }, data: { status: decision === "approve" ? "APPROVED" : "REJECTED", decidedAt: now } });
      await tx.approvalStep.updateMany({ where: { requestId: t.approvalRequestId }, data: { status: decision === "approve" ? "APPROVED" : "REJECTED", decidedAt: now, comment: opts.reason ?? null, actedByUserId: ctx.user.id } });
    }
  });
  await auditSafe(ctx, "tasks.proposal_decide", "Task", id, {
    before: { proposalStatus: "PENDING", status: t.status, dueAt: t.dueAt },
    after: decision === "approve" ? { proposalStatus: "APPROVED", origin: "ASSIGNED", dueAt: due } : { proposalStatus: "REJECTED", status: "CANCELLED" },
    reason: opts.reason ?? undefined,
  });
  await notify({ tenantId: t.tenantId, to: t.assigneeEmployeeId, kind: `task.proposal_${decision}d`, title: decision === "approve" ? "Your proposed task was approved" : "Your proposed task was not approved", body: t.title + (opts.reason ? `: ${opts.reason}` : ""), href: `/tasks/${id}`, taskId: id, actorEmployeeId: myId }, now);
}

// ─── Templates and categories ────────────────────────────────────────────

export async function listTemplates(ctx: AppContext) {
  const myId = ctx.employee?.id;
  const deptId = myId ? (await prisma.employee.findUnique({ where: { id: myId }, select: { departmentId: true } }))?.departmentId : null;
  return prisma.taskTemplate.findMany({
    where: {
      tenantId: ctx.tenant.id,
      isActive: true,
      OR: [{ scope: "COMPANY" }, { scope: "PERSONAL", ownerEmployeeId: myId ?? "__" }, ...(deptId ? [{ scope: "DEPARTMENT" as const, departmentId: deptId }] : [])],
    },
    orderBy: [{ useCount: "desc" }, { name: "asc" }],
    take: 50,
  });
}

export async function listCategories(tenantId: string) {
  return prisma.taskCategory.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" } });
}

export async function listActiveProjects(tenantId: string) {
  return prisma.project.findMany({ where: { tenantId, status: "ACTIVE" }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } });
}

/** Last person this user assigned to, and recent people (for "Recent" chips). */
export async function recentAssignees(ctx: AppContext, limit = 6): Promise<string[]> {
  if (!ctx.employee) return [];
  const rows = await prisma.task.findMany({
    where: { tenantId: ctx.tenant.id, assignedByEmployeeId: ctx.employee.id, origin: { in: ["ASSIGNED", "RECURRING"] } },
    select: { assigneeEmployeeId: true },
    orderBy: { createdAt: "desc" },
    take: 60,
  });
  const out: string[] = [];
  for (const r of rows) if (!out.includes(r.assigneeEmployeeId) && r.assigneeEmployeeId !== ctx.employee.id) out.push(r.assigneeEmployeeId);
  return out.slice(0, limit);
}

export { isOpen, isDone };
