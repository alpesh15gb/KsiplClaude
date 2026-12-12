"use client";

// Bottom sheets (side drawer on desktop) for the status changes that need
// more than one tap: Done with checklist / proof / note / time, Blocked with a
// reason, and "Log time?" after a one-tap Done. Used by My tasks and detail.
import * as React from "react";
import { Check, CircleAlert, Clock, Loader2, MapPin } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { BLOCKED_REASONS, formatMinutes, parseHours, type BlockedReasonKey, type TaskStatusKey } from "@/lib/services/tasks/core";
import { changeStatusAction, doneSheetAction, logTimeAction, toggleChecklistAction } from "@/app/(app)/tasks/actions";
import { ChipRow, TaskChip, ThinProgress } from "./task-ui";
import { FileThumb, TaskUploadButtons, type UploadedFile } from "./task-upload";

// ─── Toast with Undo after Done ──────────────────────────────────────────

/** "Done · Undo" snackbar (spec §7.5 B), plus "Log time" when timesheets are on. */
export function showDoneToast(opts: { taskId: string; title: string; prev: TaskStatusKey; onLogTime?: () => void }) {
  const back: TaskStatusKey = opts.prev === "IN_PROGRESS" ? "IN_PROGRESS" : "TODO";
  toast.success("Marked done", {
    description: opts.title,
    duration: 6000,
    action: {
      label: "Undo",
      onClick: async () => {
        const r = await changeStatusAction(opts.taskId, { to: back });
        if (r.ok) toast("Moved back to " + (back === "IN_PROGRESS" ? "In progress" : "To do"));
        else toast.error(r.error);
      },
    },
    ...(opts.onLogTime ? { cancel: { label: "Log time", onClick: opts.onLogTime } } : {}),
  });
}

// ─── Time chips ──────────────────────────────────────────────────────────

function TimeChips({ estimate, value, onChange }: { estimate: number | null; value: number | null; onChange: (m: number | null) => void }) {
  const presets = [...new Set([estimate && estimate >= 15 && estimate <= 24 * 60 ? estimate : null, 30, 60, 120].filter((x): x is number => !!x))];
  const [other, setOther] = React.useState("");
  const [showOther, setShowOther] = React.useState(false);
  const otherMin = parseHours(other);
  return (
    <div className="flex flex-col gap-2">
      <ChipRow label="Time spent">
        {presets.map((m) => (
          <TaskChip
            key={m}
            selected={value === m && !showOther}
            onClick={() => {
              setShowOther(false);
              onChange(value === m ? null : m);
            }}
          >
            {m === estimate ? `${formatMinutes(m)} (estimate)` : formatMinutes(m)}
          </TaskChip>
        ))}
        <TaskChip
          selected={showOther}
          onClick={() => {
            setShowOther((s) => !s);
            onChange(showOther ? null : otherMin);
          }}
        >
          Other
        </TaskChip>
      </ChipRow>
      {showOther && (
        <Input
          autoFocus
          inputMode="decimal"
          placeholder="e.g. 1:30 or 2.5"
          value={other}
          onChange={(e) => {
            setOther(e.target.value);
            onChange(parseHours(e.target.value));
          }}
          aria-label="Time spent"
          className="max-w-48"
        />
      )}
      {showOther && other && otherMin === null && <p className="text-xs text-danger">Type hours like 1:30, 1.5 or 90m.</p>}
    </div>
  );
}

// ─── Done sheet ──────────────────────────────────────────────────────────

export type DoneSheetTask = {
  id: string;
  title: string;
  status: TaskStatusKey;
  proofRequired: boolean;
  checklistRequired: boolean;
  estimatedMinutes: number | null;
  assignerName?: string | null;
};

type ChecklistItem = { id: string; text: string; isDone: boolean };

export function DoneSheet(props: {
  task: DoneSheetTask | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  timesheetsOn: boolean;
  cameraOnly: boolean;
  /** Detail page passes what it already has; My tasks loads it when the sheet opens. */
  initial?: { checklist: ChecklistItem[]; proofs: UploadedFile[] };
}) {
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      {props.task && <DoneContent key={props.open ? props.task.id : "closed"} {...props} task={props.task} />}
    </Sheet>
  );
}

function DoneContent({
  task,
  onOpenChange,
  timesheetsOn,
  cameraOnly,
  initial,
}: {
  task: DoneSheetTask;
  onOpenChange: (o: boolean) => void;
  timesheetsOn: boolean;
  cameraOnly: boolean;
  initial?: { checklist: ChecklistItem[]; proofs: UploadedFile[] };
}) {
  const [checklist, setChecklist] = React.useState<ChecklistItem[] | null>(initial?.checklist ?? null);
  const [proofs, setProofs] = React.useState<UploadedFile[]>(initial?.proofs ?? []);
  const [note, setNote] = React.useState("");
  const [minutes, setMinutes] = React.useState<number | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [loading, setLoading] = React.useState(!initial);
  const taskId = task.id;
  const needsLoad = !initial;

  React.useEffect(() => {
    if (!needsLoad) return;
    let live = true;
    doneSheetAction(taskId).then((r) => {
      if (!live) return;
      setLoading(false);
      if (r.ok) {
        setChecklist(r.data.checklist);
        setProofs(r.data.proofs.map((p) => ({ ...p, purpose: "PROOF" })));
      } else toast.error(r.error);
    });
    return () => {
      live = false;
    };
  }, [taskId, needsLoad]);

  const items = checklist ?? [];
  const openItems = items.filter((i) => !i.isDone).length;
  const blockedByChecklist = task.checklistRequired && openItems > 0;
  const blockedByProof = task.proofRequired && proofs.length === 0;

  async function toggle(item: ChecklistItem) {
    const next = !item.isDone;
    setChecklist((list) => (list ?? []).map((i) => (i.id === item.id ? { ...i, isDone: next } : i)));
    const r = await toggleChecklistAction(item.id, next);
    if (!r.ok) {
      toast.error(r.error);
      setChecklist((list) => (list ?? []).map((i) => (i.id === item.id ? { ...i, isDone: !next } : i)));
    }
  }

  async function submit() {
    setSaving(true);
    const r = await changeStatusAction(task.id, {
      to: "DONE",
      note: note.trim() || null,
      logMinutes: minutes,
      clientAt: new Date().toISOString(),
    });
    setSaving(false);
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    onOpenChange(false);
    showDoneToast({ taskId: task.id, title: task.title, prev: task.status });
  }

  return (
    <SheetContent
      title="Mark done"
      description={task.title}
      footer={
        <div className="flex flex-col gap-2">
          {(blockedByChecklist || blockedByProof) && (
            <p className="flex items-center gap-1.5 text-xs text-fg-muted">
              <CircleAlert className="size-3.5 text-warning" aria-hidden />
              {blockedByProof ? "Add at least one proof photo or file to finish." : `Tick all checklist items to finish (${openItems} left).`}
            </p>
          )}
          <Button className="w-full" onClick={submit} disabled={saving || loading || blockedByChecklist || blockedByProof}>
            {saving ? <Loader2 className="animate-spin" /> : <Check />}
            {saving ? "Saving…" : minutes ? `Mark done · log ${formatMinutes(minutes)}` : "Mark done"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {loading && (
          <div className="flex items-center gap-2 py-6 text-sm text-fg-muted">
            <Loader2 className="size-4 animate-spin" /> Loading the checklist and proof…
          </div>
        )}

        {items.length > 0 && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">Checklist</span>
              <span className="text-fg-muted tnum">
                {items.length - openItems} of {items.length} done
              </span>
            </div>
            <ThinProgress value={items.length - openItems} max={items.length} tone={openItems ? "primary" : "success"} label="Checklist progress" />
            <ul className="mt-1 divide-y divide-border rounded-[10px] border border-border">
              {items.map((i) => (
                <li key={i.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                    <input type="checkbox" checked={i.isDone} onChange={() => toggle(i)} className="size-5 shrink-0 accent-[var(--primary-600)]" />
                    <span className={cn(i.isDone && "text-fg-muted line-through")}>{i.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        )}

        {(task.proofRequired || proofs.length > 0) && !loading && (
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">Proof {task.proofRequired && <span className="text-danger">*</span>}</span>
              <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
                <MapPin className="size-3.5" aria-hidden /> Time and location are saved with the photo
              </span>
            </div>
            {proofs.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {proofs.map((p) => (
                  <FileThumb key={p.id} taskId={task.id} file={p} />
                ))}
              </div>
            )}
            <TaskUploadButtons taskId={task.id} purpose="PROOF" cameraOnly={cameraOnly} withLocation onUploaded={(f) => setProofs((list) => [...list, f])} />
          </section>
        )}

        {!task.proofRequired && proofs.length === 0 && !loading && (
          <section className="flex flex-col gap-2">
            <span className="text-sm font-medium">Photo (optional)</span>
            <TaskUploadButtons taskId={task.id} purpose="PROOF" withLocation compact onUploaded={(f) => setProofs((list) => [...list, f])} />
          </section>
        )}

        <Field label="Note (optional)" htmlFor="done-note" hint={task.assignerName ? `${task.assignerName} will see this on the task.` : undefined}>
          <Textarea
            id="done-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            placeholder="What was done, anything to check"
            className="min-h-20"
          />
        </Field>

        {timesheetsOn && (
          <section className="flex flex-col gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-medium">
              <Clock className="size-4 text-fg-muted" aria-hidden /> Log time?{" "}
              <span className="font-normal text-fg-muted">Adds it to today&apos;s timesheet</span>
            </span>
            <TimeChips estimate={task.estimatedMinutes} value={minutes} onChange={setMinutes} />
          </section>
        )}
      </div>
    </SheetContent>
  );
}

// ─── Blocked sheet ───────────────────────────────────────────────────────

export function BlockedSheet({ task, open, onOpenChange }: { task: { id: string; title: string } | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {task && <BlockedContent key={open ? task.id : "closed"} task={task} onOpenChange={onOpenChange} />}
    </Sheet>
  );
}

function BlockedContent({ task, onOpenChange }: { task: { id: string; title: string }; onOpenChange: (o: boolean) => void }) {
  const [reason, setReason] = React.useState<BlockedReasonKey | null>(null);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  async function submit() {
    if (!reason) return setError("Pick why it's blocked.");
    if (reason === "OTHER" && !note.trim()) return setError("Add a short note for Other.");
    setSaving(true);
    const r = await changeStatusAction(task.id, {
      to: "BLOCKED",
      blockedReason: reason,
      note: note.trim() || null,
      clientAt: new Date().toISOString(),
    });
    setSaving(false);
    if (!r.ok) return setError(r.fieldErrors?.note?.[0] ?? r.error);
    onOpenChange(false);
    toast.success("Marked blocked. Your supervisor has been told.", {
      description: task.title,
    });
  }

  return (
    <SheetContent
      title="What's stopping you?"
      description={task.title}
      footer={
        <Button className="w-full" variant="primary" onClick={submit} disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : null}
          {saving ? "Sending…" : "Mark blocked"}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        <ChipRow label="Reason">
          {(Object.keys(BLOCKED_REASONS) as BlockedReasonKey[]).map((k) => (
            <TaskChip
              key={k}
              tone="warning"
              selected={reason === k}
              onClick={() => {
                setReason(k);
                setError(null);
              }}
            >
              {BLOCKED_REASONS[k]}
            </TaskChip>
          ))}
        </ChipRow>
        <Field
          label={reason === "OTHER" ? "Note" : "Note (optional)"}
          required={reason === "OTHER"}
          htmlFor="blocked-note"
          error={error ?? undefined}
          hint="Your supervisor and whoever assigned it get this straight away. The due date doesn't pause."
        >
          <Textarea
            id="blocked-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            placeholder="e.g. Cement delivery expected tomorrow"
            className="min-h-20"
          />
        </Field>
      </div>
    </SheetContent>
  );
}

// ─── Log time after a one-tap Done ───────────────────────────────────────

export function LogTimeSheet({
  task,
  open,
  onOpenChange,
}: {
  task: { id: string; title: string; estimatedMinutes: number | null } | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {task && <LogTimeContent key={open ? task.id : "closed"} task={task} onOpenChange={onOpenChange} />}
    </Sheet>
  );
}

function LogTimeContent({ task, onOpenChange }: { task: { id: string; title: string; estimatedMinutes: number | null }; onOpenChange: (o: boolean) => void }) {
  const [minutes, setMinutes] = React.useState<number | null>(null);
  const [saving, setSaving] = React.useState(false);
  async function submit() {
    if (!minutes) return;
    setSaving(true);
    const r = await logTimeAction(task.id, minutes);
    setSaving(false);
    if (!r.ok) return toast.error(r.error);
    onOpenChange(false);
    toast.success(`Logged ${formatMinutes(minutes)} on today's timesheet`);
  }
  return (
    <SheetContent
      title="Log time"
      description={task.title}
      footer={
        <Button className="w-full" onClick={submit} disabled={saving || !minutes}>
          {saving ? "Saving…" : minutes ? `Log ${formatMinutes(minutes)}` : "Pick the time spent"}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">How long did it take? It goes on today&apos;s timesheet, linked to this task.</p>
        <TimeChips estimate={task.estimatedMinutes} value={minutes} onChange={setMinutes} />
      </div>
    </SheetContent>
  );
}
