import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import type { Permission } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { editTask, taskDetail, taskListSelect } from "@/lib/services/tasks/tasks";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { attachmentUrl, call, iso, listItem, loadListItem, person } from "@/app/api/v1/tasks/_lib/api";
import { TaskEditRequestSchema, type TaskDetail, type TaskMutationResponse } from "@/shared/tasks";
import { TASKS_REPORT_VIEW } from "@/lib/modules/tasks";

const VIEW: Permission[] = ["tasks.self", "tasks.assign", "tasks.viewAll", TASKS_REPORT_VIEW];

// GET /api/v1/tasks/:id: everything on the task screen (checklist, updates,
// files, history, batch copies) plus what I may do with it. Opening it as the
// assignee marks it seen. 404 when it doesn't exist or I may not see it.
export const GET = authed<{ id: string }>([...VIEW], async (_req, { ctx, params }) => {
  const now = new Date();
  const d = await call(() => taskDetail(ctx, params.id));
  const [row, settings] = await Promise.all([
    prisma.task.findFirstOrThrow({ where: { id: params.id, tenantId: ctx.tenant.id }, select: taskListSelect }),
    getTaskSettings(ctx.tenant.id),
  ]);
  const people = d.people;
  const projects = new Map(d.project ? [[d.project.id, d.project]] : []);
  const t = d.task;
  const p = (id: string | null | undefined) => (id ? person(people.get(id)) : null);
  const data: TaskDetail = {
    task: {
      ...listItem(row, { people, projects }, now, settings.dueSoonMinutes),
      description: t.description,
      verifier: p(t.verifierEmployeeId),
      teamManager: p(t.teamManagerIdSnapshot),
      cancelNote: t.cancelNote,
      cancelledAt: iso(t.cancelledAt),
      statusBeforeCancel: t.statusBeforeCancel,
      proposalNote: t.proposalNote,
    },
    access: {
      isAssignee: d.access.isAssignee,
      isAssigner: d.access.isAssigner,
      isVerifier: d.access.isVerifier,
      isManagerInScope: d.access.isManagerInScope,
      readOnly: d.access.readOnly,
      canEdit: d.access.canEdit,
      canVerify: d.access.canVerify,
      canReassign: d.access.canReassign,
      canCancel: d.access.canCancel,
      canComment: d.access.canComment,
    },
    checklist: d.checklist.map((c) => ({ id: c.id, text: c.text, position: c.position, isDone: c.isDone, doneAt: iso(c.doneAt) })),
    comments: d.comments.map((c) => ({
      id: c.id,
      kind: c.kind,
      body: c.body,
      author: p(c.authorEmployeeId),
      mentionedIds: c.mentionedEmployeeIds,
      createdAt: c.createdAt.toISOString(),
      clientAt: iso(c.clientAt),
      attachments: c.attachments.map((a) => ({ id: a.id, fileName: a.fileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, purpose: a.purpose, url: attachmentUrl(t.id, a.id) })),
    })),
    attachments: d.attachments.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      purpose: a.purpose,
      capturedAt: iso(a.capturedAt),
      lat: a.gpsLat === null ? null : Number(a.gpsLat),
      lng: a.gpsLng === null ? null : Number(a.gpsLng),
      fromCamera: a.fromCamera,
      uploadedById: a.uploadedById,
      commentId: a.commentId,
      createdAt: iso(a.createdAt),
      url: attachmentUrl(t.id, a.id),
    })),
    history: d.history.map((h) => ({
      id: h.id,
      event: h.event,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      fromAssignee: p(h.fromAssigneeId),
      toAssignee: p(h.toAssigneeId),
      fromDueAt: iso(h.fromDueAt),
      toDueAt: iso(h.toDueAt),
      reason: h.reason,
      actor: p(h.actorEmployeeId),
      at: h.at.toISOString(),
      clientAt: iso(h.clientAt),
    })),
    batch: d.batch.filter((b) => b.id !== t.id).map((b) => ({ id: b.id, status: b.status, assignee: p(b.assigneeEmployeeId) })),
  };
  return ok(data);
});

// PATCH /api/v1/tasks/:id: edit (assigner or manager; the assignee for personal
// / proposed tasks). Send only what changed; applyToBatch edits every open copy.
export const PATCH = authed<{ id: string }>(["tasks.self", "tasks.assign", "tasks.viewAll"], async (req, { ctx, params }) => {
  const body = await readBody(req, TaskEditRequestSchema);
  const count = await call(() => editTask(ctx, params.id, body));
  const data: TaskMutationResponse = { task: await loadListItem(ctx, params.id), message: count > 1 ? `Saved for ${count} open copies.` : "Saved." };
  return ok(data);
});
