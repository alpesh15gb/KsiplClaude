// Shared helpers for the /api/v1/tasks route handlers: TaskError -> ApiError,
// and service rows -> the JSON shapes in src/shared/tasks.ts. The folder name
// starts with "_" so the App Router never treats it as a route.
import "server-only";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { ApiError } from "@/lib/api/http";
import { run } from "@/lib/services/tasks/result";
import {
  BLOCKED_REASONS,
  STATUS_LABEL,
  isAwaitingCheck,
  isDoneLate,
  isDueSoon,
  isOverdue,
  lateLabel,
  type Metrics,
  type Period,
  type TaskStatusKey,
} from "@/lib/services/tasks/core";
import { peopleByIds, type PersonLite } from "@/lib/services/tasks/people";
import { projectsByIds, taskListSelect, type TaskListRow } from "@/lib/services/tasks/tasks";
import type { RollupRow, PersonRow } from "@/lib/services/tasks/report";
import type { TaskListItem, TaskPerson, WorkMetrics } from "@/shared/tasks";

// ─── Errors ────────────────────────────────────────────────────────────────

const CODE = { 400: "bad_request", 403: "forbidden", 404: "not_found", 409: "conflict" } as const;

/**
 * Runs a tasks service call and returns its value, or throws the matching
 * ApiError: field problems -> 422 validation_failed with `fields` (the app-wide
 * convention, see docs/api-v1.md §3); other 400s -> 400 bad_request; 403 / 404 / 409 as is.
 */
export async function call<T>(fn: () => Promise<T>): Promise<T> {
  const r = await run(fn);
  if (r.ok) return r.data;
  const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v[0] ?? r.error])) : undefined;
  if (r.status === 400 && fields && Object.keys(fields).length) throw new ApiError(422, "validation_failed", r.error, fields);
  throw new ApiError(r.status, CODE[r.status], r.error);
}

export function needEmployee(ctx: AppContext): string {
  if (!ctx.employee) throw new ApiError(404, "no_employee", "Tasks need an employee record. Ask HR Admin to link your account.");
  return ctx.employee.id;
}

export const validation = (field: string, message: string) => new ApiError(422, "validation_failed", message, { [field]: message });

// ─── Serializers ───────────────────────────────────────────────────────────

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
export { iso, day };

export function person(p: PersonLite | null | undefined): TaskPerson | null {
  if (!p) return null;
  return { id: p.id, code: p.code, name: p.name, photoUrl: p.photoUrl, designation: p.designation, department: p.department };
}

export type ListMaps = {
  people: Map<string, PersonLite>;
  projects: Map<string, { id: string; code: string; name: string }>;
};

export function listItem(t: TaskListRow, maps: ListMaps, now = new Date(), dueSoonMinutes = 120): TaskListItem {
  const status = t.status as TaskStatusKey;
  return {
    id: t.id,
    title: t.title,
    status,
    statusLabel: STATUS_LABEL[status],
    priority: t.priority,
    origin: t.origin,
    dueAt: iso(t.dueAt),
    originalDueAt: iso(t.originalDueAt),
    startDate: day(t.startDate),
    startedAt: iso(t.startedAt),
    doneAt: iso(t.doneAt),
    verifiedAt: iso(t.verifiedAt),
    createdAt: t.createdAt.toISOString(),
    isNew: !t.seenAt && t.origin !== "PERSONAL" && t.origin !== "PROPOSED",
    isOverdue: isOverdue({ status, dueAt: t.dueAt }, now),
    isDueSoon: isDueSoon({ status, dueAt: t.dueAt }, now, dueSoonMinutes),
    isDoneLate: isDoneLate({ status, doneAt: t.doneAt, originalDueAt: t.originalDueAt }),
    lateLabel: t.doneAt && t.originalDueAt ? lateLabel(t.doneAt, t.originalDueAt) : null,
    awaitingCheck: isAwaitingCheck({ status, verificationRequired: t.verificationRequired }),
    assignee: person(maps.people.get(t.assigneeEmployeeId)),
    assignedBy: person(maps.people.get(t.assignedByEmployeeId)),
    project: t.projectId ? (maps.projects.get(t.projectId) ?? null) : null,
    category: t.category ? { id: t.category.id, name: t.category.name, colour: t.category.colour } : null,
    checklist: { done: t.checklist.filter((c) => c.isDone).length, total: t.checklist.length },
    attachmentCount: t._count.attachments,
    commentCount: t._count.comments,
    proofRequired: t.proofRequired,
    checklistRequired: t.checklistRequired,
    verificationRequired: t.verificationRequired,
    blockedReason: t.blockedReason,
    blockedReasonLabel: t.blockedReason ? BLOCKED_REASONS[t.blockedReason] : null,
    blockedNote: t.blockedNote,
    blockedAt: iso(t.blockedAt),
    cancelReason: t.cancelReason,
    carryForwardCount: t.carryForwardCount,
    reopenCount: t.reopenCount,
    estimatedMinutes: t.estimatedMinutes,
    loggedMinutes: t.loggedMinutes,
    batchId: t.batchId,
    proposalStatus: t.proposalStatus,
    isPrivate: t.isPrivate,
    isRecurring: !!t.recurrenceRuleId,
  };
}

/** Looks up the people and projects a set of rows mention, then maps them. */
export async function listItems(tenantId: string, rows: TaskListRow[], now = new Date(), extra?: Partial<ListMaps>): Promise<TaskListItem[]> {
  const maps = await mapsFor(tenantId, rows, extra);
  return rows.map((r) => listItem(r, maps, now));
}

export async function mapsFor(tenantId: string, rows: TaskListRow[], extra?: Partial<ListMaps>): Promise<ListMaps> {
  const people = new Map(extra?.people ?? []);
  const projects = new Map(extra?.projects ?? []);
  const missingPeople = rows.flatMap((r) => [r.assigneeEmployeeId, r.assignedByEmployeeId]).filter((id) => !people.has(id));
  const missingProjects = rows.map((r) => r.projectId).filter((id): id is string => !!id && !projects.has(id));
  const [p, pr] = await Promise.all([peopleByIds(tenantId, missingPeople), projectsByIds(tenantId, missingProjects)]);
  for (const [k, v] of p) people.set(k, v);
  for (const [k, v] of pr) projects.set(k, v);
  return { people, projects };
}

/** One task as a list item, after a change (the caller has already checked access). */
export async function loadListItem(ctx: AppContext, id: string): Promise<TaskListItem> {
  const row = await prisma.task.findFirst({ where: { id, tenantId: ctx.tenant.id }, select: taskListSelect });
  if (!row) throw new ApiError(404, "not_found", "That task wasn't found.");
  return (await listItems(ctx.tenant.id, [row]))[0];
}

export function metrics(m: Metrics): WorkMetrics {
  return { ...m };
}

export function period(p: Period) {
  return { key: p.key, label: p.label, from: p.fromKey, to: p.toKey };
}

export function personRow(r: PersonRow) {
  return { person: person(r.person)!, metrics: metrics(r.metrics), todo: r.todo, badges: r.badges, isManager: r.isManager };
}

export function rollupRow(r: RollupRow) {
  return {
    manager: person(r.manager)!,
    teamSize: r.teamSize,
    presentPct: r.presentPct,
    metrics: metrics(r.metrics),
    prevCompletion: r.prevCompletion,
    trend: r.trend,
    subManagers: r.subManagers,
  };
}

export const attachmentUrl = (taskId: string, attachmentId: string) => `/api/v1/tasks/${taskId}/attachments/${attachmentId}`;
