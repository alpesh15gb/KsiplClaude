"use client";

// "Add my task" (spec §7.5 G, H): a personal task, private and never counted,
// or a proposal sent to the reporting manager for approval.
import * as React from "react";
import { Loader2, Plus, Send } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { createTasksAction } from "@/app/(app)/tasks/actions";
import { ChipRow, TaskChip } from "./task-ui";

type DueKey = "NONE" | "TODAY" | "TOMORROW" | "PICK";

export function AddMyTaskButton({ variant = "secondary", canPropose, todayKey }: { variant?: "primary" | "secondary"; canPropose: boolean; todayKey: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <Plus /> Add my task
      </Button>
      <AddMyTaskSheet open={open} onOpenChange={setOpen} canPropose={canPropose} todayKey={todayKey} />
    </>
  );
}

export function AddMyTaskSheet({ open, onOpenChange, canPropose, todayKey }: { open: boolean; onOpenChange: (o: boolean) => void; canPropose: boolean; todayKey: string }) {
  const [title, setTitle] = React.useState("");
  const [details, setDetails] = React.useState("");
  const [showDetails, setShowDetails] = React.useState(false);
  const [due, setDue] = React.useState<DueKey>("NONE");
  const [date, setDate] = React.useState("");
  const [time, setTime] = React.useState("");
  const [high, setHigh] = React.useState(false);
  const [propose, setPropose] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  function reset() {
    setTitle("");
    setDetails("");
    setShowDetails(false);
    setDue("NONE");
    setDate("");
    setTime("");
    setHigh(false);
    setPropose(false);
    setErrors({});
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (title.trim().length < 3) errs.title = "Title needs 3 to 150 characters.";
    if (due === "PICK" && !date) errs.due = "Pick a due date.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    const r = await createTasksAction({
      title: title.trim(),
      description: details.trim() || null,
      personal: !propose,
      propose,
      priority: high ? "HIGH" : "NORMAL",
      due: due === "NONE" ? null : { chip: due, ...(due === "PICK" ? { date, ...(time ? { time } : {}) } : {}) },
    });
    setSaving(false);
    if (!r.ok) {
      const fe = r.fieldErrors ?? {};
      const mapped: Record<string, string> = {};
      for (const [k, v] of Object.entries(fe)) mapped[k] = v[0];
      if (Object.keys(mapped).length) setErrors(mapped);
      else toast.error(r.error);
      return;
    }
    toast.success(propose ? "Sent to your supervisor for approval" : "Added to your tasks", { description: title.trim() });
    reset();
    onOpenChange(false);
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <SheetContent
        title="Add my task"
        description="Only you can see personal tasks. They never count in reports."
        footer={
          <Button type="submit" form="add-my-task" className="w-full" disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : propose ? <Send /> : <Plus />}
            {saving ? "Saving…" : propose ? "Send to supervisor" : "Save"}
          </Button>
        }
      >
        <form id="add-my-task" onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field label="What needs doing?" htmlFor="my-title" required error={errors.title}>
            <Input id="my-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} placeholder="e.g. Update measurement sheet for Block C" aria-invalid={!!errors.title} />
          </Field>

          <Field label="Due" error={errors.due}>
            <ChipRow label="Due">
              {(
                [
                  ["NONE", "No date"],
                  ["TODAY", "Today"],
                  ["TOMORROW", "Tomorrow"],
                  ["PICK", "Pick date"],
                ] as const
              ).map(([k, l]) => (
                <TaskChip key={k} selected={due === k} onClick={() => setDue(k)}>
                  {l}
                </TaskChip>
              ))}
              <TaskChip selected={high} tone="danger" onClick={() => setHigh((h) => !h)}>
                High priority
              </TaskChip>
            </ChipRow>
            {due === "PICK" && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Input type="date" aria-label="Due date" min={todayKey} value={date} onChange={(e) => setDate(e.target.value)} />
                <Input type="time" aria-label="Due time (optional)" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
            )}
          </Field>

          {showDetails ? (
            <Field label="Details" htmlFor="my-details" error={errors.description}>
              <Textarea id="my-details" value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} placeholder="Anything to remember" />
            </Field>
          ) : (
            <button type="button" className="self-start text-sm font-medium text-primary hover:underline" onClick={() => setShowDetails(true)}>
              + Add details
            </button>
          )}

          {canPropose && (
            <div className="rounded-[10px] border border-border bg-subtle/60 px-4 py-2">
              <Checkbox label="Ask my supervisor to assign it" checked={propose} onChange={(e) => setPropose(e.target.checked)} />
              <p className="pb-2 text-xs text-fg-muted">Your supervisor approves it in Approvals. Once approved it becomes assigned work and counts in reports.</p>
            </div>
          )}
        </form>
      </SheetContent>
    </Sheet>
  );
}
