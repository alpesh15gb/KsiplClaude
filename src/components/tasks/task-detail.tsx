// Task detail layout (spec §7.4 E–G, §7.5, §7.6 B). Server component: it lays
// out the header, banners and sections and mounts the interactive islands
// (status control, checklist, files, updates).
import * as React from "react";
import Link from "next/link";
import { Ban, CalendarClock, ChevronLeft, Clock, Eye, Hourglass, Lock, Repeat, ShieldCheck, Users, XCircle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { DetailItem } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { BLOCKED_REASONS, CANCEL_REASONS, formatMinutes, isOverdue, type BlockedReasonKey, type CancelReasonKey, type TaskStatusKey } from "@/lib/services/tasks/core";
import { PersonChip, PriorityTag, TaskStatusPill, dueText } from "./shared";
import { formatDateTime, type PersonVM } from "./task-model";
import { Callout, SectionTitle, ThinProgress } from "./task-ui";
import { TaskActionBar, type ActionPerms, type ActionTask, type EditLookups } from "./task-actions";
import { TaskChecklist } from "./task-checklist";
import { TaskFiles, type FileVM } from "./task-files";
import { TaskComments, type CommentVM } from "./task-comments";
import { TaskHistory, type HistoryLine } from "./task-history";
import type { PeopleSource } from "./assign-people";
import { lateLabel } from "@/lib/services/tasks/core";

export type TaskDetailVM = {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatusKey;
  priority: "LOW" | "NORMAL" | "HIGH";
  origin: string;
  dueAt: string | null;
  originalDueAt: string | null;
  createdAt: string;
  startedAt: string | null;
  doneAt: string | null;
  verifiedAt: string | null;
  cancelledAt: string | null;
  blockedReason: string | null;
  blockedNote: string | null;
  blockedAt: string | null;
  cancelReason: string | null;
  cancelNote: string | null;
  proposalStatus: string | null;
  proposalNote: string | null;
  proofRequired: boolean;
  checklistRequired: boolean;
  verificationRequired: boolean;
  estimatedMinutes: number | null;
  loggedMinutes: number;
  carryForwardCount: number;
  reopenCount: number;
  recurring: boolean;
  isPrivate: boolean;
  projectId: string | null;
  categoryId: string | null;
  project: { code: string; name: string } | null;
  category: { name: string; colour: string } | null;
  assignee: PersonVM;
  assigner: PersonVM | null;
  verifier: PersonVM | null;
  verifiedBy: PersonVM | null;
  batch: { id: string; status: TaskStatusKey; person: PersonVM | null }[];
};

export type TaskDetailProps = {
  task: TaskDetailVM;
  viewerId: string | null;
  perms: ActionPerms & { readOnly: boolean; canComment: boolean; canToggle: boolean; canAddChecklist: boolean; canUpload: boolean; isManagerInScope: boolean };
  checklist: { id: string; text: string; isDone: boolean }[];
  files: FileVM[];
  comments: CommentVM[];
  history: HistoryLine[];
  mentionPeople: PersonVM[];
  reassignSource: PeopleSource | null;
  lookups: EditLookups | null;
  timesheetsOn: boolean;
  cameraOnly: boolean;
  nowIso: string;
  todayKey: string;
  backHref: string;
  backLabel: string;
};

const you = (p: PersonVM | null, viewerId: string | null) => (p && p.id === viewerId ? "You" : (p?.name ?? "—"));

export function TaskDetailView(props: TaskDetailProps) {
  const { task: t, perms, viewerId, nowIso } = props;
  const now = new Date(nowIso);
  const open = t.status === "TODO" || t.status === "IN_PROGRESS" || t.status === "BLOCKED";
  const overdue = isOverdue({ status: t.status, dueAt: t.dueAt ? new Date(t.dueAt) : null }, now);
  const late = t.doneAt && t.originalDueAt ? lateLabel(new Date(t.doneAt), new Date(t.originalDueAt)) : null;
  const moved = t.dueAt && t.originalDueAt && t.dueAt !== t.originalDueAt;
  const assigneeName = you(t.assignee, viewerId);

  const actionTask: ActionTask = {
    id: t.id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    dueAt: t.dueAt,
    proofRequired: t.proofRequired,
    checklistRequired: t.checklistRequired,
    verificationRequired: t.verificationRequired,
    estimatedMinutes: t.estimatedMinutes,
    projectId: t.projectId,
    categoryId: t.categoryId,
    proposalPending: t.proposalStatus === "PENDING",
    assigneeId: t.assignee.id,
    assigneeName,
    assignerName: t.assigner && t.assigner.id !== t.assignee.id ? t.assigner.name : null,
    batchOpenCount: t.batch.filter((b) => b.status === "TODO" || b.status === "IN_PROGRESS" || b.status === "BLOCKED").length,
  };
  const proofs = props.files.filter((f) => f.purpose === "PROOF").map((f) => ({ id: f.id, fileName: f.fileName, mimeType: f.mimeType, purpose: f.purpose }));
  const readOnlyNote = perms.readOnly ? `${t.assigner?.name ?? "The assigner"} will be told about your note.` : null;

  return (
    <div className="mx-auto w-full max-w-6xl">
      <Link href={props.backHref} className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-fg-muted hover:text-primary">
        <ChevronLeft className="size-4" aria-hidden /> {props.backLabel}
      </Link>

      {/* Header */}
      <Card className={cn("relative overflow-hidden", overdue && "border-danger/30")}>
        {overdue && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-danger" />}
        <div className="flex flex-col gap-4 p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            {t.proposalStatus === "PENDING" ? (
              <StatusPill tone="accent">Waiting for approval</StatusPill>
            ) : (
              <TaskStatusPill status={t.status} dueAt={t.dueAt} now={now} verificationRequired={t.verificationRequired} />
            )}
            <PriorityTag priority={t.priority} />
            {t.isPrivate && (
              <StatusPill tone="neutral">
                <Lock className="size-3" aria-hidden /> Personal
              </StatusPill>
            )}
            {t.recurring && (
              <StatusPill tone="neutral">
                <Repeat className="size-3" aria-hidden /> Repeats
              </StatusPill>
            )}
            {t.carryForwardCount > 0 && <StatusPill tone="neutral">Carried {t.carryForwardCount}×</StatusPill>}
            {t.reopenCount > 0 && <StatusPill tone="warning">Reopened {t.reopenCount > 1 ? `${t.reopenCount}×` : ""}</StatusPill>}
            {late && <StatusPill tone="warning">{late}</StatusPill>}
          </div>

          <h1 className="text-[20px] leading-7 font-semibold break-words lg:text-[24px] lg:leading-8">{t.title}</h1>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm sm:grid-cols-3 lg:grid-cols-4">
            <DetailItem label="Assigned to" value={<PersonChip name={assigneeName} photoUrl={t.assignee.photoUrl} sub={t.assignee.designation} size={28} />} />
            {t.assigner && t.assigner.id !== t.assignee.id && (
              <DetailItem label="From" value={<PersonChip name={you(t.assigner, viewerId)} photoUrl={t.assigner.photoUrl} sub={t.assigner.designation} size={28} />} />
            )}
            <DetailItem
              label="Due"
              value={
                <span className="flex flex-col">
                  <span className={cn("font-medium tnum", overdue && "text-danger")}>{t.dueAt ? formatDateTime(t.dueAt) : "No due date"}</span>
                  {open && t.dueAt && <span className={cn("text-xs tnum", overdue ? "text-danger" : "text-fg-muted")}>{dueText(t.dueAt, t.status, now)}</span>}
                  {moved && <span className="text-xs text-fg-muted tnum">First due {formatDateTime(t.originalDueAt, false)}</span>}
                </span>
              }
            />
            {t.project && <DetailItem label="Project or site" value={<span className="font-medium">{t.project.name}<span className="block text-xs font-normal text-fg-muted">{t.project.code}</span></span>} />}
            {t.category && (
              <DetailItem
                label="Category"
                value={
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span aria-hidden className="size-2.5 rounded-full" style={{ background: t.category.colour }} />
                    {t.category.name}
                  </span>
                }
              />
            )}
          </dl>

          <TaskActionBar
            task={actionTask}
            perms={perms}
            timesheetsOn={props.timesheetsOn}
            cameraOnly={props.cameraOnly}
            doneInitial={{ checklist: props.checklist, proofs }}
            reassignSource={props.reassignSource}
            lookups={props.lookups}
            todayKey={props.todayKey}
          />
        </div>
      </Card>

      {/* Banners */}
      <div className="mt-4 flex flex-col gap-3 empty:hidden">
        {perms.readOnly && (
          <Callout tone="neutral" icon={<Eye />} title={`You're viewing ${t.assignee.name}'s task`}>
            Only the people on the task can change it. You can post an update; {t.assigner?.name ?? "the assigner"} and their supervisor are told.
          </Callout>
        )}
        {t.proposalStatus === "PENDING" && (
          <Callout tone="info" icon={<Hourglass />} title="Waiting for your supervisor">
            You proposed this task. Once it&apos;s approved it becomes assigned work; until then it doesn&apos;t count anywhere.
          </Callout>
        )}
        {t.proposalStatus === "REJECTED" && (
          <Callout tone="danger" icon={<XCircle />} title="Your supervisor didn't approve this proposal">
            {t.proposalNote ?? "No reason was given."}
          </Callout>
        )}
        {t.status === "BLOCKED" && (
          <Callout tone="warning" icon={<Ban />} title={`Blocked: ${BLOCKED_REASONS[t.blockedReason as BlockedReasonKey] ?? "No reason given"}`}>
            {t.blockedNote ? `"${t.blockedNote}" · ` : ""}
            {t.blockedAt ? `since ${formatDateTime(t.blockedAt, false)}` : ""}
            {perms.canResolve && !perms.isAssignee ? ". Resolve it, change the due date or reassign." : ". The due date doesn't pause."}
          </Callout>
        )}
        {t.status === "DONE" && t.verificationRequired && (
          <Callout tone="info" icon={<ShieldCheck />} title={perms.canVerify ? "Waiting for your check" : "Waiting for a check"}>
            {perms.canVerify ? "Look at the proof and checklist, then Verify or Reopen." : `${t.verifier?.name ?? "The verifier"} will check it.`}
          </Callout>
        )}
        {t.status === "CANCELLED" && (
          <Callout tone="neutral" icon={<XCircle />} title={`Cancelled: ${CANCEL_REASONS[t.cancelReason as CancelReasonKey] ?? "No reason"}`}>
            {t.cancelNote ? `"${t.cancelNote}" · ` : ""}
            {t.cancelledAt ? `on ${formatDateTime(t.cancelledAt, false)}` : ""}
            {perms.canRestore ? ". You can restore it within 7 days." : ""}
          </Callout>
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
        {/* Main column */}
        <div className="flex min-w-0 flex-col gap-4">
          {t.description && (
            <Card className="p-4 sm:p-6">
              <SectionTitle title="Details" className="mb-2" />
              <p className="text-sm leading-6 break-words whitespace-pre-wrap">{t.description}</p>
            </Card>
          )}
          {(props.checklist.length > 0 || perms.canAddChecklist) && t.status !== "CANCELLED" && (
            <Card className="p-4 sm:p-6">
              <TaskChecklist taskId={t.id} items={props.checklist} canToggle={perms.canToggle && open} canAdd={perms.canAddChecklist && open} required={t.checklistRequired} />
            </Card>
          )}
          {(props.files.length > 0 || perms.canUpload) && (
            <Card className="p-4 sm:p-6">
              <TaskFiles
                taskId={t.id}
                files={props.files}
                canUpload={perms.canUpload && t.status !== "CANCELLED"}
                proofRequired={t.proofRequired}
                cameraOnly={props.cameraOnly}
                isAssignee={perms.isAssignee}
                open={open}
              />
            </Card>
          )}
          <Card className="p-4 sm:p-6">
            <TaskComments taskId={t.id} comments={props.comments} people={props.mentionPeople} canComment={perms.canComment} readOnlyNote={readOnlyNote} nowIso={nowIso} />
          </Card>
        </div>

        {/* Side column */}
        <aside className="flex min-w-0 flex-col gap-4">
          <Card className="p-4 sm:p-5">
            <SectionTitle title="Timeline" className="mb-3" />
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <DetailItem label="Created" value={<span className="tnum">{formatDateTime(t.createdAt, false)}</span>} />
              {t.startedAt && <DetailItem label="Started" value={<span className="tnum">{formatDateTime(t.startedAt, false)}</span>} />}
              {t.doneAt && <DetailItem label="Done" value={<span className="tnum">{formatDateTime(t.doneAt, false)}</span>} />}
              {t.verifiedAt && <DetailItem label="Verified" value={<span className="tnum">{formatDateTime(t.verifiedAt, false)}{t.verifiedBy && <span className="block text-xs text-fg-muted">by {you(t.verifiedBy, viewerId)}</span>}</span>} />}
              {t.verifier && t.verificationRequired && !t.verifiedAt && <DetailItem label="Checked by" value={you(t.verifier, viewerId)} />}
            </dl>
          </Card>

          {(t.estimatedMinutes || t.loggedMinutes > 0) && (
            <Card className="p-4 sm:p-5">
              <SectionTitle title="Time" className="mb-3" action={<Link href="/timesheets" className="text-sm text-primary hover:underline">Timesheet</Link>} />
              <div className="flex items-baseline gap-2">
                <Clock className="size-4 self-center text-fg-muted" aria-hidden />
                <span className="text-[22px] font-semibold tnum">{formatMinutes(t.loggedMinutes)}</span>
                <span className="text-sm text-fg-muted">logged{t.estimatedMinutes ? ` of ${formatMinutes(t.estimatedMinutes)} estimate` : ""}</span>
              </div>
              {t.estimatedMinutes ? (
                <ThinProgress
                  className="mt-3"
                  value={t.loggedMinutes}
                  max={t.estimatedMinutes}
                  tone={t.loggedMinutes > t.estimatedMinutes ? "warning" : "primary"}
                  label="Logged against estimate"
                />
              ) : null}
            </Card>
          )}

          {t.batch.length > 1 && (perms.canReassign || perms.readOnly) && (
            <Card className="p-4 sm:p-5">
              <SectionTitle
                title="Same task, other people"
                meta={`${t.batch.filter((b) => b.status === "DONE" || b.status === "VERIFIED").length} of ${t.batch.length} done`}
                className="mb-3"
              />
              <ul className="flex flex-col gap-2">
                {t.batch.map((b) => (
                  <li key={b.id}>
                    <Link href={`/tasks/${b.id}`} className={cn("flex min-h-11 items-center justify-between gap-2 rounded-[6px] px-2 hover:bg-subtle", b.id === t.id && "bg-subtle")}>
                      <span className="flex min-w-0 items-center gap-2 text-sm">
                        <Users className="size-4 shrink-0 text-fg-muted" aria-hidden />
                        <span className="truncate">{b.person?.name ?? "Someone"}</span>
                      </span>
                      <TaskStatusPill status={b.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="p-4 sm:p-5">
            <SectionTitle title="History" className="mb-4" action={<CalendarClock className="size-4 text-fg-muted" aria-hidden />} />
            <TaskHistory lines={props.history} nowIso={nowIso} />
          </Card>
        </aside>
      </div>
    </div>
  );
}
