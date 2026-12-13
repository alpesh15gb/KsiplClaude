"use client";

// Status control on the task detail page, driven by taskAccess (spec §7.1
// transitions, §7.4 E–G): Start / Done / Blocked / Undo for the assignee,
// Resolve, Verify, Reopen, Reassign, Edit, Cancel and Restore for the
// assigner, verifier or manager in scope.
import * as React from "react";
import {
  Ban,
  Check,
  CheckCheck,
  CircleDashed,
  Loader2,
  MoreHorizontal,
  Pencil,
  Play,
  RotateCcw,
  ShieldCheck,
  Undo2,
  UserRoundCog,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { toast } from "@/components/ui/toaster";
import {
  CANCEL_REASONS,
  REASSIGN_REASONS,
  REOPEN_REASONS,
  istAt,
  istDateKey,
  istTime,
  type CancelReasonKey,
  type TaskStatusKey,
} from "@/lib/services/tasks/core";
import { cancelAction, changeStatusAction, editTaskAction, reassignAction, reopenAction, restoreAction, verifyAction } from "@/app/(app)/tasks/actions";
import { ChipRow, TaskChip } from "./task-ui";
import { AssignPeople, type PeopleSource } from "./assign-people";
import { BlockedSheet, DoneSheet, LogTimeSheet, showDoneToast } from "./task-status-sheets";
import type { UploadedFile } from "./task-upload";

export type ActionTask = {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatusKey;
  priority: "LOW" | "NORMAL" | "HIGH";
  dueAt: string | null;
  proofRequired: boolean;
  checklistRequired: boolean;
  verificationRequired: boolean;
  estimatedMinutes: number | null;
  projectId: string | null;
  categoryId: string | null;
  proposalPending: boolean;
  assigneeId: string;
  assigneeName: string;
  assignerName: string | null;
  batchOpenCount: number;
};

export type ActionPerms = {
  isAssignee: boolean;
  canResolve: boolean;
  canUndoDone: boolean;
  canVerify: boolean;
  canReopen: boolean;
  canReassign: boolean;
  canEdit: boolean;
  canCancel: boolean;
  canRestore: boolean;
};

export type EditLookups = {
  projects: { id: string; code: string; name: string }[];
  categories: { id: string; name: string }[];
  verificationOptional: boolean;
};

type SheetKey = "done" | "blocked" | "log" | "resolve" | "reopen" | "reassign" | "edit" | "cancel" | null;

export function TaskActionBar({
  task,
  perms,
  timesheetsOn,
  cameraOnly,
  doneInitial,
  reassignSource,
  lookups,
  todayKey,
}: {
  task: ActionTask;
  perms: ActionPerms;
  timesheetsOn: boolean;
  cameraOnly: boolean;
  doneInitial: { checklist: { id: string; text: string; isDone: boolean }[]; proofs: UploadedFile[] };
  reassignSource: PeopleSource | null;
  lookups: EditLookups | null;
  todayKey: string;
}) {
  const [sheet, setSheet] = React.useState<SheetKey>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const open = task.status === "TODO" || task.status === "IN_PROGRESS" || task.status === "BLOCKED";
  const close = (o: boolean) => !o && setSheet(null);

  async function move(to: "TODO" | "IN_PROGRESS" | "DONE", label: string) {
    if (to === "DONE" && (task.proofRequired || (task.checklistRequired && doneInitial.checklist.some((c) => !c.isDone)))) {
      setSheet("done");
      return;
    }
    setBusy(to);
    const r = await changeStatusAction(task.id, { to, clientAt: new Date().toISOString() });
    setBusy(null);
    if (!r.ok) return toast.error(r.error);
    if (to === "DONE") showDoneToast({ taskId: task.id, title: task.title, prev: task.status, onLogTime: timesheetsOn ? () => setSheet("log") : undefined });
    else toast.success(label);
  }

  async function verify() {
    setBusy("verify");
    const r = await verifyAction([task.id]);
    setBusy(null);
    if (!r.ok) return toast.error(r.error);
    toast.success(`Verified. ${task.assigneeName} has been told.`);
  }

  async function restore() {
    setBusy("restore");
    const r = await restoreAction(task.id);
    setBusy(null);
    if (!r.ok) return toast.error(r.error);
    toast.success("Task restored");
  }

  const spin = (k: string) => (busy === k ? <Loader2 className="animate-spin" /> : null);
  const buttons: React.ReactNode[] = [];
  const more: React.ReactNode[] = [];

  if (task.proposalPending) {
    // Waiting for the supervisor: nothing to do here (decided in Approvals).
  } else if (perms.isAssignee && open) {
    if (task.status === "TODO") {
      buttons.push(
        <Button key="start" onClick={() => move("IN_PROGRESS", "Started")} disabled={!!busy}>
          {spin("IN_PROGRESS") ?? <Play />} Start
        </Button>,
        <Button key="done" variant="secondary" onClick={() => move("DONE", "Done")} disabled={!!busy}>
          {spin("DONE") ?? <Check />} Mark done
        </Button>,
      );
    } else if (task.status === "IN_PROGRESS") {
      buttons.push(
        <Button key="done" onClick={() => move("DONE", "Done")} disabled={!!busy}>
          {spin("DONE") ?? <Check />} Mark done
        </Button>,
      );
      more.push(
        <DropdownItem key="todo" onSelect={() => move("TODO", "Moved back to To do")}>
          <CircleDashed /> Move back to To do
        </DropdownItem>,
      );
    } else {
      buttons.push(
        <Button key="resume" onClick={() => move("IN_PROGRESS", "Back in progress")} disabled={!!busy}>
          {spin("IN_PROGRESS") ?? <Play />} Resume
        </Button>,
        <Button key="done" variant="secondary" onClick={() => move("DONE", "Done")} disabled={!!busy}>
          {spin("DONE") ?? <Check />} Mark done
        </Button>,
      );
    }
    if (task.status !== "BLOCKED")
      buttons.push(
        <Button key="blocked" variant="secondary" onClick={() => setSheet("blocked")}>
          <Ban /> Blocked
        </Button>,
      );
    more.unshift(
      <DropdownItem key="done-note" onSelect={() => setSheet("done")}>
        <Check /> Done with a note{timesheetsOn ? " or time" : ""}
      </DropdownItem>,
    );
  }

  if (perms.canResolve && task.status === "BLOCKED" && !perms.isAssignee) {
    buttons.unshift(
      <Button key="resolve" onClick={() => setSheet("resolve")}>
        <CheckCheck /> Resolve
      </Button>,
    );
  }
  if (perms.canUndoDone) {
    buttons.push(
      <Button key="undo" variant="secondary" onClick={() => move("TODO", "Moved back to To do")} disabled={!!busy}>
        {spin("TODO") ?? <Undo2 />} Undo done
      </Button>,
    );
  }
  if (perms.canVerify && task.status === "DONE") {
    buttons.unshift(
      <Button key="verify" variant={task.verificationRequired ? "primary" : "secondary"} onClick={verify} disabled={!!busy}>
        {spin("verify") ?? <ShieldCheck />} {task.verificationRequired ? "Verify" : "Mark checked"}
      </Button>,
    );
  }
  if (perms.canReopen) {
    buttons.push(
      <Button key="reopen" variant="secondary" onClick={() => setSheet("reopen")}>
        <RotateCcw /> Reopen
      </Button>,
    );
  }
  if (perms.canRestore) {
    buttons.push(
      <Button key="restore" onClick={restore} disabled={!!busy}>
        {spin("restore") ?? <RotateCcw />} Restore
      </Button>,
    );
  }
  const manage: React.ReactNode[] = [];
  if (perms.canEdit && task.status !== "CANCELLED" && lookups)
    manage.push(
      <DropdownItem key="edit" onSelect={() => setSheet("edit")}>
        <Pencil /> Edit task
      </DropdownItem>,
    );
  if (perms.canReassign && open && reassignSource)
    manage.push(
      <DropdownItem key="reassign" onSelect={() => setSheet("reassign")}>
        <UserRoundCog /> Reassign
      </DropdownItem>,
    );
  if (perms.canCancel && open)
    manage.push(
      <DropdownItem key="cancel" onSelect={() => setSheet("cancel")} className="text-danger [&_svg]:text-danger">
        <XCircle /> Cancel task
      </DropdownItem>,
    );

  // On a phone the most common manager action (Reassign) earns a visible button.
  if (!perms.isAssignee && perms.canReassign && open && reassignSource && buttons.length < 2) {
    buttons.push(
      <Button key="reassign-btn" variant="secondary" onClick={() => setSheet("reassign")}>
        <UserRoundCog /> Reassign
      </Button>,
    );
  }

  const menu = [...more, ...(more.length && manage.length ? [<DropdownSeparator key="sep" />] : []), ...manage];
  if (!buttons.length && !menu.length) return null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {buttons}
        {menu.length > 0 && (
          <Dropdown>
            <DropdownTrigger asChild>
              <Button variant="secondary" aria-label="More actions" className={buttons.length ? "px-3" : undefined}>
                <MoreHorizontal />
                {!buttons.length && "Manage task"}
              </Button>
            </DropdownTrigger>
            <DropdownContent>{menu}</DropdownContent>
          </Dropdown>
        )}
      </div>

      <DoneSheet
        task={{ id: task.id, title: task.title, status: task.status, proofRequired: task.proofRequired, checklistRequired: task.checklistRequired, estimatedMinutes: task.estimatedMinutes, assignerName: task.assignerName }}
        open={sheet === "done"}
        onOpenChange={close}
        timesheetsOn={timesheetsOn}
        cameraOnly={cameraOnly}
        initial={doneInitial}
      />
      <BlockedSheet task={task} open={sheet === "blocked"} onOpenChange={close} />
      <LogTimeSheet task={task} open={sheet === "log"} onOpenChange={close} />
      <Sheet open={sheet === "resolve"} onOpenChange={close}>
        {sheet === "resolve" && <ResolveContent task={task} onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === "reopen"} onOpenChange={close}>
        {sheet === "reopen" && <ReopenContent task={task} todayKey={todayKey} onDone={() => setSheet(null)} />}
      </Sheet>
      {reassignSource && (
        <Sheet open={sheet === "reassign"} onOpenChange={close}>
          {sheet === "reassign" && <ReassignContent task={task} source={reassignSource} onDone={() => setSheet(null)} />}
        </Sheet>
      )}
      {lookups && (
        <Sheet open={sheet === "edit"} onOpenChange={close}>
          {sheet === "edit" && <EditContent task={task} lookups={lookups} todayKey={todayKey} onDone={() => setSheet(null)} />}
        </Sheet>
      )}
      <Sheet open={sheet === "cancel"} onOpenChange={close}>
        {sheet === "cancel" && <CancelContent task={task} onDone={() => setSheet(null)} />}
      </Sheet>
    </>
  );
}

// ─── Sheets ──────────────────────────────────────────────────────────────

function SubmitButton({ saving, children, variant = "primary", onClick, disabled }: { saving: boolean; children: React.ReactNode; variant?: "primary" | "danger"; onClick: () => void; disabled?: boolean }) {
  return (
    <Button className="w-full" variant={variant} onClick={onClick} disabled={saving || disabled}>
      {saving && <Loader2 className="animate-spin" />}
      {saving ? "Saving…" : children}
    </Button>
  );
}

function ResolveContent({ task, onDone }: { task: ActionTask; onDone: () => void }) {
  const [note, setNote] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  async function submit() {
    setSaving(true);
    const r = await changeStatusAction(task.id, { to: "IN_PROGRESS", note: note.trim() || null });
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    onDone();
    toast.success(`Block resolved. ${task.assigneeName} has been told.`);
  }
  return (
    <SheetContent title="Resolve the block" description={task.title} footer={<SubmitButton saving={saving} onClick={submit}>Resolve and move to In progress</SubmitButton>}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">The task goes back to In progress. If it needs more time or someone else, use Edit or Reassign instead.</p>
        <Field label="Note for the assignee (optional)" htmlFor="resolve-note">
          <Textarea id="resolve-note" autoFocus value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="e.g. Material reaches site at 2 pm" />
        </Field>
      </div>
    </SheetContent>
  );
}

type DuePick = "KEEP" | "TODAY" | "TOMORROW" | "PICK";

function ReopenContent({ task, todayKey, onDone }: { task: ActionTask; todayKey: string; onDone: () => void }) {
  const [reason, setReason] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const [due, setDue] = React.useState<DuePick>("TODAY");
  const [date, setDate] = React.useState("");
  const [time, setTime] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  async function submit() {
    if (!reason) return setError("Pick a reason.");
    if (reason === "Other" && !note.trim()) return setError("Add a short note for Other.");
    if (due === "PICK" && !date) return setError("Pick the new due date.");
    setSaving(true);
    const r = await reopenAction(task.id, {
      reason,
      note: note.trim() || null,
      due: due === "KEEP" ? null : { chip: due, ...(due === "PICK" ? { date, ...(time ? { time } : {}) } : {}) },
    });
    setSaving(false);
    if (!r.ok) return setError(r.error);
    onDone();
    toast.success(`Reopened. ${task.assigneeName} has been told.`);
  }
  return (
    <SheetContent title="Reopen task" description={task.title} footer={<SubmitButton saving={saving} onClick={submit}>Send back</SubmitButton>}>
      <div className="flex flex-col gap-5">
        <Field label="Why?" required>
          <ChipRow label="Reason">
            {REOPEN_REASONS.map((r) => (
              <TaskChip key={r} tone="warning" selected={reason === r} onClick={() => { setReason(r); setError(null); }}>
                {r}
              </TaskChip>
            ))}
          </ChipRow>
        </Field>
        <Field label={reason === "Other" ? "Note" : "Note (optional)"} required={reason === "Other"} htmlFor="reopen-note">
          <Textarea id="reopen-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="What needs fixing" />
        </Field>
        <Field label="New due date">
          <ChipRow label="New due date">
            {(
              [
                ["TODAY", "Today"],
                ["TOMORROW", "Tomorrow"],
                ["PICK", "Pick date"],
                ["KEEP", "Keep current"],
              ] as const
            ).map(([k, l]) => (
              <TaskChip key={k} selected={due === k} onClick={() => setDue(k)}>
                {l}
              </TaskChip>
            ))}
          </ChipRow>
          {due === "PICK" && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Input type="date" aria-label="Due date" min={todayKey} value={date} onChange={(e) => setDate(e.target.value)} />
              <Input type="time" aria-label="Due time (optional)" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          )}
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </SheetContent>
  );
}

function ReassignContent({ task, source, onDone }: { task: ActionTask; source: PeopleSource; onDone: () => void }) {
  const [picked, setPicked] = React.useState<string[]>([]);
  const [reason, setReason] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit() {
    if (!picked[0]) return setError("Pick who should do it.");
    setSaving(true);
    const r = await reassignAction(task.id, picked[0], reason);
    setSaving(false);
    if (!r.ok) return setError(r.error);
    onDone();
    toast.success("Reassigned. Both people have been told.");
  }
  return (
    <SheetContent
      title="Reassign"
      description={`Now with ${task.assigneeName}. The checklist, files and updates move with it; it starts again at To do.`}
      footer={<SubmitButton saving={saving} onClick={submit} disabled={!picked[0]}>Reassign</SubmitButton>}
    >
      <div className="flex flex-col gap-5">
        <AssignPeople source={source} selected={picked} onChange={(ids) => { setPicked(ids); setError(null); }} single excludeIds={[task.assigneeId]} error={error ?? undefined} inputId="reassign-search" />
        <Field label="Reason (optional)">
          <ChipRow label="Reason">
            {REASSIGN_REASONS.map((r) => (
              <TaskChip key={r} selected={reason === r} onClick={() => setReason(reason === r ? null : r)}>
                {r}
              </TaskChip>
            ))}
          </ChipRow>
        </Field>
      </div>
    </SheetContent>
  );
}

function EditContent({ task, lookups, todayKey, onDone }: { task: ActionTask; lookups: EditLookups; todayKey: string; onDone: () => void }) {
  const due = task.dueAt ? new Date(task.dueAt) : null;
  const [title, setTitle] = React.useState(task.title);
  const [description, setDescription] = React.useState(task.description ?? "");
  const [priority, setPriority] = React.useState(task.priority);
  const [date, setDate] = React.useState(due ? istDateKey(due) : "");
  const [time, setTime] = React.useState(due ? istTime(due) : "18:30");
  const [projectId, setProjectId] = React.useState(task.projectId ?? "");
  const [categoryId, setCategoryId] = React.useState(task.categoryId ?? "");
  const [estimate, setEstimate] = React.useState(task.estimatedMinutes ? String(Math.round((task.estimatedMinutes / 60) * 100) / 100) : "");
  const [proof, setProof] = React.useState(task.proofRequired);
  const [verify, setVerify] = React.useState(task.verificationRequired);
  const [batch, setBatch] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  async function submit() {
    const errs: Record<string, string> = {};
    if (title.trim().length < 3) errs.title = "Title needs 3 to 150 characters.";
    const est = estimate.trim() ? Number(estimate) : null;
    if (est !== null && (!Number.isFinite(est) || est < 0 || est > 200)) errs.estimatedMinutes = "Estimate can be 0 to 200 hours.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const input: Parameters<typeof editTaskAction>[1] = {};
    if (title.trim() !== task.title) input.title = title.trim();
    if ((description.trim() || null) !== (task.description ?? null)) input.description = description.trim() || null;
    if (priority !== task.priority) input.priority = priority;
    const newDue = date ? istAt(date, time || "18:30").toISOString() : null;
    if (newDue !== (task.dueAt ? new Date(task.dueAt).toISOString() : null)) input.dueAt = newDue;
    if ((projectId || null) !== task.projectId) input.projectId = projectId || null;
    if ((categoryId || null) !== task.categoryId) input.categoryId = categoryId || null;
    const estMin = est === null ? null : Math.round(est * 60);
    if (estMin !== task.estimatedMinutes) input.estimatedMinutes = estMin;
    if (proof !== task.proofRequired) input.proofRequired = proof;
    if (verify !== task.verificationRequired) input.verificationRequired = verify;
    if (Object.keys(input).length === 0) {
      onDone();
      return;
    }
    if (batch) input.applyToBatch = true;
    setSaving(true);
    const r = await editTaskAction(task.id, input);
    setSaving(false);
    if (!r.ok) {
      const fe = r.fieldErrors ?? {};
      if (Object.keys(fe).length) setErrors(Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0]])));
      else toast.error(r.error);
      return;
    }
    onDone();
    toast.success(r.data > 1 ? `Saved on ${r.data} open copies` : "Changes saved", { description: task.assigneeName !== "You" ? `${task.assigneeName} is told about title, due date and priority changes.` : undefined });
  }

  return (
    <SheetContent title="Edit task" footer={<SubmitButton saving={saving} onClick={submit}>Save changes</SubmitButton>}>
      <div className="flex flex-col gap-5">
        <Field label="Title" htmlFor="edit-title" required error={errors.title}>
          <Input id="edit-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} aria-invalid={!!errors.title} />
        </Field>
        <Field label="Description" htmlFor="edit-desc" error={errors.description}>
          <Textarea id="edit-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} />
        </Field>
        <Field label="Due" error={errors.dueAt ?? errors.due}>
          <div className="grid grid-cols-2 gap-2">
            <Input type="date" aria-label="Due date" min={todayKey} value={date} onChange={(e) => setDate(e.target.value)} />
            <Input type="time" aria-label="Due time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </Field>
        <Field label="Priority">
          <ChipRow label="Priority">
            {(["LOW", "NORMAL", "HIGH"] as const).map((p) => (
              <TaskChip key={p} selected={priority === p} tone={p === "HIGH" ? "danger" : "primary"} onClick={() => setPriority(p)}>
                {p === "LOW" ? "Low" : p === "NORMAL" ? "Normal" : "High"}
              </TaskChip>
            ))}
          </ChipRow>
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Project or site" htmlFor="edit-project" error={errors.projectId}>
            <Select id="edit-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">None</option>
              {lookups.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Category" htmlFor="edit-category">
            <Select id="edit-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">None</option>
              {lookups.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Estimated hours" htmlFor="edit-est" error={errors.estimatedMinutes} hint="Optional, e.g. 1.5">
          <Input id="edit-est" inputMode="decimal" value={estimate} onChange={(e) => setEstimate(e.target.value)} className="max-w-40" />
        </Field>
        <div className="flex flex-col">
          <Checkbox label="Photo proof needed to finish" checked={proof} onChange={(e) => setProof(e.target.checked)} />
          {lookups.verificationOptional && <Checkbox label="I'll check it after it's done" checked={verify} onChange={(e) => setVerify(e.target.checked)} />}
          {task.batchOpenCount > 1 && <Checkbox label={`Apply to all ${task.batchOpenCount} open copies`} checked={batch} onChange={(e) => setBatch(e.target.checked)} />}
        </div>
      </div>
    </SheetContent>
  );
}

function CancelContent({ task, onDone }: { task: ActionTask; onDone: () => void }) {
  const [reason, setReason] = React.useState<CancelReasonKey | null>(null);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  async function submit() {
    if (!reason) return setError("Pick a reason.");
    if (reason === "OTHER" && !note.trim()) return setError("Add a short note for Other.");
    setSaving(true);
    const r = await cancelAction(task.id, { reason, note: note.trim() || null });
    setSaving(false);
    if (!r.ok) return setError(r.error);
    onDone();
    toast.success("Task cancelled. You can restore it within 7 days.");
  }
  const reasons = (Object.keys(CANCEL_REASONS) as CancelReasonKey[]).filter((k) => k !== "MISSED");
  return (
    <SheetContent
      title="Cancel this task?"
      description={task.title}
      footer={
        <SubmitButton saving={saving} onClick={submit} variant="danger">
          Cancel task
        </SubmitButton>
      }
    >
      <div className="flex flex-col gap-5">
        <p className="text-sm text-fg-muted">
          {task.assigneeName === "You" ? "It leaves your lists." : `${task.assigneeName} is told and it leaves their list.`} Cancelled tasks don&apos;t count in reports. You can restore it within 7 days.
        </p>
        <Field label="Reason" required>
          <ChipRow label="Reason">
            {reasons.map((k) => (
              <TaskChip key={k} tone="danger" selected={reason === k} onClick={() => { setReason(k); setError(null); }}>
                {CANCEL_REASONS[k]}
              </TaskChip>
            ))}
          </ChipRow>
        </Field>
        <Field label={reason === "OTHER" ? "Note" : "Note (optional)"} required={reason === "OTHER"} htmlFor="cancel-note">
          <Textarea id="cancel-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </SheetContent>
  );
}
