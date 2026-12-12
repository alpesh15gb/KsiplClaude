import { forbidden, notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { run } from "@/lib/services/tasks/result";
import { listActiveProjects, listCategories, taskDetail } from "@/lib/services/tasks/tasks";
import { peopleByIds, seesAllTasks } from "@/lib/services/tasks/people";
import { getTaskSettings, getTimesheetPolicy } from "@/lib/services/tasks/settings";
import { assignPeople, mayAssign } from "@/lib/services/tasks/ui-tasks";
import { REOPEN_VERIFIED_DAYS, RESTORE_CANCELLED_DAYS, UNDO_DONE_MINUTES, istDateKey, type TaskStatusKey } from "@/lib/services/tasks/core";
import { TaskDetailView, type TaskDetailVM } from "@/components/tasks/task-detail";
import { personVM, type PersonVM } from "@/components/tasks/task-model";
import { historyLines } from "@/components/tasks/task-history";
import type { CommentVM } from "@/components/tasks/task-comments";
import type { FileVM } from "@/components/tasks/task-files";

export const metadata = { title: "Task" };

const DAY = 86400_000;

export default async function TaskDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requirePermission(["tasks.self", "tasks.assign", "tasks.viewAll"]);
  const r = await run(() => taskDetail(ctx, id.slice(0, 64)));
  if (!r.ok) {
    if (r.status === 403) forbidden();
    notFound();
  }
  const d = r.data;
  const t = d.task;
  const a = d.access;
  const now = new Date();
  const viewerId = ctx.employee?.id ?? null;
  const status = t.status as TaskStatusKey;
  const open = status === "TODO" || status === "IN_PROGRESS" || status === "BLOCKED";

  const uploaderIds = d.attachments.map((x) => x.uploadedById).filter((x) => !d.people.has(x));
  const [uploaders, settings, policy, projects, categories, reassignSource] = await Promise.all([
    peopleByIds(ctx.tenant.id, uploaderIds),
    getTaskSettings(ctx.tenant.id),
    getTimesheetPolicy(ctx.tenant.id),
    a.canEdit ? listActiveProjects(ctx.tenant.id) : Promise.resolve([]),
    a.canEdit ? listCategories(ctx.tenant.id) : Promise.resolve([]),
    a.canReassign && open ? assignPeople(ctx) : Promise.resolve(null),
  ]);
  const person = (pid: string | null | undefined): PersonVM | null => (pid ? personVM(d.people.get(pid) ?? uploaders.get(pid)) : null);
  const name = (pid: string | null) => (pid ? (d.people.get(pid)?.name ?? uploaders.get(pid)?.name ?? null) : null);

  // Keep the current project selectable even when it has since closed.
  if (a.canEdit && d.project && !projects.some((p) => p.id === d.project!.id)) projects.unshift(d.project);

  const task: TaskDetailVM = {
    id: t.id,
    title: t.title,
    description: t.description,
    status,
    priority: t.priority,
    origin: t.origin,
    dueAt: t.dueAt?.toISOString() ?? null,
    originalDueAt: t.originalDueAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    doneAt: t.doneAt?.toISOString() ?? null,
    verifiedAt: t.verifiedAt?.toISOString() ?? null,
    cancelledAt: t.cancelledAt?.toISOString() ?? null,
    blockedReason: t.blockedReason,
    blockedNote: t.blockedNote,
    blockedAt: t.blockedAt?.toISOString() ?? null,
    cancelReason: t.cancelReason,
    cancelNote: t.cancelNote,
    proposalStatus: t.proposalStatus,
    proposalNote: t.proposalNote,
    proofRequired: t.proofRequired,
    checklistRequired: t.checklistRequired,
    verificationRequired: t.verificationRequired,
    estimatedMinutes: t.estimatedMinutes,
    loggedMinutes: d.loggedMinutes,
    carryForwardCount: t.carryForwardCount,
    reopenCount: t.reopenCount,
    recurring: !!t.recurrenceRuleId || t.origin === "RECURRING",
    isPrivate: t.isPrivate,
    projectId: t.projectId,
    categoryId: t.categoryId,
    project: d.project ? { code: d.project.code, name: d.project.name } : null,
    category: d.category ? { name: d.category.name, colour: d.category.colour } : null,
    assignee: person(t.assigneeEmployeeId) ?? { id: t.assigneeEmployeeId, name: "Former employee", photoUrl: null, designation: null },
    assigner: person(t.assignedByEmployeeId),
    verifier: person(t.verifierEmployeeId),
    verifiedBy: person(t.verifiedById),
    batch: d.batch.map((b) => ({ id: b.id, status: b.status as TaskStatusKey, person: person(b.assigneeEmployeeId) })),
  };

  const ms = now.getTime();
  const canRestore =
    status === "CANCELLED" &&
    t.proposalStatus !== "REJECTED" &&
    (t.cancelledById === viewerId || a.isAssigner || a.isManagerInScope || (a.isAssignee && t.origin === "PERSONAL")) &&
    (!t.cancelledAt || ms - t.cancelledAt.getTime() <= RESTORE_CANCELLED_DAYS * DAY);
  const canReopen =
    (a.isVerifier || a.isManagerInScope) &&
    (status === "DONE" || (status === "VERIFIED" && (!t.verifiedAt || ms - t.verifiedAt.getTime() <= REOPEN_VERIFIED_DAYS * DAY)));

  const perms = {
    isAssignee: a.isAssignee,
    isManagerInScope: a.isManagerInScope,
    readOnly: a.readOnly,
    canComment: a.canComment,
    canResolve: a.isManagerInScope && status === "BLOCKED",
    canUndoDone: a.isAssignee && status === "DONE" && !!t.doneAt && ms - t.doneAt.getTime() <= UNDO_DONE_MINUTES * 60_000,
    canVerify: a.canVerify && status === "DONE",
    canReopen,
    canReassign: a.canReassign && open,
    canEdit: a.canEdit && status !== "CANCELLED",
    canCancel: a.canCancel && open && t.proposalStatus !== "PENDING",
    canRestore,
    canToggle: a.isAssignee || a.isAssigner || a.isManagerInScope,
    canAddChecklist: a.canEdit || a.isAssignee,
    canUpload: a.isAssignee || a.canEdit || a.isVerifier,
  };

  const files: FileVM[] = d.attachments
    .filter((x) => !x.commentId)
    .map((x) => ({
      id: x.id,
      fileName: x.fileName,
      mimeType: x.mimeType,
      sizeBytes: x.sizeBytes,
      purpose: x.purpose,
      capturedAt: x.capturedAt?.toISOString() ?? null,
      gpsLat: x.gpsLat === null ? null : Number(x.gpsLat),
      gpsLng: x.gpsLng === null ? null : Number(x.gpsLng),
      fromCamera: x.fromCamera,
      uploadedBy: x.uploadedById === viewerId ? "You" : name(x.uploadedById),
      createdAt: x.createdAt.toISOString(),
    }));

  const comments: CommentVM[] = d.comments.map((c) => {
    const gap = c.clientAt ? c.createdAt.getTime() - c.clientAt.getTime() : 0;
    return {
      id: c.id,
      author: person(c.authorEmployeeId),
      mine: c.authorEmployeeId === viewerId,
      kind: c.kind,
      body: c.body,
      mentions: c.mentionedEmployeeIds,
      createdAt: c.createdAt.toISOString(),
      synced: gap > 15 * 60_000 ? `Synced ${Math.max(1, Math.round(gap / 3600_000))}h later` : null,
    };
  });

  // @mention candidates: the people on the task (spec §7.3), never the viewer.
  const mentionIds = t.isPrivate
    ? []
    : [t.assigneeEmployeeId, t.assignedByEmployeeId, t.verifierEmployeeId, t.teamManagerIdSnapshot, ...d.comments.map((c) => c.authorEmployeeId)];
  const mentionPeople = [...new Set(mentionIds.filter((x): x is string => !!x && x !== viewerId))].map((x) => person(x)).filter((p): p is PersonVM => !!p);

  const history = historyLines(d.history, { name, viewerId, assigneeId: t.assigneeEmployeeId });

  const back = a.isAssignee || !(mayAssign(ctx) || seesAllTasks(ctx)) ? { href: "/tasks", label: "My tasks" } : { href: "/tasks/report", label: "Work report" };

  return (
    <TaskDetailView
      task={task}
      viewerId={viewerId}
      perms={perms}
      checklist={d.checklist.map((c) => ({ id: c.id, text: c.text, isDone: c.isDone }))}
      files={files}
      comments={comments}
      history={history}
      mentionPeople={mentionPeople}
      reassignSource={reassignSource ? { people: reassignSource.people, recentIds: reassignSource.recentIds, groups: [], searchRemote: reassignSource.searchRemote, total: reassignSource.total } : null}
      lookups={a.canEdit ? { projects, categories: categories.map((c) => ({ id: c.id, name: c.name })), verificationOptional: settings.verificationMode === "OPTIONAL" } : null}
      timesheetsOn={policy.mode !== "OFF"}
      cameraOnly={settings.proofCameraOnly}
      nowIso={now.toISOString()}
      todayKey={istDateKey(now)}
      backHref={back.href}
      backLabel={back.label}
    />
  );
}
