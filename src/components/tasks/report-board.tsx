"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, CalendarPlus, CheckCheck, ChevronRight, ClipboardList, ListChecks, Network, Plus, Repeat2, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import type { BoardTask, PersonView, TaskBucket } from "@/lib/services/tasks/ui-report";
import { BarLegend, Pct, PriorityTag, StackedBar, TaskStatusPill, dueText } from "./shared";
import { PersonBadges, buildHref, plural, type QueryRecord } from "./report-shared";
import { carryForwardAction, extendDueAction, verifyTasksAction } from "@/app/(app)/tasks/report/actions";

type View = "person" | "status";

type Props = {
  path: string;
  query: QueryRecord;
  view: View | "auto";
  people: PersonView[];
  tasks: BoardTask[];
  statusFilter?: string;
  statusLabel?: string;
  readOnly: boolean;
  /** False when this login can't open a task (the auditor): titles show without links. */
  taskLinks?: boolean;
  canAssign: boolean;
  /** "Assign task" link for a person (null = hide). */
  assignHref: string | null;
  /** Link to a sub-manager's board; `{id}` is replaced. */
  drillHref: string;
  nowIso: string;
  today: string;
};

const COLUMNS: { key: TaskBucket; label: string; dot: string }[] = [
  { key: "todo", label: "To do", dot: "bg-muted" },
  { key: "in_progress", label: "In progress", dot: "bg-info" },
  { key: "blocked", label: "Blocked", dot: "bg-warning" },
  { key: "done", label: "Done · to check", dot: "bg-success" },
];

const COLUMN_LIMIT = 40;

export function ReportBoard(props: Props) {
  const { people, tasks, readOnly } = props;
  const router = useRouter();
  const now = React.useMemo(() => new Date(props.nowIso), [props.nowIso]);
  const [view, setView] = React.useState<View | "auto">(props.view);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [personId, setPersonId] = React.useState<string | null>(null);

  // Follow the server's view and drop selections that are no longer on the
  // board after a refresh (adjusting state while rendering, not in an effect).
  const [seenView, setSeenView] = React.useState(props.view);
  if (seenView !== props.view) {
    setSeenView(props.view);
    setView(props.view);
  }
  const [seenTasks, setSeenTasks] = React.useState(tasks);
  if (seenTasks !== tasks) {
    setSeenTasks(tasks);
    setSelected((s) => {
      const ids = new Set(tasks.map((t) => t.id));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }

  const byPerson = React.useMemo(() => {
    const m = new Map<string, BoardTask[]>();
    for (const t of tasks) m.set(t.assigneeId, [...(m.get(t.assigneeId) ?? []), t]);
    return m;
  }, [tasks]);

  const choose = (v: View) => {
    setView(v);
    window.history.replaceState(null, "", buildHref(props.path, props.query, { view: v }));
  };

  const toggle = (id: string, on?: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on ?? !n.has(id)) n.add(id);
      else n.delete(id);
      return n;
    });
  const setMany = (ids: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });

  const selectedTasks = tasks.filter((t) => selected.has(t.id));
  const person = personId ? people.find((p) => p.id === personId) ?? null : null;
  const segItems = [
    { key: "person", label: "By person", onSelect: () => choose("person") },
    { key: "status", label: "By status", onSelect: () => choose("status") },
  ];

  const shared = { selected, toggle, setMany, readOnly, now, taskLinks: props.taskLinks ?? true };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {view === "auto" ? (
          <>
            <Segmented label="Board view" value="person" items={segItems} className="lg:hidden" />
            <Segmented label="Board view" value="status" items={segItems} className="hidden lg:inline-flex" />
          </>
        ) : (
          <Segmented label="Board view" value={view} items={segItems} />
        )}
        <BarLegend className={cn(view === "status" && "hidden", view === "auto" && "lg:hidden")} />
      </div>

      {props.statusFilter && (
        <p className="text-sm text-fg-muted">
          Showing <span className="font-medium text-fg">{props.statusLabel?.toLowerCase()}</span> tasks only.{" "}
          <Link href={buildHref(props.path, props.query, { status: null })} scroll={false} className="font-medium text-primary hover:underline">
            Show all
          </Link>
        </p>
      )}

      <div className={cn(view === "status" && "hidden", view === "auto" && "lg:hidden")}>
        <PersonList people={people} byPerson={byPerson} statusFilter={props.statusFilter} statusLabel={props.statusLabel} onOpen={setPersonId} />
      </div>
      <div className={cn(view === "person" && "hidden", view === "auto" && "hidden lg:block")}>
        {tasks.length === 0 ? (
          <Card>
            <EmptyState icon={ClipboardList} title={props.statusFilter ? `No ${props.statusLabel?.toLowerCase()} tasks in this period.` : "No tasks were due in this period."} />
          </Card>
        ) : (
          <StatusColumns tasks={tasks} {...shared} />
        )}
      </div>

      <Sheet open={!!person} onOpenChange={(o) => !o && setPersonId(null)}>
        {person && (
          <SheetContent
            title={person.name}
            description={[person.designation, person.code].filter(Boolean).join(" · ") || undefined}
            footer={
              selectedTasks.length > 0 ? (
                <BulkActions tasks={selectedTasks} today={props.today} onDone={() => { setSelected(new Set()); router.refresh(); }} onClear={() => setSelected(new Set())} inline />
              ) : props.canAssign && props.assignHref ? (
                <Button asChild className="w-full">
                  <Link href={`${props.assignHref}${props.assignHref.includes("?") ? "&" : "?"}to=${person.id}`}>
                    <Plus /> Assign task to {person.name.split(" ")[0]}
                  </Link>
                </Button>
              ) : undefined
            }
          >
            <PersonDetail person={person} tasks={byPerson.get(person.id) ?? []} drillHref={person.isManager ? props.drillHref.replace("{id}", person.id) : null} {...shared} />
          </SheetContent>
        )}
      </Sheet>

      {!person && selectedTasks.length > 0 && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 px-3 lg:bottom-6 lg:left-64 lg:px-6">
          <div className="pointer-events-auto mx-auto max-w-3xl rounded-[14px] border border-border bg-surface p-2.5 shadow-xl">
            <BulkActions tasks={selectedTasks} today={props.today} onDone={() => { setSelected(new Set()); router.refresh(); }} onClear={() => setSelected(new Set())} />
          </div>
        </div>
      )}
    </div>
  );
}

// ─── By person ───────────────────────────────────────────────────────────

function PersonList({ people, byPerson, statusFilter, statusLabel, onOpen }: { people: PersonView[]; byPerson: Map<string, BoardTask[]>; statusFilter?: string; statusLabel?: string; onOpen: (id: string) => void }) {
  const list = statusFilter ? people.filter((p) => (byPerson.get(p.id)?.length ?? 0) > 0) : people;
  if (!list.length) {
    return (
      <Card>
        <EmptyState icon={CheckCheck} title={statusFilter ? `No one has ${statusLabel?.toLowerCase()} tasks in this period.` : "No one in this view."} />
      </Card>
    );
  }
  return (
    <Card className="overflow-hidden">
      <div className="hidden grid-cols-[minmax(200px,1.3fr)_minmax(180px,2fr)_repeat(4,76px)_20px] items-center gap-4 border-b border-border bg-app/60 px-4 py-2 text-[13px] font-medium text-fg-muted lg:grid">
        <span>Person</span>
        <span>Progress</span>
        <span className="text-right">Done</span>
        <span className="text-right">Pending</span>
        <span className="text-right">Overdue</span>
        <span className="text-right">On time</span>
        <span />
      </div>
      <ul className="divide-y divide-border">
        {list.map((p) => {
          const m = p.metrics;
          const matching = statusFilter ? byPerson.get(p.id)?.length ?? 0 : null;
          return (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onOpen(p.id)}
                className={cn(
                  "group grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 text-left transition-colors hover:bg-subtle/60 focus-visible:bg-subtle focus-visible:outline-none lg:grid-cols-[minmax(200px,1.3fr)_minmax(180px,2fr)_repeat(4,76px)_20px] lg:gap-4",
                  m.overdue > 0 && "shadow-[inset_3px_0_0_var(--color-danger)]",
                )}
                aria-label={`${p.name}: ${m.done} done, ${m.pending} pending, ${m.overdue} overdue. Open tasks`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <Avatar name={p.name} src={p.photoUrl} size={36} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium">{p.name}</span>
                      {p.isManager && (
                        <StatusPill tone="primary" className="text-xs">
                          Has a team
                        </StatusPill>
                      )}
                      <PersonBadges badges={p.badges} />
                    </span>
                    <span className="block truncate text-xs text-fg-muted">
                      {matching !== null ? `${plural(matching, `${statusLabel?.toLowerCase()} task`)} · ` : ""}
                      {p.designation ?? p.code}
                    </span>
                  </span>
                </span>
                <ChevronRight className="size-5 text-fg-muted lg:hidden" aria-hidden />

                <span className="col-span-2 flex flex-col gap-1 lg:col-span-1">
                  <StackedBar counts={p.bar} />
                  <span className="text-xs text-fg-muted">
                    {m.assigned === 0 && m.pending === 0 ? "Nothing due" : `${m.done} of ${m.assigned} due done${m.upcoming ? ` · ${m.upcoming} upcoming` : ""}`}
                  </span>
                </span>

                <span className="col-span-2 flex flex-wrap gap-1.5 lg:hidden">
                  <MiniStat label="Done" value={m.done} tone="success" />
                  <MiniStat label="Pending" value={m.pending} tone="neutral" />
                  <MiniStat label="Overdue" value={m.overdue} tone={m.overdue ? "danger" : "neutral"} />
                  <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-xs text-fg-muted">
                    On time <Pct value={m.onTimePct} className="font-semibold text-fg" />
                  </span>
                </span>

                <span className="tnum hidden text-right lg:block">{m.done}</span>
                <span className="tnum hidden text-right lg:block">{m.pending}</span>
                <span className={cn("tnum hidden text-right lg:block", m.overdue ? "font-semibold text-danger" : "text-fg-muted")}>{m.overdue}</span>
                <span className="hidden text-right lg:block">
                  <Pct value={m.onTimePct} />
                </span>
                <ChevronRight className="hidden size-4 text-fg-muted transition-transform group-hover:translate-x-0.5 lg:block" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: number; tone: "success" | "neutral" | "danger" }) {
  return (
    <StatusPill tone={tone === "neutral" ? "neutral" : tone} className="text-xs">
      {label} <span className="tnum font-semibold">{value}</span>
    </StatusPill>
  );
}

type Shared = {
  selected: Set<string>;
  toggle: (id: string, on?: boolean) => void;
  setMany: (ids: string[], on: boolean) => void;
  readOnly: boolean;
  now: Date;
  taskLinks: boolean;
};

function PersonDetail({ person, tasks, drillHref, ...shared }: { person: PersonView; tasks: BoardTask[]; drillHref: string | null } & Shared) {
  const m = person.metrics;
  const overdue = tasks.filter((t) => t.overdue);
  const open = tasks.filter((t) => !t.overdue && t.bucket !== "done");
  const done = tasks.filter((t) => t.bucket === "done");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <PersonBadges badges={person.badges} />
      </div>
      <dl className="grid grid-cols-4 gap-2 rounded-[10px] border border-border p-3 text-center">
        <Stat label="Due" value={m.assigned} />
        <Stat label="Done" value={m.done} />
        <Stat label="Pending" value={m.pending} />
        <Stat label="Overdue" value={m.overdue} danger={m.overdue > 0} />
      </dl>
      <div className="flex flex-col gap-1">
        <StackedBar counts={person.bar} />
        <div className="flex justify-between text-xs text-fg-muted">
          <span>
            On time <Pct value={m.onTimePct} className="font-medium text-fg" />
          </span>
          <span>
            Completion <Pct value={m.completionPct} className="font-medium text-fg" />
          </span>
        </div>
      </div>
      {drillHref && (
        <Button asChild variant="secondary" size="sm" className="self-start">
          <Link href={drillHref}>
            <Network /> See {person.name.split(" ")[0]}&apos;s team
          </Link>
        </Button>
      )}
      {tasks.length === 0 ? (
        <EmptyState icon={ClipboardList} title="No tasks for this person in this view." className="py-8" />
      ) : (
        <>
          <TaskGroup title="Overdue" tasks={overdue} tone="danger" {...shared} />
          <TaskGroup title="Pending" tasks={open} {...shared} />
          <TaskGroup title="Done" tasks={done} {...shared} />
        </>
      )}
    </div>
  );
}

function Stat({ label, value, danger }: { label: string; value: number; danger?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className={cn("tnum text-lg font-semibold", danger && "text-danger")}>{value}</dd>
    </div>
  );
}

function TaskGroup({ title, tasks, tone, ...shared }: { title: string; tasks: BoardTask[]; tone?: "danger" } & Shared) {
  if (!tasks.length) return null;
  const actionable = tasks.filter((t) => isActionable(t)).map((t) => t.id);
  const allOn = actionable.length > 0 && actionable.every((id) => shared.selected.has(id));
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h3 className={cn("text-sm font-semibold", tone === "danger" && "text-danger")}>
          {title} <span className="tnum font-normal text-fg-muted">{tasks.length}</span>
        </h3>
        {!shared.readOnly && actionable.length > 1 && (
          <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => shared.setMany(actionable, !allOn)}>
            {allOn ? "Clear" : "Select all"}
          </button>
        )}
      </div>
      <ul className="flex flex-col gap-2">
        {tasks.map((t) => (
          <li key={t.id}>
            <TaskCard task={t} showPerson={false} {...shared} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// ─── By status ───────────────────────────────────────────────────────────

function StatusColumns({ tasks, ...shared }: { tasks: BoardTask[] } & Shared) {
  const [expanded, setExpanded] = React.useState<Set<TaskBucket>>(new Set());
  return (
    <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0">
      {COLUMNS.map((c) => {
        let list = tasks.filter((t) => t.bucket === c.key);
        if (c.key === "done") list = [...list.filter((t) => t.awaiting), ...list.filter((t) => !t.awaiting)];
        const shown = expanded.has(c.key) ? list : list.slice(0, COLUMN_LIMIT);
        const actionable = list.filter(isActionable).map((t) => t.id);
        const allOn = actionable.length > 0 && actionable.every((id) => shared.selected.has(id));
        const overdue = list.filter((t) => t.overdue).length;
        return (
          <section key={c.key} aria-label={c.label} className="flex w-[86%] max-w-[340px] shrink-0 snap-start flex-col rounded-[10px] border border-border bg-app/70 sm:w-[300px] lg:w-auto lg:max-w-none">
            <header className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <span aria-hidden className={cn("size-2 rounded-full", c.dot)} />
                {c.key === "done" ? "Done" : c.label}
                <span className="tnum rounded-full bg-surface px-2 text-xs font-medium text-fg-muted">{list.length}</span>
              </h3>
              <span className="flex items-center gap-2">
                {overdue > 0 && <span className="tnum text-xs font-medium text-danger">{overdue} overdue</span>}
                {!shared.readOnly && actionable.length > 1 && (
                  <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => shared.setMany(actionable, !allOn)}>
                    {allOn ? "Clear" : "Select all"}
                  </button>
                )}
              </span>
            </header>
            {c.key === "done" && list.some((t) => t.awaiting) && <p className="px-3 pb-2 text-xs text-fg-muted">Tasks waiting for your check are at the top.</p>}
            <ul className="flex flex-1 flex-col gap-2 px-2 pb-2">
              {list.length === 0 ? (
                <li className="rounded-[10px] border border-dashed border-border px-3 py-6 text-center text-xs text-fg-muted">Nothing here</li>
              ) : (
                shown.map((t) => (
                  <li key={t.id}>
                    <TaskCard task={t} showPerson {...shared} />
                  </li>
                ))
              )}
            </ul>
            {list.length > shown.length && (
              <button type="button" onClick={() => setExpanded((s) => new Set(s).add(c.key))} className="mx-2 mb-2 h-10 rounded-[6px] text-sm font-medium text-primary hover:bg-primary-soft">
                Show {list.length - shown.length} more
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

const isActionable = (t: BoardTask) => t.bucket !== "done" || t.status === "DONE";

function TaskCard({ task: t, showPerson, selected, toggle, readOnly, now, taskLinks }: { task: BoardTask; showPerson: boolean } & Shared) {
  const checked = selected.has(t.id);
  const canSelect = !readOnly && isActionable(t);
  const due = t.bucket === "done" ? (t.doneAt ? `Done ${dueText(t.doneAt, "DONE", now).replace(/^Due /, "")}` : "Done") : dueText(t.dueAt, t.status, now);
  return (
    <div
      className={cn(
        "relative flex gap-2.5 rounded-[10px] border bg-surface p-3 transition-colors",
        t.overdue ? "border-border border-l-[3px] border-l-danger" : "border-border",
        checked && "border-primary bg-primary-soft/40 ring-1 ring-primary/30",
      )}
    >
      {canSelect && (
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => toggle(t.id, e.target.checked)}
          aria-label={`Select ${t.title}`}
          className="relative z-10 mt-0.5 size-[18px] shrink-0 rounded border-border accent-[var(--primary-600)]"
        />
      )}
      <div className="min-w-0 flex-1">
        {taskLinks ? (
          <Link href={`/tasks/${t.id}`} className="line-clamp-2 text-sm font-medium break-words text-fg after:absolute after:inset-0 after:content-[''] hover:text-primary">
            {t.title}
          </Link>
        ) : (
          <span className="line-clamp-2 text-sm font-medium break-words text-fg">{t.title}</span>
        )}
        {showPerson && (
          <div className="mt-1.5 flex items-center gap-1.5 text-xs text-fg-muted">
            <Avatar name={t.assigneeName} src={t.assigneePhoto} size={18} />
            <span className="truncate">{t.assigneeName}</span>
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className={cn("tnum", t.overdue ? "font-medium text-danger" : "text-fg-muted")}>{due}</span>
          {(t.overdue || t.awaiting || (!showPerson && t.bucket !== "todo")) && <TaskStatusPill status={t.status} dueAt={t.dueAt} now={now} verificationRequired={t.awaiting} className="text-xs" />}
          {t.late && <StatusPill tone="warning" className="text-xs">{t.late}</StatusPill>}
          <PriorityTag priority={t.priority} />
        </div>
        {(t.blockedReason || t.carryForwardCount > 0 || t.reopenCount > 0 || t.project || t.checklist) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
            {t.blockedReason && (
              <span className="text-warning">
                {t.blockedReason}
                {t.blockedHours !== null && t.blockedHours > 0 ? ` · ${t.blockedHours < 48 ? `${t.blockedHours}h` : `${Math.floor(t.blockedHours / 24)} days`}` : ""}
              </span>
            )}
            {t.carryForwardCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="size-3" aria-hidden />
                Carried {t.carryForwardCount}×
              </span>
            )}
            {t.reopenCount > 0 && (
              <span className="inline-flex items-center gap-1">
                <Repeat2 className="size-3" aria-hidden />
                Reopened
              </span>
            )}
            {t.checklist && (
              <span className="tnum inline-flex items-center gap-1">
                <ListChecks className="size-3" aria-hidden />
                {t.checklist.done}/{t.checklist.total}
              </span>
            )}
            {t.project && <span className="truncate">{t.project}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Bulk actions ────────────────────────────────────────────────────────

export function BulkActions({ tasks, today, onDone, onClear, inline }: { tasks: BoardTask[]; today: string; onDone: () => void; onClear: () => void; inline?: boolean }) {
  const [pending, start] = React.useTransition();
  const [extendOpen, setExtendOpen] = React.useState(false);
  const [carryOpen, setCarryOpen] = React.useState(false);
  const verifyIds = tasks.filter((t) => t.status === "DONE").map((t) => t.id);
  const openIds = tasks.filter((t) => t.bucket !== "done").map((t) => t.id);

  const handle = (r: { ok: boolean; message?: string; error?: string }) => {
    if (r.ok) {
      toast.success(r.message ?? "Saved.");
      onDone();
    } else toast.error(r.error ?? "Couldn't save that.");
  };
  const exec = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      try {
        handle(await fn());
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });

  return (
    <div className={cn("flex flex-wrap items-center gap-2", inline && "flex-col items-stretch")}>
      <div className="flex items-center justify-between gap-2 sm:mr-auto">
        <span className="text-sm font-medium">
          <span className="tnum">{tasks.length}</span> selected
        </span>
        <button type="button" onClick={onClear} className="inline-flex h-9 items-center gap-1 rounded-md px-2 text-sm text-fg-muted hover:bg-subtle hover:text-fg" aria-label="Clear selection">
          <X className="size-4" /> {inline ? "Clear" : ""}
        </button>
      </div>
      <div className={cn("grid gap-2", inline ? "grid-cols-1" : "grid-cols-3 sm:flex")}>
        {verifyIds.length > 0 && (
          <Button variant="secondary" size="sm" className="h-10" disabled={pending} onClick={() => exec(() => verifyTasksAction({ ids: verifyIds }))}>
            <CheckCheck /> Verify <span className="tnum">{verifyIds.length}</span>
          </Button>
        )}
        {openIds.length > 0 && (
          <>
            <Button size="sm" className="h-10" disabled={pending} onClick={() => setCarryOpen(true)}>
              <CalendarClock /> Carry forward <span className="tnum">{openIds.length}</span>
            </Button>
            <Button variant="secondary" size="sm" className="h-10" disabled={pending} onClick={() => setExtendOpen(true)}>
              <CalendarPlus /> Extend due
            </Button>
          </>
        )}
      </div>
      <ConfirmDialog
        open={carryOpen}
        onOpenChange={setCarryOpen}
        title={`Carry forward ${plural(openIds.length, "task")}?`}
        description="Each task moves to its person's next working day at the same time. The original due date is kept, so on-time % stays honest. Each person gets one notification."
        confirmLabel={`Carry forward ${openIds.length}`}
        onConfirm={async () => {
          try {
            const r = await carryForwardAction({ ids: openIds });
            setCarryOpen(false);
            handle(r);
          } catch {
            toast.error("Couldn't save. Check your connection and try again.");
          }
        }}
      />
      <ExtendDueSheet
        open={extendOpen}
        onOpenChange={setExtendOpen}
        count={openIds.length}
        today={today}
        pending={pending}
        onSubmit={(date, time) =>
          exec(async () => {
            const r = await extendDueAction({ ids: openIds, date, time: time || null });
            if (r.ok) setExtendOpen(false);
            return r;
          })
        }
      />
    </div>
  );
}

function nextDay(key: string) {
  return new Date(Date.parse(`${key}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
}

export function ExtendDueSheet({ open, onOpenChange, count, today, pending, onSubmit }: { open: boolean; onOpenChange: (o: boolean) => void; count: number; today: string; pending: boolean; onSubmit: (date: string, time: string) => void }) {
  const [date, setDate] = React.useState(nextDay(today));
  const [time, setTime] = React.useState("");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title={`Extend due date${count > 1 ? ` for ${count} tasks` : ""}`}
        description="The original due date is kept for on-time %. The person is told about the new date."
        footer={
          <Button className="w-full" disabled={pending || !date} onClick={() => onSubmit(date, time)}>
            {pending ? "Saving…" : "Set new due date"}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label="New due date" htmlFor="extend-date" required>
            <Input id="extend-date" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 7].map((n) => {
              const k = new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
              return (
                <button key={n} type="button" onClick={() => setDate(k)} className={cn("h-9 rounded-full border px-3 text-sm", date === k ? "border-primary bg-primary-soft text-primary" : "border-border text-fg-muted hover:text-fg")}>
                  {n === 1 ? "Tomorrow" : n === 7 ? "In a week" : `In ${n} days`}
                </button>
              );
            })}
          </div>
          <Field label="Time (optional)" htmlFor="extend-time" hint="Leave empty to keep each task's current due time (IST).">
            <Input id="extend-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}
