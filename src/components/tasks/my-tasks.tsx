"use client";

// Employee "My tasks" (spec §7.5 A–E, ui-guide §7.6): New · Today · Upcoming ·
// Done, overdue first with a red left border, one-tap Start / Done, Blocked
// with a reason, Done sheet when proof or the checklist is required.
import * as React from "react";
import Link from "next/link";
import {
  Ban,
  CalendarClock,
  Camera,
  Check,
  CheckCheck,
  ChevronRight,
  CircleDashed,
  Inbox,
  ListChecks,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  Sparkles,
  Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { StatusPill } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { BLOCKED_REASONS, formatMinutes, istDateKey, isOverdue, type BlockedReasonKey } from "@/lib/services/tasks/core";
import { changeStatusAction, markSeenAction } from "@/app/(app)/tasks/actions";
import { PriorityTag, TaskStatusPill, dueText } from "./shared";
import { canUndoDone, doneLateText, weekdayLabel, type TaskRowVM } from "./task-model";
import { BlockedSheet, DoneSheet, LogTimeSheet, showDoneToast } from "./task-status-sheets";

export type MyTabKey = "new" | "today" | "upcoming" | "done";

export function MyTasks({
  lists,
  nowIso,
  initialTab,
  timesheetsOn,
  cameraOnly,
  onAddTask,
}: {
  lists: Record<MyTabKey, TaskRowVM[]>;
  nowIso: string;
  initialTab: MyTabKey;
  timesheetsOn: boolean;
  cameraOnly: boolean;
  onAddTask?: React.ReactNode;
}) {
  const [tab, setTab] = React.useState<MyTabKey>(initialTab);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [doneTask, setDoneTask] = React.useState<TaskRowVM | null>(null);
  const [blockTask, setBlockTask] = React.useState<TaskRowVM | null>(null);
  const [logTask, setLogTask] = React.useState<TaskRowVM | null>(null);
  const now = React.useMemo(() => new Date(nowIso), [nowIso]);
  const todayKey = istDateKey(now);

  // Keep the chosen tab in the address so a refresh or back returns to it.
  const pick = (k: MyTabKey) => {
    setTab(k);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", k);
    window.history.replaceState(null, "", url.toString());
  };

  const total = lists.new.length + lists.today.length + lists.upcoming.length + lists.done.length;

  async function quick(t: TaskRowVM, to: "IN_PROGRESS" | "DONE" | "TODO") {
    if (to === "DONE" && (t.proofRequired || (t.checklistRequired && t.checklistDone < t.checklistTotal))) {
      setDoneTask(t);
      return;
    }
    setBusy(t.id);
    const r = await changeStatusAction(t.id, { to, clientAt: new Date().toISOString() });
    setBusy(null);
    if (!r.ok) {
      toast.error(r.error);
      return;
    }
    if (to === "DONE") showDoneToast({ taskId: t.id, title: t.title, prev: t.status, onLogTime: timesheetsOn ? () => setLogTask(t) : undefined });
    else if (to === "IN_PROGRESS") toast.success(t.status === "BLOCKED" ? "Back in progress" : "Started", { description: t.title });
    else toast("Moved back to To do", { description: t.title });
  }

  async function clearNew() {
    setBusy("__new");
    const r = await markSeenAction(lists.new.map((t) => t.id));
    setBusy(null);
    if (!r.ok) toast.error(r.error);
    else pick("today");
  }

  const tabs: { key: MyTabKey; label: string; n: number }[] = [
    { key: "new", label: "New", n: lists.new.length },
    { key: "today", label: "Today", n: lists.today.length },
    { key: "upcoming", label: "Upcoming", n: lists.upcoming.length },
    { key: "done", label: "Done", n: lists.done.length },
  ];

  const rowProps = { now, busy, timesheetsOn, onQuick: quick, onDone: setDoneTask, onBlock: setBlockTask };

  return (
    <div className="flex flex-col gap-4">
      <Segmented
        label="Task lists"
        value={tab}
        className="w-full sm:w-auto"
        items={tabs.map((t) => ({
          key: t.key,
          onSelect: () => pick(t.key),
          label: (
            <span className="inline-flex items-center gap-1.5">
              {t.label}
              {t.n > 0 && (
                <span
                  className={cn(
                    "min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold tnum",
                    t.key === "new" ? "bg-accent text-[#2b1d05]" : tab === t.key ? "bg-primary-soft text-primary" : "bg-border/70 text-fg-muted",
                  )}
                >
                  {t.n > 99 ? "99+" : t.n}
                </span>
              )}
            </span>
          ),
        }))}
      />

      {total === 0 ? (
        <Card>
          <EmptyState icon={ListChecks} title="No tasks yet. Work your supervisor assigns shows up here, and you can add your own." action={onAddTask} />
        </Card>
      ) : tab === "new" ? (
        lists.new.length === 0 ? (
          <Card>
            <EmptyState icon={Inbox} title="No new work. Anything assigned to you lands here first." action={<Button variant="secondary" onClick={() => pick("today")}>View today</Button>} />
          </Card>
        ) : (
          <>
            <div className="flex flex-col gap-2 rounded-[12px] border border-accent/40 bg-[color-mix(in_srgb,var(--accent-500)_10%,transparent)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-2 text-sm">
                <Sparkles className="size-4 shrink-0 text-accent" aria-hidden />
                {lists.new.length === 1 ? "1 task was" : `${lists.new.length} tasks were`} assigned to you. They stay here until you open them.
              </p>
              <Button variant="tertiary" size="sm" className="self-start sm:self-auto" onClick={clearNew} disabled={busy === "__new"}>
                <CheckCheck /> Move all to my lists
              </Button>
            </div>
            <TaskList rows={lists.new} {...rowProps} />
          </>
        )
      ) : tab === "today" ? (
        lists.today.length === 0 ? (
          <Card>
            <EmptyState icon={Sun} title="Nothing due today. Nice." action={lists.upcoming.length ? <Button variant="secondary" onClick={() => pick("upcoming")}>View upcoming</Button> : undefined} />
          </Card>
        ) : (
          <TaskList rows={lists.today} {...rowProps} />
        )
      ) : tab === "upcoming" ? (
        lists.upcoming.length === 0 ? (
          <Card>
            <EmptyState icon={CalendarClock} title="Nothing coming up. Work due on later days shows here." />
          </Card>
        ) : (
          <Grouped rows={lists.upcoming} todayKey={todayKey} {...rowProps} />
        )
      ) : lists.done.length === 0 ? (
        <Card>
          <EmptyState icon={Check} title="Tasks you finish show here for 30 days." />
        </Card>
      ) : (
        <TaskList rows={lists.done} {...rowProps} />
      )}

      <DoneSheet
        task={doneTask ? { id: doneTask.id, title: doneTask.title, status: doneTask.status, proofRequired: doneTask.proofRequired, checklistRequired: doneTask.checklistRequired, estimatedMinutes: doneTask.estimatedMinutes, assignerName: doneTask.from?.name } : null}
        open={!!doneTask}
        onOpenChange={(o) => !o && setDoneTask(null)}
        timesheetsOn={timesheetsOn}
        cameraOnly={cameraOnly}
      />
      <BlockedSheet task={blockTask} open={!!blockTask} onOpenChange={(o) => !o && setBlockTask(null)} />
      <LogTimeSheet task={logTask} open={!!logTask} onOpenChange={(o) => !o && setLogTask(null)} />
    </div>
  );
}

type RowProps = {
  now: Date;
  busy: string | null;
  timesheetsOn: boolean;
  onQuick: (t: TaskRowVM, to: "IN_PROGRESS" | "DONE" | "TODO") => void;
  onDone: (t: TaskRowVM) => void;
  onBlock: (t: TaskRowVM) => void;
};

function Grouped({ rows, todayKey, ...rest }: { rows: TaskRowVM[]; todayKey: string } & RowProps) {
  const groups = new Map<string, TaskRowVM[]>();
  for (const r of rows) {
    const key = r.startDate && r.startDate > todayKey ? r.startDate : r.dueAt ? istDateKey(new Date(r.dueAt)) : "none";
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  const keys = [...groups.keys()].sort((a, b) => (a === "none" ? 1 : b === "none" ? -1 : a.localeCompare(b)));
  return (
    <div className="flex flex-col gap-5">
      {keys.map((k) => (
        <section key={k} className="flex flex-col gap-2">
          <h2 className="flex items-baseline gap-2 px-1 text-sm font-semibold">
            {k === "none" ? "No due date" : weekdayLabel(k, todayKey)}
            <span className="text-xs font-normal text-fg-muted tnum">{groups.get(k)!.length}</span>
          </h2>
          <TaskList rows={groups.get(k)!} {...rest} />
        </section>
      ))}
    </div>
  );
}

function TaskList({ rows, ...rest }: { rows: TaskRowVM[] } & RowProps) {
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((t) => (
        <TaskRow key={t.id} t={t} {...rest} />
      ))}
    </ul>
  );
}

function StatusControl({ t, now, busy, onClick }: { t: TaskRowVM; now: Date; busy: boolean; onClick: () => void }) {
  const done = t.status === "DONE" || t.status === "VERIFIED";
  const undo = done && t.status === "DONE" && canUndoDone(t.doneAt, now);
  const disabled = busy || t.proposalPending || (done && !undo);
  const label = done ? (undo ? `Undo done for ${t.title}` : `${t.title} is done`) : `Mark ${t.title} done`;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={done ? (undo ? "Undo done" : undefined) : "Mark done"}
      className={cn(
        "group/sc relative -m-2 flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none",
        disabled && !done && "cursor-not-allowed",
      )}
    >
      <span
        className={cn(
          "flex size-6 items-center justify-center rounded-full border-2 transition-colors",
          done
            ? "border-success bg-success text-white"
            : t.status === "BLOCKED"
              ? "border-warning bg-warning-soft text-warning"
              : t.status === "IN_PROGRESS"
                ? "border-info bg-[linear-gradient(90deg,var(--info-600)_50%,transparent_50%)] text-transparent group-hover/sc:bg-success group-hover/sc:border-success group-hover/sc:text-white"
                : "border-fg-muted/50 text-transparent group-hover/sc:border-success group-hover/sc:text-success",
        )}
      >
        {busy ? (
          <Loader2 className="size-3.5 animate-spin text-fg-muted" />
        ) : t.status === "BLOCKED" ? (
          <Pause className="size-3" strokeWidth={3} />
        ) : (
          <Check className="size-3.5" strokeWidth={3} />
        )}
      </span>
    </button>
  );
}

function TaskRow({ t, now, busy, timesheetsOn, onQuick, onDone, onBlock }: { t: TaskRowVM } & RowProps) {
  const isBusy = busy === t.id;
  const open = t.status === "TODO" || t.status === "IN_PROGRESS" || t.status === "BLOCKED";
  const overdue = isOverdue({ status: t.status, dueAt: t.dueAt ? new Date(t.dueAt) : null }, now);
  const done = t.status === "DONE" || t.status === "VERIFIED";
  const late = done ? doneLateText(t) : null;
  const undo = t.status === "DONE" && canUndoDone(t.doneAt, now);

  const onCircle = () => {
    if (done) {
      if (undo) onQuick(t, "TODO");
      return;
    }
    onQuick(t, "DONE");
  };

  return (
    <li className={cn("relative overflow-hidden rounded-[12px] border bg-surface transition-shadow hover:shadow-sm", overdue ? "border-danger/30" : "border-border", t.isNew && "ring-1 ring-accent/40")}>
      {overdue && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-danger" />}
      <div className="flex gap-3 py-3.5 pr-3 pl-4 sm:pr-4 sm:pl-5">
        <div className="pt-0.5">
          <StatusControl t={t} now={now} busy={isBusy} onClick={onCircle} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <Link href={`/tasks/${t.id}`} className="min-w-0 flex-1 rounded-sm focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none">
              <span className={cn("line-clamp-2 font-medium leading-snug break-words hover:text-primary", done && "text-fg-muted")}>
                {t.isNew && <span className="mr-1.5 inline-block size-2 -translate-y-0.5 rounded-full bg-accent align-middle" aria-label="New" />}
                {t.title}
              </span>
            </Link>
            <div className="hidden shrink-0 sm:block">
              <RowPill t={t} now={now} />
            </div>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-fg-muted">
            <span className={cn("inline-flex items-center gap-1 tnum", overdue && "font-medium text-danger")}>
              <CalendarClock className="size-3.5" aria-hidden />
              {done ? (t.doneAt ? `Done ${dueText(t.doneAt, "DONE", now).replace(/^Due /, "")}` : "Done") : dueText(t.dueAt, t.status, now)}
            </span>
            <PriorityTag priority={t.priority} />
            {t.project && <span className="max-w-[16rem] truncate">{t.project}</span>}
            {t.category && (
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="size-2 rounded-full" style={{ background: t.category.colour }} />
                {t.category.name}
              </span>
            )}
            {late && <span className="font-medium text-warning">{late}</span>}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
            {t.from ? (
              <span className="inline-flex items-center gap-1.5">
                <Avatar name={t.from.name} src={t.from.photoUrl} size={18} />
                From {t.from.name}
              </span>
            ) : (
              <span>{t.origin === "PROPOSED" ? "Proposed by you" : t.origin === "PERSONAL" ? "Personal" : "Added by you"}</span>
            )}
            {t.checklistTotal > 0 && (
              <span className={cn("inline-flex items-center gap-1 tnum", t.checklistDone === t.checklistTotal && "text-success")}>
                <ListChecks className="size-3.5" aria-hidden />
                {t.checklistDone}/{t.checklistTotal}
              </span>
            )}
            {t.proofRequired && (
              <span className="inline-flex items-center gap-1" title="Photo proof needed to finish">
                <Camera className="size-3.5" aria-hidden /> Proof
              </span>
            )}
            {t.comments > 0 && (
              <span className="inline-flex items-center gap-1 tnum">
                <MessageSquare className="size-3.5" aria-hidden /> {t.comments}
              </span>
            )}
            {t.recurring && (
              <span className="inline-flex items-center gap-1">
                <Repeat className="size-3.5" aria-hidden /> Repeats
              </span>
            )}
            {t.carryForwardCount > 0 && <span>Carried {t.carryForwardCount}×</span>}
            {t.reopenCount > 0 && open && <span className="text-warning">Reopened</span>}
            {done && t.loggedMinutes > 0 && <span className="tnum">Logged {formatMinutes(t.loggedMinutes)}</span>}
          </div>

          {t.status === "BLOCKED" && t.blockedReason && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-xs text-warning">
              <Ban className="size-3.5" aria-hidden />
              {BLOCKED_REASONS[t.blockedReason as BlockedReasonKey] ?? "Blocked"}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <div className="sm:hidden">
              <RowPill t={t} now={now} />
            </div>
            {t.proposalPending ? (
              <span className="text-xs text-fg-muted">Your supervisor will approve or decline it.</span>
            ) : open ? (
              <>
                {t.status === "TODO" && (
                  <Button size="sm" variant="secondary" onClick={() => onQuick(t, "IN_PROGRESS")} disabled={isBusy}>
                    <Play /> Start
                  </Button>
                )}
                {t.status === "BLOCKED" && (
                  <Button size="sm" variant="secondary" onClick={() => onQuick(t, "IN_PROGRESS")} disabled={isBusy}>
                    <Play /> Resume
                  </Button>
                )}
                <Button size="sm" variant={t.status === "IN_PROGRESS" ? "primary" : "secondary"} onClick={() => onQuick(t, "DONE")} disabled={isBusy}>
                  <Check /> Mark done
                </Button>
                <Dropdown>
                  <DropdownTrigger asChild>
                    <Button size="sm" variant="ghost" aria-label={`More actions for ${t.title}`} className="px-2">
                      <MoreHorizontal />
                    </Button>
                  </DropdownTrigger>
                  <DropdownContent>
                    <DropdownItem onSelect={() => onDone(t)}>
                      <Check /> Done with a note{timesheetsOn ? " or time" : " or photo"}
                    </DropdownItem>
                    {t.status !== "BLOCKED" && (
                      <DropdownItem onSelect={() => onBlock(t)}>
                        <Ban /> I&apos;m blocked
                      </DropdownItem>
                    )}
                    {t.status === "IN_PROGRESS" && (
                      <DropdownItem onSelect={() => onQuick(t, "TODO")}>
                        <CircleDashed /> Move back to To do
                      </DropdownItem>
                    )}
                    <DropdownSeparator />
                    <DropdownItem asChild>
                      <Link href={`/tasks/${t.id}`}>
                        <ChevronRight /> Open task
                      </Link>
                    </DropdownItem>
                  </DropdownContent>
                </Dropdown>
              </>
            ) : undo ? (
              <Button size="sm" variant="ghost" onClick={() => onQuick(t, "TODO")} disabled={isBusy}>
                Undo done
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </li>
  );
}

function RowPill({ t, now }: { t: TaskRowVM; now: Date }) {
  if (t.proposalPending) return <StatusPill tone="accent">Waiting for approval</StatusPill>;
  return <TaskStatusPill status={t.status} dueAt={t.dueAt} now={now} verificationRequired={t.verificationRequired} />;
}
