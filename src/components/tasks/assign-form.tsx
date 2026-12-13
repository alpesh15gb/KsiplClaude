"use client";

// Supervisor's assign screen (spec §7.4 A–C, ui-guide §7.6): title, who, due
// and Assign is the 4-tap path; everything else sits behind "More options".
// Leave / holiday / week-off warnings come back from the server and offer
// "Assign anyway". After a save the form clears and is ready for the next one.
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Camera,
  ChevronDown,
  FileText,
  LayoutTemplate,
  ListChecks,
  Loader2,
  Paperclip,
  Plus,
  Repeat,
  Send,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { addDaysKey, describeRecurrence, type DueChip } from "@/lib/services/tasks/core";
import type { AssignWarning } from "@/lib/services/tasks/tasks";
import type { PersonOption } from "@/lib/services/tasks/ui-tasks";
import { createTasksAction, undoCreateAction, type CreateActionInput } from "@/app/(app)/tasks/actions";
import { AssignPeople, type PeopleSource } from "./assign-people";
import { Callout, ChipRow, TaskChip } from "./task-ui";
import { prepareFile, uploadToTasks } from "./task-upload";
import { fileSize } from "./task-model";
import { formatShortDate } from "./shared";

export type TemplateVM = {
  id: string;
  name: string;
  title: string;
  description: string | null;
  categoryId: string | null;
  priority: "LOW" | "NORMAL" | "HIGH";
  dayOffset: number;
  time: string | null;
  estimatedMinutes: number | null;
  checklist: string[];
  proofRequired: boolean;
  verificationRequired: boolean;
  defaultProjectId: string | null;
  defaultAssigneeIds: string[];
  useCount: number;
  scope: "PERSONAL" | "DEPARTMENT" | "COMPANY";
};

type Freq = "NONE" | "DAILY" | "WEEKLY" | "MONTHLY";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const WARN_TEXT: Record<AssignWarning["kind"], string> = {
  leave: "is on leave",
  pending_leave: "has a leave request pending",
  holiday: "has a holiday",
  week_off: "has a week off",
};

export function AssignForm({
  source,
  extraPeople,
  preselectId,
  templates,
  projects,
  categories,
  projectRequired,
  verificationMode,
  lastProjects,
  todayKey,
  todayWeekday,
  lateInDay,
}: {
  source: PeopleSource;
  extraPeople: PersonOption[];
  preselectId: string | null;
  templates: TemplateVM[];
  projects: { id: string; code: string; name: string }[];
  categories: { id: string; name: string; colour: string }[];
  projectRequired: boolean;
  verificationMode: "OFF" | "OPTIONAL" | "REQUIRED";
  lastProjects: Record<string, string>;
  todayKey: string;
  /** ISO weekday of today (1 = Monday), the default for weekly repeats. */
  todayWeekday: number;
  /** Past the usual end of day: default the due chip to Tomorrow. */
  lateInDay: boolean;
}) {
  const router = useRouter();
  const titleRef = React.useRef<HTMLInputElement>(null);
  const dueRef = React.useRef<HTMLDivElement>(null);
  const defaultChip: DueChip = lateInDay ? "TOMORROW" : "TODAY";

  const [title, setTitle] = React.useState("");
  const [people, setPeople] = React.useState<string[]>(preselectId ? [preselectId] : []);
  const [chip, setChip] = React.useState<DueChip>(defaultChip);
  const [date, setDate] = React.useState("");
  const [time, setTime] = React.useState("");
  const [priority, setPriority] = React.useState<"LOW" | "NORMAL" | "HIGH">("NORMAL");
  const [projectId, setProjectId] = React.useState("");
  const [projectTouched, setProjectTouched] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const [description, setDescription] = React.useState("");
  const [categoryId, setCategoryId] = React.useState("");
  const [checklist, setChecklist] = React.useState<string[]>([]);
  const [checkDraft, setCheckDraft] = React.useState("");
  const [checklistRequired, setChecklistRequired] = React.useState(false);
  const [files, setFiles] = React.useState<File[]>([]);
  const [proof, setProof] = React.useState(false);
  const [verify, setVerify] = React.useState(false);
  const [estimate, setEstimate] = React.useState("");
  const [freq, setFreq] = React.useState<Freq>("NONE");
  const [weekdays, setWeekdays] = React.useState<number[]>([todayWeekday]);
  const [monthDay, setMonthDay] = React.useState(Number(todayKey.slice(8, 10)));
  const [endDate, setEndDate] = React.useState("");
  const [templateId, setTemplateId] = React.useState<string | null>(null);
  const [saveTemplate, setSaveTemplate] = React.useState(false);
  const [templateName, setTemplateName] = React.useState("");
  const [warnings, setWarnings] = React.useState<AssignWarning[]>([]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  const [pickTemplate, setPickTemplate] = React.useState(false);

  const fileRef = React.useRef<HTMLInputElement>(null);

  // Project default: the last project used for this person (spec §7.1).
  const setPeopleAndProject = (ids: string[]) => {
    setPeople(ids);
    setWarnings([]);
    setErrors((e) => ({ ...e, assigneeIds: "" }));
    if (!projectTouched && ids.length === 1 && lastProjects[ids[0]] && projects.some((p) => p.id === lastProjects[ids[0]])) setProjectId(lastProjects[ids[0]]);
  };

  function reset() {
    setTitle("");
    setPeople([]);
    setChip(defaultChip);
    setDate("");
    setTime("");
    setPriority("NORMAL");
    setDescription("");
    setCategoryId("");
    setChecklist([]);
    setCheckDraft("");
    setChecklistRequired(false);
    setFiles([]);
    setProof(false);
    setVerify(false);
    setEstimate("");
    setFreq("NONE");
    setWeekdays([todayWeekday]);
    setEndDate("");
    setTemplateId(null);
    setSaveTemplate(false);
    setTemplateName("");
    setWarnings([]);
    setErrors({});
    setMore(false);
    if (!projectRequired) {
      setProjectId("");
      setProjectTouched(false);
    }
    requestAnimationFrame(() => titleRef.current?.focus());
  }

  function applyTemplate(t: TemplateVM) {
    setTemplateId(t.id);
    setTitle(t.title);
    setDescription(t.description ?? "");
    setPriority(t.priority);
    setCategoryId(t.categoryId ?? "");
    setChecklist(t.checklist.slice(0, 30));
    setProof(t.proofRequired);
    setVerify(t.verificationRequired);
    setEstimate(t.estimatedMinutes ? String(Math.round((t.estimatedMinutes / 60) * 100) / 100) : "");
    if (t.defaultProjectId && projects.some((p) => p.id === t.defaultProjectId)) {
      setProjectId(t.defaultProjectId);
      setProjectTouched(true);
    }
    if (t.defaultAssigneeIds.length) setPeople(t.defaultAssigneeIds);
    if (t.dayOffset === 0 && !t.time) setChip("TODAY");
    else if (t.dayOffset === 1 && !t.time) setChip("TOMORROW");
    else {
      setChip("PICK");
      setDate(addDaysKey(todayKey, Math.max(0, t.dayOffset)));
      setTime(t.time ?? "");
    }
    if (t.description || t.checklist.length || t.categoryId || t.proofRequired || t.estimatedMinutes) setMore(true);
    setWarnings([]);
    setErrors({});
    setPickTemplate(false);
    toast(`Filled from "${t.name}"`, { description: t.defaultAssigneeIds.length ? "Check the people and due date, then Assign." : "Pick who should do it, then Assign." });
  }

  async function addFiles(list: FileList | null) {
    if (!list?.length) return;
    const room = 10 - files.length;
    const picked: File[] = [];
    for (const f of Array.from(list).slice(0, room)) {
      const p = await prepareFile(f);
      if (p) picked.push(p);
    }
    setFiles((cur) => [...cur, ...picked]);
    if (fileRef.current) fileRef.current.value = "";
  }

  function addCheckItem() {
    const v = checkDraft.trim();
    if (!v) return;
    if (checklist.length >= 30) return toast.error("A checklist can have at most 30 items.");
    setChecklist((c) => [...c, v.slice(0, 200)]);
    setCheckDraft("");
  }

  const repeating = freq !== "NONE";
  const recurrenceLabel = repeating
    ? describeRecurrence({ frequency: freq, interval: 1, byWeekdays: freq === "WEEKLY" ? weekdays : [], byMonthDay: freq === "MONTHLY" ? monthDay : null })
    : null;

  async function submit(force = false) {
    const errs: Record<string, string> = {};
    if (title.trim().length < 3) errs.title = "Title needs 3 to 150 characters.";
    if (!people.length) errs.assigneeIds = "Pick at least one person.";
    if (chip === "PICK" && !date) errs.due = "Pick a due date.";
    if (projectRequired && !projectId) errs.projectId = "Pick a project or site.";
    if (freq === "WEEKLY" && !weekdays.length) errs.recurrence = "Pick at least one day.";
    if (saveTemplate && !templateName.trim() && !title.trim()) errs.template = "Name the template.";
    const est = estimate.trim() ? Number(estimate) : null;
    if (est !== null && (!Number.isFinite(est) || est < 0 || est > 200)) errs.estimatedMinutes = "Estimate can be 0 to 200 hours.";
    setErrors(errs);
    if (Object.keys(errs).length) {
      if (errs.title) titleRef.current?.focus();
      return;
    }
    const pendingItem = checkDraft.trim();
    const items = pendingItem ? [...checklist, pendingItem] : checklist;

    const input: CreateActionInput = {
      title: title.trim(),
      description: description.trim() || null,
      assigneeIds: people,
      due: { chip, ...(chip === "PICK" ? { date, ...(time ? { time } : {}) } : {}) },
      priority,
      projectId: projectId || null,
      categoryId: categoryId || null,
      estimatedMinutes: est === null ? null : Math.round(est * 60),
      checklist: items,
      checklistRequired: checklistRequired && items.length > 0,
      proofRequired: proof,
      verificationRequired: verificationMode === "OPTIONAL" ? verify : undefined,
      templateId,
      recurrence: repeating
        ? {
            frequency: freq as "DAILY" | "WEEKLY" | "MONTHLY",
            byWeekdays: freq === "WEEKLY" ? weekdays : undefined,
            byMonthDay: freq === "MONTHLY" ? monthDay : null,
            endDate: endDate || null,
          }
        : null,
      saveAsTemplate: saveTemplate ? { name: (templateName.trim() || title.trim()).slice(0, 80) } : null,
      force,
    };

    setSaving(true);
    const r = await createTasksAction(input);
    if (!r.ok) {
      setSaving(false);
      const fe = r.fieldErrors ?? {};
      const mapped = Object.fromEntries(Object.entries(fe).map(([k, v]) => [k, v[0]]));
      if (Object.keys(mapped).length) setErrors(mapped);
      else toast.error(r.error);
      return;
    }
    const res = r.data;
    if (!res.taskIds.length && res.warnings.length && !res.recurrenceRuleId) {
      setSaving(false);
      setWarnings(res.warnings);
      return;
    }

    // Reference files go on every copy that was created.
    let fileProblem = false;
    if (files.length && res.taskIds.length) {
      for (const f of files) {
        const u = await uploadToTasks(res.taskIds, f, { purpose: "REFERENCE" });
        if (!u.ok) {
          fileProblem = true;
          toast.error(`${f.name} wasn't attached: ${u.error}`);
        }
      }
    }
    setSaving(false);

    const names = people.map((id) => source.people.find((p) => p.id === id)?.name ?? extraPeople.find((p) => p.id === id)?.name).filter(Boolean) as string[];
    const who = names.length === 1 ? names[0] : `${people.length} people`;
    const soft = res.warnings.filter((w) => w.kind === "pending_leave");
    const softText = soft.length ? soft.map((w) => `Leave request pending for ${w.name} on ${formatShortDate(w.date)}`).join(". ") : undefined;

    if (res.recurrenceRuleId) {
      toast.success(`Repeating task set up for ${who}`, {
        description: `${recurrenceLabel}. ${res.taskIds.length ? "Today's copy is assigned." : "The first copy is created on the next scheduled day."}`,
        duration: 6000,
      });
    } else {
      const ids = res.taskIds;
      toast.success(`Assigned to ${who}`, {
        description: [ids.length > 1 ? `${ids.length} tasks created, one each.` : null, softText, fileProblem ? "Some files weren't attached." : null].filter(Boolean).join(" ") || undefined,
        duration: 6000,
        action: {
          label: "Undo",
          onClick: async () => {
            const u = await undoCreateAction(ids);
            if (u.ok) toast(`Undone. ${u.data === 1 ? "The task was" : `${u.data} tasks were`} removed.`);
            else toast.error(u.error);
          },
        },
      });
    }
    reset();
    router.refresh();
  }

  const hardWarnings = warnings.filter((w) => w.kind !== "pending_leave");
  const count = people.length;
  const extras = [
    description.trim() && "Details",
    checklist.length && `Checklist ${checklist.length}`,
    files.length && `${files.length} file${files.length === 1 ? "" : "s"}`,
    proof && "Photo proof",
    verify && verificationMode === "OPTIONAL" && "You'll check it",
    categoryId && categories.find((c) => c.id === categoryId)?.name,
    !projectRequired && projectId && projects.find((p) => p.id === projectId)?.name,
    recurrenceLabel,
  ].filter(Boolean) as string[];

  const submitLabel = repeating ? "Set up repeat" : count > 1 ? `Assign to ${count}` : "Assign";

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
        noValidate
        className="mx-auto w-full max-w-2xl"
      >
        <Card className="overflow-visible">
          <div className="flex flex-col gap-6 p-4 sm:p-6">
            {templates.length > 0 && (
              <div className="-mb-2 flex items-center justify-between gap-3">
                {templateId ? (
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-sm text-fg-muted">
                    <LayoutTemplate className="size-4 shrink-0" aria-hidden />
                    <span className="truncate">From {templates.find((t) => t.id === templateId)?.name}</span>
                    <button type="button" className="ml-1 text-primary hover:underline" onClick={() => setTemplateId(null)}>
                      Clear
                    </button>
                  </span>
                ) : (
                  <span className="text-sm text-fg-muted">Start blank or from a saved template.</span>
                )}
                <Button type="button" variant="tertiary" size="sm" onClick={() => setPickTemplate(true)} className="shrink-0">
                  <LayoutTemplate /> From template
                </Button>
              </div>
            )}

            <Field label="What needs doing?" htmlFor="assign-title" required error={errors.title}>
              <Input
                id="assign-title"
                ref={titleRef}
                autoFocus
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (errors.title) setErrors((x) => ({ ...x, title: "" }));
                }}
                maxLength={150}
                placeholder="e.g. Measurement sheet for Block C, 3rd floor"
                aria-invalid={!!errors.title}
                className="text-[16px] lg:text-[15px]"
              />
            </Field>

            <Field label={count > 1 ? `Who · ${count} people` : "Who"} required>
              <AssignPeople source={source} selected={people} onChange={setPeopleAndProject} error={errors.assigneeIds || undefined} extraKnown={extraPeople} />
            </Field>

            <div ref={dueRef} className="grid grid-cols-1 gap-6 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Field label="Due" error={errors.due} hint={chip === "TODAY" || chip === "TOMORROW" ? "By the end of each person's shift (6:30 pm if they have none)." : chip === "THIS_WEEK" ? "Last working day of this week, at shift end." : undefined}>
                <ChipRow label="Due">
                  {(
                    [
                      ["TODAY", "Today"],
                      ["TOMORROW", "Tomorrow"],
                      ["THIS_WEEK", "This week"],
                      ["PICK", "Pick date"],
                    ] as const
                  ).map(([k, l]) => (
                    <TaskChip
                      key={k}
                      selected={chip === k}
                      onClick={() => {
                        setChip(k);
                        setWarnings([]);
                        setErrors((x) => ({ ...x, due: "" }));
                      }}
                    >
                      {k === "PICK" && <CalendarDays className="size-4" aria-hidden />}
                      {k === "PICK" && chip === "PICK" && date ? formatShortDate(date) : l}
                    </TaskChip>
                  ))}
                </ChipRow>
                {chip === "PICK" && (
                  <div className="mt-2 grid max-w-sm grid-cols-2 gap-2">
                    <Input type="date" aria-label="Due date" min={todayKey} value={date} onChange={(e) => { setDate(e.target.value); setWarnings([]); }} />
                    <Input type="time" aria-label="Due time (optional)" value={time} onChange={(e) => setTime(e.target.value)} />
                  </div>
                )}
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
            </div>

            {projectRequired && (
              <ProjectField projects={projects} value={projectId} onChange={(v) => { setProjectId(v); setProjectTouched(true); }} error={errors.projectId} required />
            )}

            {hardWarnings.length > 0 && (
              <Callout
                tone="warning"
                icon={<TriangleAlert />}
                title={hardWarnings.length === 1 ? "This person may not be in that day" : `${hardWarnings.length} people may not be in that day`}
                action={
                  <>
                    <Button type="button" size="sm" onClick={() => submit(true)} disabled={saving}>
                      Assign anyway
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setWarnings([]);
                        setChip("PICK");
                        dueRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                      }}
                    >
                      Change date
                    </Button>
                  </>
                }
              >
                <ul className="mt-1 flex flex-col gap-1">
                  {hardWarnings.map((w) => (
                    <li key={`${w.employeeId}-${w.kind}`} className="flex flex-wrap items-center gap-x-2">
                      <span className="text-fg">
                        {w.name} {WARN_TEXT[w.kind]} on {formatShortDate(w.date)}.
                      </span>
                      <button
                        type="button"
                        className="text-sm font-medium text-primary hover:underline"
                        onClick={() => {
                          setPeople((p) => p.filter((x) => x !== w.employeeId));
                          setWarnings((list) => list.filter((x) => x.employeeId !== w.employeeId));
                        }}
                      >
                        {count > 1 ? "Leave out" : "Pick someone else"}
                      </button>
                    </li>
                  ))}
                </ul>
              </Callout>
            )}

            {/* Optional extras */}
            <div className="rounded-[10px] border border-border">
              <button
                type="button"
                onClick={() => setMore((m) => !m)}
                aria-expanded={more}
                className="flex min-h-12 w-full items-center justify-between gap-3 rounded-[10px] px-4 text-left hover:bg-subtle"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium">More options</span>
                  <span className="block truncate text-xs text-fg-muted">
                    {extras.length ? extras.join(" · ") : "Details, checklist, files, photo proof, repeat, template"}
                  </span>
                </span>
                <ChevronDown className={cn("size-5 shrink-0 text-fg-muted transition-transform", more && "rotate-180")} aria-hidden />
              </button>

              {more && (
                <div className="flex flex-col gap-6 border-t border-border px-4 py-5">
                  <Field label="Details" htmlFor="assign-desc" error={errors.description}>
                    <Textarea id="assign-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder="Drawing number, location, who to meet" />
                  </Field>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {!projectRequired && <ProjectField projects={projects} value={projectId} onChange={(v) => { setProjectId(v); setProjectTouched(true); }} error={errors.projectId} />}
                    {categories.length > 0 && (
                      <Field label="Category" htmlFor="assign-category">
                        <Select id="assign-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                          <option value="">None</option>
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                  </div>

                  {/* Checklist */}
                  <Field label={`Checklist${checklist.length ? ` · ${checklist.length}` : ""}`} error={errors.checklist}>
                    {checklist.length > 0 && (
                      <ol className="mb-2 divide-y divide-border rounded-[10px] border border-border">
                        {checklist.map((c, i) => (
                          <li key={`${i}-${c}`} className="flex min-h-11 items-center gap-2 pr-1 pl-3 text-sm">
                            <ListChecks className="size-4 shrink-0 text-fg-muted" aria-hidden />
                            <span className="min-w-0 flex-1 break-words">{c}</span>
                            <button type="button" onClick={() => setChecklist((l) => l.filter((_, j) => j !== i))} aria-label={`Remove ${c}`} className="flex size-9 items-center justify-center rounded-md text-fg-muted hover:bg-subtle hover:text-danger">
                              <Trash2 className="size-4" />
                            </button>
                          </li>
                        ))}
                      </ol>
                    )}
                    <div className="flex gap-2">
                      <Input
                        value={checkDraft}
                        onChange={(e) => setCheckDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addCheckItem();
                          }
                        }}
                        placeholder={checklist.length ? "Another item" : "e.g. Check column alignment"}
                        maxLength={200}
                        aria-label="Checklist item"
                      />
                      <Button type="button" variant="secondary" onClick={addCheckItem} disabled={!checkDraft.trim()} className="shrink-0">
                        <Plus /> Add
                      </Button>
                    </div>
                    {checklist.length > 0 && <Checkbox label="Every item must be ticked before Done" checked={checklistRequired} onChange={(e) => setChecklistRequired(e.target.checked)} />}
                  </Field>

                  {/* Files */}
                  <Field label="Files" hint={repeating ? "Files can't be added to a repeating task yet." : "Drawings, BOQ, photos. Up to 10 files; photos are shrunk automatically."}>
                    {files.length > 0 && (
                      <ul className="mb-2 divide-y divide-border rounded-[10px] border border-border">
                        {files.map((f, i) => (
                          <li key={`${i}-${f.name}`} className="flex min-h-12 items-center gap-3 pr-1 pl-3 text-sm">
                            <FileText className="size-4 shrink-0 text-fg-muted" aria-hidden />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate">{f.name}</span>
                              <span className="block text-xs text-fg-muted tnum">{fileSize(f.size)}</span>
                            </span>
                            <button type="button" onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="flex size-9 items-center justify-center rounded-md text-fg-muted hover:bg-subtle hover:text-danger">
                              <X className="size-4" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <input ref={fileRef} type="file" multiple accept="image/*,application/pdf,.xls,.xlsx,.doc,.docx,.dwg" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => addFiles(e.target.files)} />
                    <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()} disabled={repeating || files.length >= 10} className="self-start">
                      <Paperclip /> Attach files
                    </Button>
                  </Field>

                  {/* Checks */}
                  <div className="flex flex-col gap-1">
                    <span className="text-[13px] font-medium">When it&apos;s done</span>
                    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5 text-sm">
                      <input type="checkbox" checked={proof} onChange={(e) => setProof(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--primary-600)]" />
                      <span>
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <Camera className="size-4 text-fg-muted" aria-hidden /> Photo proof needed
                        </span>
                        <span className="block text-xs text-fg-muted">They add a photo (with time and location) before marking it done.</span>
                      </span>
                    </label>
                    {verificationMode === "OPTIONAL" && (
                      <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5 text-sm">
                        <input type="checkbox" checked={verify} onChange={(e) => setVerify(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-[var(--primary-600)]" />
                        <span>
                          <span className="inline-flex items-center gap-1.5 font-medium">
                            <ShieldCheck className="size-4 text-fg-muted" aria-hidden /> I&apos;ll check it
                          </span>
                          <span className="block text-xs text-fg-muted">Done tasks wait for your Verify before they count as checked.</span>
                        </span>
                      </label>
                    )}
                    {verificationMode === "REQUIRED" && (
                      <p className="flex items-center gap-1.5 py-1.5 text-xs text-fg-muted">
                        <ShieldCheck className="size-4" aria-hidden /> Your company checks every done task before it counts.
                      </p>
                    )}
                  </div>

                  <Field label="Estimated hours" htmlFor="assign-est" error={errors.estimatedMinutes} hint="Optional. Used for the “Log time?” prompt.">
                    <Input id="assign-est" inputMode="decimal" value={estimate} onChange={(e) => setEstimate(e.target.value)} placeholder="e.g. 2.5" className="max-w-40" />
                  </Field>

                  {/* Repeat */}
                  <Field label="Repeat" error={errors.recurrence}>
                    <ChipRow label="Repeat">
                      {(
                        [
                          ["NONE", "Doesn't repeat"],
                          ["DAILY", "Daily"],
                          ["WEEKLY", "Weekly"],
                          ["MONTHLY", "Monthly"],
                        ] as const
                      ).map(([k, l]) => (
                        <TaskChip key={k} selected={freq === k} onClick={() => setFreq(k)}>
                          {k !== "NONE" && <Repeat className="size-4" aria-hidden />}
                          {l}
                        </TaskChip>
                      ))}
                    </ChipRow>
                    {freq === "WEEKLY" && (
                      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Days of the week">
                        {WEEKDAYS.map((d, i) => {
                          const iso = i + 1;
                          const on = weekdays.includes(iso);
                          return (
                            <button
                              key={d}
                              type="button"
                              aria-pressed={on}
                              onClick={() => setWeekdays((w) => (on ? w.filter((x) => x !== iso) : [...w, iso].sort()))}
                              className={cn(
                                "flex size-11 items-center justify-center rounded-full border text-sm font-medium transition-colors lg:size-10",
                                on ? "border-primary bg-primary text-white" : "border-border bg-surface hover:bg-subtle",
                              )}
                            >
                              {d.slice(0, 2)}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {freq === "MONTHLY" && (
                      <div className="mt-2 flex items-center gap-2 text-sm">
                        <span>On day</span>
                        <Select aria-label="Day of the month" value={monthDay} onChange={(e) => setMonthDay(Number(e.target.value))} className="w-24">
                          {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </Select>
                        <span className="text-fg-muted">of each month</span>
                      </div>
                    )}
                    {repeating && (
                      <div className="mt-3 flex flex-col gap-1.5">
                        <p className="text-xs text-fg-muted">
                          {recurrenceLabel}, due at the time picked above. A new copy is created each morning; week offs and holidays are skipped.
                        </p>
                        <div className="flex items-center gap-2 text-sm">
                          <label htmlFor="assign-end" className="shrink-0">
                            Ends
                          </label>
                          <Input id="assign-end" type="date" min={todayKey} value={endDate} onChange={(e) => setEndDate(e.target.value)} className="max-w-44" />
                          {!endDate && <span className="text-xs text-fg-muted">Never</span>}
                        </div>
                      </div>
                    )}
                  </Field>

                  {/* Save as template */}
                  <div className="flex flex-col gap-2">
                    <Checkbox label="Save as a template for next time" checked={saveTemplate} onChange={(e) => setSaveTemplate(e.target.checked)} />
                    {saveTemplate && (
                      <Field label="Template name" htmlFor="assign-tpl" error={errors.template}>
                        <Input id="assign-tpl" value={templateName} onChange={(e) => setTemplateName(e.target.value)} maxLength={80} placeholder={title.trim() || "e.g. Daily site report"} />
                      </Field>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Submit: sticky above the tab bar on phones, in the card on desktop */}
          <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 -mx-px rounded-b-[12px] border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:px-6 lg:static lg:bg-surface">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate text-sm text-fg-muted">
                {count === 0 ? "Pick who should do it" : repeating ? `Repeats for ${count === 1 ? "1 person" : `${count} people`}` : count === 1 ? "Creates 1 task" : `Creates ${count} tasks, one each`}
              </p>
              <Button type="submit" disabled={saving} className="min-w-36 shrink-0">
                {saving ? <Loader2 className="animate-spin" /> : <Send />}
                {saving ? "Assigning…" : submitLabel}
              </Button>
            </div>
          </div>
        </Card>
      </form>

      <Sheet open={pickTemplate} onOpenChange={setPickTemplate}>
        {pickTemplate && (
          <SheetContent title="From template" description="Fills the form. You can change anything before you assign.">
            <ul className="flex flex-col gap-2">
              {templates.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => applyTemplate(t)} className="flex w-full flex-col gap-1 rounded-[10px] border border-border px-4 py-3 text-left hover:border-primary hover:bg-primary-soft/40">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{t.name}</span>
                      <span className="shrink-0 text-xs text-fg-muted">{t.scope === "COMPANY" ? "Company" : t.scope === "DEPARTMENT" ? "Department" : "Mine"}</span>
                    </span>
                    {t.name !== t.title && <span className="truncate text-sm text-fg-muted">{t.title}</span>}
                    <span className="flex flex-wrap gap-x-3 text-xs text-fg-muted">
                      {t.checklist.length > 0 && <span>Checklist {t.checklist.length}</span>}
                      {t.proofRequired && <span>Photo proof</span>}
                      {t.defaultAssigneeIds.length > 0 && <span>{t.defaultAssigneeIds.length === 1 ? "1 person" : `${t.defaultAssigneeIds.length} people`}</span>}
                      {t.useCount > 0 && <span>Used {t.useCount}×</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </SheetContent>
        )}
      </Sheet>
    </>
  );
}

function ProjectField({ projects, value, onChange, error, required }: { projects: { id: string; code: string; name: string }[]; value: string; onChange: (v: string) => void; error?: string; required?: boolean }) {
  return (
    <Field label="Project or site" htmlFor="assign-project" error={error} required={required}>
      <Select id="assign-project" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error}>
        <option value="">{required ? "Pick a project" : "None"}</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.code})
          </option>
        ))}
      </Select>
    </Field>
  );
}
