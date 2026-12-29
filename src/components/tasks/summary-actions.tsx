"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, CalendarPlus, CheckCheck, ChevronLeft, ChevronRight, ExternalLink, MoreHorizontal } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from "@/components/ui/dropdown";
import { Checkbox, Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import type { BoardTask, PersonView } from "@/lib/services/tasks/ui-report";
import { PriorityTag, dueText } from "./shared";
import { PersonBadges, istClock, plural } from "./report-shared";
import { ExtendDueSheet } from "./report-board";
import { carryForwardAction, extendDueAction, verifyTasksAction } from "@/app/(app)/tasks/report/actions";

type Res = { ok: boolean; message?: string; error?: string };

function useAction() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const run = (fn: () => Promise<Res>, after?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) {
          toast.success(r.message ?? "Saved.");
          after?.();
          router.refresh();
        } else toast.error(r.error ?? "Couldn't save that.");
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });
  return { pending, run };
}

/** ‹ date › with a date field; navigates via ?date=. */
export function SummaryDateNav({ path, dateKey, today, extra }: { path: string; dateKey: string; today: string; extra: Record<string, string> }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const shift = (n: number) => new Date(Date.parse(`${dateKey}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
  const go = (k: string) => {
    const qs = new URLSearchParams({ ...extra, ...(k === today ? {} : { date: k }) }).toString();
    start(() => router.push(qs ? `${path}?${qs}` : path, { scroll: false }));
  };
  return (
    <div className="flex items-center gap-1.5" aria-busy={pending}>
      <Button variant="secondary" size="icon" aria-label="Previous day" onClick={() => go(shift(-1))}>
        <ChevronLeft />
      </Button>
      <Input type="date" aria-label="Summary date" value={dateKey} max={today} onChange={(e) => e.target.value && go(e.target.value > today ? today : e.target.value)} className="h-11 w-[160px] text-sm lg:h-9" />
      <Button variant="secondary" size="icon" aria-label="Next day" disabled={dateKey >= today} onClick={() => go(shift(1))}>
        <ChevronRight />
      </Button>
      {dateKey !== today && (
        <Button variant="tertiary" size="sm" onClick={() => go(today)}>
          Today
        </Button>
      )}
    </div>
  );
}

export type PendingGroup = { person: PersonView | { id: string; name: string; photoUrl: string | null; designation: string | null; badges: PersonView["badges"] }; older: BoardTask[]; today: BoardTask[] };

/** Pending tasks grouped by person, pre-ticked for carry forward (spec §7.4 H). */
/** A task title: a link to the task, or plain text for logins that can't open tasks (the auditor). */
function TaskTitle({ id, links, className, children }: { id: string; links: boolean; className: string; children: React.ReactNode }) {
  return links ? <Link href={`/tasks/${id}`} className={`${className} hover:text-primary`}>{children}</Link> : <span className={className}>{children}</span>;
}

export function SummaryPending({ groups, readOnly, dayLabel, today, nowIso, taskLinks = true }: { groups: PendingGroup[]; readOnly: boolean; dayLabel: string; today: string; nowIso: string; taskLinks?: boolean }) {
  const now = React.useMemo(() => new Date(nowIso), [nowIso]);
  const todayIds = React.useMemo(() => groups.flatMap((g) => g.today.map((t) => t.id)), [groups]);
  const olderIds = React.useMemo(() => groups.flatMap((g) => g.older.map((t) => t.id)), [groups]);
  const [includeOlder, setIncludeOlder] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set(todayIds));
  const [confirm, setConfirm] = React.useState(false);
  const [extendIds, setExtendIds] = React.useState<string[] | null>(null);
  const { pending, run } = useAction();

  // Re-tick when the groups change or "include older" flips (while rendering, not in an effect).
  const [seen, setSeen] = React.useState({ todayIds, olderIds, includeOlder });
  if (seen.todayIds !== todayIds || seen.olderIds !== olderIds || seen.includeOlder !== includeOlder) {
    setSeen({ todayIds, olderIds, includeOlder });
    setSelected(new Set([...todayIds, ...(includeOlder ? olderIds : [])]));
  }

  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const ids = [...selected];

  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => {
        const all = [...g.older, ...g.today];
        const overdue = all.filter((t) => t.overdue).length;
        return (
          <Card key={g.person.id} className="overflow-hidden">
            <div className="flex items-center gap-3 border-b border-border px-4 py-3">
              <Avatar name={g.person.name} src={g.person.photoUrl} size={36} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-medium">{g.person.name}</span>
                  <PersonBadges badges={g.person.badges} />
                </div>
                <div className="text-xs text-fg-muted">
                  <span className="tnum">{all.length}</span> pending
                  {overdue > 0 && (
                    <>
                      {" · "}
                      <span className="tnum font-medium text-danger">{overdue} overdue</span>
                    </>
                  )}
                  {g.person.designation ? ` · ${g.person.designation}` : ""}
                </div>
              </div>
            </div>
            {g.older.length > 0 && <TaskSection title="From earlier days" danger tasks={g.older} {...{ selected, toggle, readOnly, now, pending, run, setExtendIds, taskLinks }} />}
            {g.today.length > 0 && <TaskSection title={`Due ${dayLabel}`} tasks={g.today} {...{ selected, toggle, readOnly, now, pending, run, setExtendIds, taskLinks }} />}
          </Card>
        );
      })}

      {!readOnly && (
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 rounded-[14px] border border-border bg-surface p-3 shadow-lg lg:bottom-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            {olderIds.length > 0 ? (
              <Checkbox label={`Include older overdue (${olderIds.length})`} checked={includeOlder} onChange={(e) => setIncludeOlder(e.target.checked)} />
            ) : (
              <span className="text-sm text-fg-muted">Untick anything that shouldn&apos;t move.</span>
            )}
            <Button disabled={pending || ids.length === 0} onClick={() => setConfirm(true)}>
              <CalendarClock /> {ids.length ? `Carry forward ${ids.length} to next working day` : "Pick tasks to carry forward"}
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Carry forward ${plural(ids.length, "task")}?`}
        description="Each task moves to its person's next working day at the same time, skipping week offs. The original due date is kept, so on-time % stays honest. Each person gets one notification."
        confirmLabel={`Carry forward ${ids.length}`}
        onConfirm={() => {
          setConfirm(false);
          run(() => carryForwardAction({ ids }));
        }}
      />
      <ExtendDueSheet
        open={!!extendIds}
        onOpenChange={(o) => !o && setExtendIds(null)}
        count={extendIds?.length ?? 0}
        today={today}
        pending={pending}
        onSubmit={(date, time) => extendIds && run(() => extendDueAction({ ids: extendIds, date, time: time || null }), () => setExtendIds(null))}
      />
    </div>
  );
}

type SectionProps = {
  title: string;
  danger?: boolean;
  tasks: BoardTask[];
  selected: Set<string>;
  toggle: (id: string, on: boolean) => void;
  readOnly: boolean;
  taskLinks: boolean;
  now: Date;
  pending: boolean;
  run: (fn: () => Promise<Res>, after?: () => void) => void;
  setExtendIds: (ids: string[]) => void;
};

function TaskSection({ title, danger, tasks, selected, toggle, readOnly, now, pending, run, setExtendIds, taskLinks }: SectionProps) {
  return (
    <section>
      <h4 className={cn("px-4 pt-3 pb-1 text-xs font-semibold tracking-wide uppercase", danger ? "text-danger" : "text-fg-muted")}>{title}</h4>
      <ul className="divide-y divide-border">
        {tasks.map((t) => (
          <li key={t.id} className={cn("flex items-start gap-3 px-4 py-3", t.overdue && "shadow-[inset_3px_0_0_var(--color-danger)]")}>
            {!readOnly && (
              <input
                type="checkbox"
                checked={selected.has(t.id)}
                onChange={(e) => toggle(t.id, e.target.checked)}
                aria-label={`Carry forward ${t.title}`}
                className="mt-0.5 size-5 shrink-0 rounded border-border accent-[var(--primary-600)]"
              />
            )}
            <div className="min-w-0 flex-1">
              <TaskTitle id={t.id} links={taskLinks} className="text-sm font-medium break-words">
                {t.title}
              </TaskTitle>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className={cn("tnum", t.overdue ? "font-medium text-danger" : "text-fg-muted")}>{dueText(t.dueAt, t.status, now)}</span>
                {t.status === "BLOCKED" ? (
                  <StatusPill tone="warning" className="text-xs">
                    Blocked{t.blockedReason ? ` · ${t.blockedReason}` : ""}
                  </StatusPill>
                ) : t.status === "IN_PROGRESS" ? (
                  <StatusPill tone="info" className="text-xs">
                    In progress
                  </StatusPill>
                ) : null}
                {t.carryForwardCount > 0 && <span className="text-fg-muted">Carried {t.carryForwardCount}×</span>}
                <PriorityTag priority={t.priority} />
              </div>
            </div>
            {!readOnly && (
              <Dropdown>
                <DropdownTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`More actions for ${t.title}`} disabled={pending}>
                    <MoreHorizontal />
                  </Button>
                </DropdownTrigger>
                <DropdownContent>
                  <DropdownItem onSelect={() => run(() => carryForwardAction({ ids: [t.id] }))}>
                    <CalendarClock /> Carry forward to next working day
                  </DropdownItem>
                  <DropdownItem onSelect={() => setExtendIds([t.id])}>
                    <CalendarPlus /> Extend to a date…
                  </DropdownItem>
                  <DropdownItem asChild>
                    <Link href={`/tasks/${t.id}`}>
                      <ExternalLink /> Open task (reassign or cancel)
                    </Link>
                  </DropdownItem>
                </DropdownContent>
              </Dropdown>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Done list, collapsed by default, with "Verify all" when checks are waiting. */
export function SummaryDone({ tasks, readOnly, taskLinks = true }: { tasks: BoardTask[]; readOnly: boolean; taskLinks?: boolean }) {
  const { pending, run } = useAction();
  const awaiting = tasks.filter((t) => t.awaiting).map((t) => t.id);
  return (
    <Card className="overflow-hidden">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 hover:bg-subtle/60 [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-2 font-semibold">
            <CheckCheck className="size-4 text-success" aria-hidden />
            Done <span className="tnum font-normal text-fg-muted">{tasks.length}</span>
            {awaiting.length > 0 && (
              <StatusPill tone="accent" className="text-xs">
                {awaiting.length} to check
              </StatusPill>
            )}
          </span>
          <ChevronRight className="size-4 text-fg-muted transition-transform group-open:rotate-90" aria-hidden />
        </summary>
        {!readOnly && awaiting.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-border bg-app/60 px-4 py-2.5">
            <span className="text-sm text-fg-muted">{plural(awaiting.length, "task is", "tasks are")} waiting for your check.</span>
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => verifyTasksAction({ ids: awaiting }))}>
              <CheckCheck /> Verify all {awaiting.length}
            </Button>
          </div>
        )}
        <ul className="divide-y divide-border border-t border-border">
          {tasks.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
              <Avatar name={t.assigneeName} src={t.assigneePhoto} size={28} />
              <div className="min-w-0 flex-1">
                <TaskTitle id={t.id} links={taskLinks} className="block truncate text-sm font-medium">
                  {t.title}
                </TaskTitle>
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
                  <span>{t.assigneeName}</span>
                  {t.doneAt && <span className="tnum">Done {istClock(t.doneAt)}</span>}
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {t.late ? <StatusPill tone="warning" className="text-xs">{t.late}</StatusPill> : <StatusPill tone="success" className="text-xs">On time</StatusPill>}
                {t.awaiting && <StatusPill tone="accent" className="text-xs">To check</StatusPill>}
              </div>
            </li>
          ))}
        </ul>
      </details>
    </Card>
  );
}
