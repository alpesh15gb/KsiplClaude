"use client";

// Client pieces for the Timesheets screens: the action runner, the hours
// input with chips, and the "Add time" sheet (bottom sheet on phones, side
// drawer on desktop) used for every way of logging time.
import * as React from "react";
import { Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea, fieldBase } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { formatMinutes, parseHours, STATUS_LABEL, type TaskStatusKey } from "@/lib/services/tasks/core";
import type { Result } from "@/lib/services/org-common";
import { deleteEntryAction, saveEntryAction } from "@/app/(app)/timesheets/actions";
import { formatShortDate } from "./shared";
import { weekdayShort, type ActivityLite, type ProjectLite, type TaskOption, type WeekView } from "./timesheet-common";
import { QsEntryFields, QsPointChecks, type QsItemLite, type QsPointLite, type QsValue } from "./timesheet-qs";
import { isQsKind, QS_KIND_DEFS } from "@/shared/qs";

// ─── Action runner ────────────────────────────────────────────────────────

export function useRunner() {
  const [pending, start] = React.useTransition();
  const call = React.useCallback(
    <T,>(fn: () => Promise<Result<T>>, opts: { success?: string | false; onOk?: (data: T) => void; onError?: (r: { error: string; fieldErrors?: Record<string, string[]> }) => void } = {}) => {
      start(async () => {
        try {
          const r = await fn();
          if (r.ok) {
            if (opts.success !== false) toast.success(opts.success ?? r.message ?? "Saved.");
            opts.onOk?.(r.data);
          } else {
            toast.error(r.error);
            opts.onError?.(r);
          }
        } catch {
          toast.error("Couldn't reach the server. Check your connection and try again.");
        }
      });
    },
    [],
  );
  return { pending, call };
}

// ─── Hours input ──────────────────────────────────────────────────────────

const CHIPS = [30, 60, 120, 240, 480];

export function HoursField({ text, onText, estimate, error, id = "ts-hours", autoFocus }: { text: string; onText: (t: string) => void; estimate?: number | null; error?: string | null; id?: string; autoFocus?: boolean }) {
  const parsed = text.trim() ? parseHours(text) : null;
  const chips = estimate && !CHIPS.includes(estimate) ? [...CHIPS, estimate].sort((a, b) => a - b) : CHIPS;
  const hint = !text.trim() ? "Type 1.5, 1:30, 45m or 2h 30m" : parsed === null ? undefined : `= ${formatMinutes(parsed)}`;
  return (
    <Field label="Hours" htmlFor={id} required hint={hint} error={error ?? (text.trim() && parsed === null ? "That isn't a time. Try 1.5, 1:30 or 45m." : undefined)}>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Quick hours">
        {chips.map((m) => {
          const active = parsed === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => onText(formatMinutes(m))}
              aria-pressed={active}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium tnum transition-colors lg:min-h-9",
                active ? "border-primary bg-primary text-white" : "border-border bg-surface hover:border-primary/50 hover:bg-primary-soft",
              )}
            >
              {formatMinutes(m)}
              {m === estimate && <span className={cn("ml-1 text-xs font-normal", active ? "text-white/80" : "text-fg-muted")}>est.</span>}
            </button>
          );
        })}
      </div>
      <Input id={id} value={text} onChange={(e) => onText(e.target.value)} placeholder="e.g. 2h 30m" autoComplete="off" autoFocus={autoFocus} aria-invalid={!!text.trim() && parsed === null} className="mt-2 tnum sm:max-w-48" />
    </Field>
  );
}

// ─── Add / edit time sheet ────────────────────────────────────────────────

export type EntryDraft = {
  id?: string | null;
  workDate: string;
  taskId: string | null;
  taskTitle?: string | null;
  projectId: string | null;
  activityTypeId: string | null;
  note: string | null;
  minutes: number | null;
  billable?: boolean | null;
  qsKind?: string | null;
  qsItemId?: string | null;
  qsStage?: string | null;
};

type Suggestion = WeekView["suggestions"][number];

export function EntrySheet({
  open,
  onOpenChange,
  draft,
  mode,
  days,
  today,
  tasks,
  suggestions,
  projects,
  activities,
  employeeId,
  personName,
  onSaved,
  qsItems = [],
  qsPoints = [],
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  draft: EntryDraft | null;
  mode: string;
  days: string[];
  today: string;
  tasks: TaskOption[];
  suggestions: Suggestion[];
  projects: ProjectLite[];
  activities: ActivityLite[];
  employeeId?: string | null;
  personName?: string;
  onSaved?: () => void;
  qsItems?: QsItemLite[];
  qsPoints?: QsPointLite[];
}) {
  const editing = !!draft?.id;
  const title = editing ? "Edit time" : personName ? `Add time for ${personName}` : "Add time";
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {draft && (
        <EntryForm
          key={`${draft.id ?? "new"}-${draft.workDate}-${draft.taskId ?? ""}`}
          title={title}
          draft={draft}
          mode={mode}
          days={days}
          today={today}
          tasks={tasks}
          suggestions={suggestions}
          projects={projects}
          activities={activities}
          employeeId={employeeId}
          qsItems={qsItems}
          qsPoints={qsPoints}
          onDone={() => {
            onOpenChange(false);
            onSaved?.();
          }}
        />
      )}
    </Sheet>
  );
}

function EntryForm({
  title,
  draft,
  mode,
  days,
  today,
  tasks,
  suggestions,
  projects,
  activities,
  employeeId,
  onDone,
  qsItems,
  qsPoints,
}: {
  title: string;
  draft: EntryDraft;
  mode: string;
  days: string[];
  today: string;
  tasks: TaskOption[];
  suggestions: Suggestion[];
  projects: ProjectLite[];
  activities: ActivityLite[];
  employeeId?: string | null;
  onDone: () => void;
  qsItems: QsItemLite[];
  qsPoints: QsPointLite[];
}) {
  const { pending, call } = useRunner();
  const qsMode = mode === "QS";
  const [qs, setQs] = React.useState<QsValue>({ projectId: draft.projectId ?? "", kind: isQsKind(draft.qsKind) ? draft.qsKind : "", itemId: draft.qsItemId ?? "", stage: draft.qsStage ?? "" });
  const [addedItems, setAddedItems] = React.useState<QsItemLite[]>([]);
  const [closeIds, setCloseIds] = React.useState<string[]>([]);
  const allowedDays = days.filter((d) => d <= today);
  const [day, setDay] = React.useState(allowedDays.includes(draft.workDate) ? draft.workDate : (allowedDays[allowedDays.length - 1] ?? draft.workDate));
  const taskMode = mode === "TASK" || mode === "OFF";
  // QS lines: a line can still be a task; otherwise project + type of work + item.
  const [kind, setKind] = React.useState<"task" | "other">(draft.taskId ? "task" : draft.projectId || draft.activityTypeId || draft.note ? "other" : taskMode && (tasks.length || suggestions.length) ? "task" : "other");
  const [taskId, setTaskId] = React.useState<string | null>(draft.taskId);
  const [projectId, setProjectId] = React.useState(draft.projectId ?? "");
  const [activityId, setActivityId] = React.useState(draft.activityTypeId ?? "");
  const [note, setNote] = React.useState(draft.note ?? "");
  const [hours, setHours] = React.useState(draft.minutes ? formatMinutes(draft.minutes) : "");
  const [q, setQ] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});

  // Task options: this week's suggestions first, then the rest of my tasks; keep the edited entry's task even if it's closed now.
  const sugIds = new Set(suggestions.map((s) => s.id));
  const options: (TaskOption & { suggested: boolean })[] = [
    ...suggestions.map((s) => ({ id: s.id, title: s.title, status: s.status, projectId: s.projectId, estimatedMinutes: tasks.find((t) => t.id === s.id)?.estimatedMinutes ?? null, suggested: true })),
    ...tasks.filter((t) => !sugIds.has(t.id)).map((t) => ({ ...t, suggested: false })),
  ];
  if (draft.taskId && !options.some((o) => o.id === draft.taskId)) options.unshift({ id: draft.taskId, title: draft.taskTitle ?? "Task", status: "DONE", projectId: draft.projectId, estimatedMinutes: null, suggested: false });
  const shown = options.filter((o) => !q.trim() || o.title.toLowerCase().includes(q.trim().toLowerCase()));
  const selectedTask = options.find((o) => o.id === taskId) ?? null;

  const save = () => {
    const minutes = parseHours(hours);
    const errs: Record<string, string> = {};
    if (minutes === null) errs.minutes = hours.trim() ? "That isn't a time. Try 1.5, 1:30 or 45m." : "Enter the hours you worked.";
    else if (minutes < 15) errs.minutes = "Minimum is 15 minutes.";
    else if (minutes > 1440) errs.minutes = "A day can't have more than 24 hours.";
    const useTask = taskMode && kind === "task";
    if (useTask && !taskId) errs.taskId = "Pick a task.";
    if (mode === "SITE" && !projectId) errs.projectId = "Pick the site or project.";
    if (mode === "SITE" && activities.length && !activityId) errs.activityTypeId = "Pick the activity.";
    if (mode === "DAILY_SUMMARY" && !note.trim()) errs.note = "Write a line about what you did.";
    if (taskMode && kind === "other" && !projectId && !activityId && !note.trim()) errs.note = "Pick a project or say what you worked on.";
    if (qsMode) {
      if (!qs.projectId) errs.projectId = "Pick the project.";
      if (!qs.kind) errs.qsKind = "Pick the type of work.";
      else if (!QS_KIND_DEFS[qs.kind].itemOptional && !qs.itemId) errs.qsItemId = `Pick the ${QS_KIND_DEFS[qs.kind].short.toLowerCase()}, or add a new one.`;
      if (!note.trim()) errs.note = "Say what you did, so your supervisor can see it.";
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    call(
      () =>
        saveEntryAction(
          qsMode
            ? {
                id: draft.id ?? null,
                workDate: day,
                minutes: minutes!,
                taskId: null,
                projectId: qs.projectId || null,
                activityTypeId: null,
                note: note.trim() || null,
                billable: draft.billable ?? null,
                employeeId: employeeId ?? null,
                qsKind: qs.kind || null,
                qsItemId: qs.itemId || null,
                qsStage: qs.stage || null,
                closePointIds: closeIds,
              }
            : {
                id: draft.id ?? null,
                workDate: day,
                minutes: minutes!,
                taskId: useTask ? taskId : null,
                projectId: useTask ? null : projectId || null,
                activityTypeId: useTask ? null : activityId || null,
                note: note.trim() || null,
                billable: draft.billable ?? null,
                employeeId: employeeId ?? null,
              },
        ),
      {
        success: draft.id ? "Time updated." : `Logged ${formatMinutes(minutes!)} on ${weekdayShort(day)}, ${formatShortDate(day)}.`,
        onOk: onDone,
        onError: (r) => {
          const fe = r.fieldErrors ?? {};
          setErrors(Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0]])));
        },
      },
    );
  };

  const remove = async () => {
    if (!draft.id) return;
    const r = await deleteEntryAction(draft.id);
    if (r.ok) {
      toast.success("Entry removed.");
      onDone();
    } else toast.error(r.error);
  };

  return (
    <SheetContent
      title={title}
      description={qsMode ? "Project, the bill, work order or report you worked on, and the hours." : mode === "SITE" ? "Site, activity and hours." : mode === "DAILY_SUMMARY" ? "A line about your day and the hours." : "Pick a task, or log other work against a project."}
      footer={
        <div className="flex items-center gap-2">
          {draft.id && (
            <ConfirmDialog
              trigger={
                <Button variant="ghost" className="text-danger hover:bg-danger-soft hover:text-danger" aria-label="Remove this entry">
                  <Trash2 /> <span className="hidden sm:inline">Remove</span>
                </Button>
              }
              title="Remove this entry?"
              description={`${draft.minutes ? formatMinutes(draft.minutes) : "This time"} on ${weekdayShort(draft.workDate)}, ${formatShortDate(draft.workDate)} will be removed from your timesheet.`}
              confirmLabel="Remove"
              danger
              onConfirm={remove}
            />
          )}
          <Button className="ml-auto w-full sm:w-auto" onClick={save} disabled={pending}>
            {pending ? "Saving…" : draft.id ? "Save changes" : "Save"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        {allowedDays.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] leading-[18px] font-medium">Day</span>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="Day">
              {allowedDays.map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={d === day}
                  onClick={() => setDay(d)}
                  className={cn(
                    "flex min-h-14 min-w-14 shrink-0 flex-col items-center justify-center rounded-[10px] border px-2 text-xs transition-colors",
                    d === day ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-fg-muted hover:border-primary/40",
                  )}
                >
                  <span>{d === today ? "Today" : weekdayShort(d)}</span>
                  <span className="text-[15px] font-semibold text-fg tnum">{Number(d.slice(8, 10))}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {taskMode && (
          <Segmented
            label="What you worked on"
            value={kind}
            className="w-full sm:w-auto"
            items={[
              { key: "task", label: "A task", onSelect: () => setKind("task") },
              { key: "other", label: "Other work", onSelect: () => setKind("other") },
            ]}
          />
        )}

        {qsMode ? (
          <>
            <QsEntryFields value={qs} onChange={setQs} projects={projects} items={[...addedItems, ...qsItems.filter((i) => !addedItems.some((a) => a.id === i.id))]} errors={errors} onItemAdded={(it) => setAddedItems((xs) => [it, ...xs])} />
            <QsPointChecks points={qsPoints} entryId={draft.id ?? null} itemId={qs.itemId} value={closeIds} onChange={setCloseIds} />
          </>
        ) : taskMode && kind === "task" ? (
          <div className="flex flex-col gap-2">
            {options.length > 6 && (
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your tasks" aria-label="Search your tasks" className={cn(fieldBase, "h-11 pl-9 lg:h-10")} />
              </div>
            )}
            {options.length === 0 ? (
              <p className="rounded-[10px] border border-dashed border-border px-4 py-6 text-center text-sm text-fg-muted">
                You have no open tasks. Use <b className="font-medium text-fg">Other work</b> to log time against a project.
              </p>
            ) : (
              <div role="radiogroup" aria-label="Task" className="max-h-72 overflow-y-auto rounded-[10px] border border-border">
                {shown.length === 0 && <p className="px-4 py-6 text-center text-sm text-fg-muted">No task matches &ldquo;{q}&rdquo;.</p>}
                {shown.map((o, i) => {
                  const first = i === 0 || shown[i - 1].suggested !== o.suggested;
                  return (
                    <React.Fragment key={o.id}>
                      {first && <div className="sticky top-0 z-[1] border-b border-border bg-subtle px-3 py-1.5 text-xs font-medium text-fg-muted">{o.suggested ? "Worked on this week" : "My tasks"}</div>}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={taskId === o.id}
                        onClick={() => {
                          setTaskId(o.id);
                          if (!hours && o.estimatedMinutes) setHours(formatMinutes(o.estimatedMinutes));
                        }}
                        className={cn("flex min-h-12 w-full items-center gap-3 border-b border-border px-3 py-2 text-left last:border-0", taskId === o.id ? "bg-primary-soft" : "hover:bg-subtle/60")}
                      >
                        <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border-2", taskId === o.id ? "border-primary" : "border-border")}>
                          {taskId === o.id && <span className="size-2.5 rounded-full bg-primary" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{o.title}</span>
                          <span className="block text-xs text-fg-muted">
                            {STATUS_LABEL[o.status as TaskStatusKey] ?? o.status}
                            {o.estimatedMinutes ? ` · estimate ${formatMinutes(o.estimatedMinutes)}` : ""}
                            {o.projectId ? ` · ${projects.find((p) => p.id === o.projectId)?.code ?? ""}` : ""}
                          </span>
                        </span>
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
            {errors.taskId && <p className="text-xs text-danger">{errors.taskId}</p>}
          </div>
        ) : (
          <>
            <Field label={mode === "SITE" ? "Site or project" : "Project"} htmlFor="ts-project" required={mode === "SITE"} error={errors.projectId} hint={mode === "SITE" ? undefined : "Optional"}>
              <Select id="ts-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-invalid={!!errors.projectId}>
                <option value="">{mode === "SITE" ? "Pick a site" : "No project"}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code})
                  </option>
                ))}
              </Select>
            </Field>
            {activities.length > 0 && mode !== "DAILY_SUMMARY" && (
              <Field label="Activity" htmlFor="ts-activity" required={mode === "SITE"} error={errors.activityTypeId} hint={mode === "SITE" ? undefined : "Optional"}>
                <Select id="ts-activity" value={activityId} onChange={(e) => setActivityId(e.target.value)} aria-invalid={!!errors.activityTypeId}>
                  <option value="">{mode === "SITE" ? "Pick an activity" : "No activity"}</option>
                  {activities.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </>
        )}

        <HoursField text={hours} onText={setHours} estimate={kind === "task" ? selectedTask?.estimatedMinutes : null} error={errors.minutes} />

        <Field
          label={mode === "DAILY_SUMMARY" || qsMode ? "What did you do?" : taskMode && kind === "other" ? "What did you work on?" : "Note"}
          htmlFor="ts-note"
          required={mode === "DAILY_SUMMARY" || qsMode}
          error={errors.note}
          hint={mode === "DAILY_SUMMARY" || qsMode ? undefined : taskMode && kind === "other" ? "Meetings, travel, site visit…" : "Optional"}
        >
          <Textarea id="ts-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className="min-h-20" aria-invalid={!!errors.note} placeholder={qsMode ? "e.g. Checked steel quantities against drawings, 3 of 5 floors done" : mode === "SITE" ? "e.g. 120 sq m shuttering, Block C" : mode === "DAILY_SUMMARY" ? "e.g. Checked BOQ for Block C, client call" : ""} />
        </Field>
      </div>
    </SheetContent>
  );
}
