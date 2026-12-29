"use client";

// "My timesheet" (spec §8.1–8.4, ui-guide §7.7): week grid on desktop (type
// hours into cells, Tab across, autosave), and on phones the selected day's
// lines with an hours box each. New lines are picked inline from a list, so
// logging time needs no dialog; the "More options" sheet is kept for notes. Device hours and gap flags sit under every day. The same
// component renders a person's week read-only for their manager.
import * as React from "react";
import { CheckCircle2, ChevronRight, Clock, Copy, Info, Lock, MessageSquareWarning, Pencil, Plus, RotateCcw, Send, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Select, Textarea } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { formatMinutes, parseHours } from "@/lib/services/tasks/core";
import type { timesheetExtras } from "@/lib/services/tasks/admin";
import { copyLastWeekAction, deleteEntryAction, saveEntryAction, submitTimesheetAction, withdrawTimesheetAction } from "@/app/(app)/timesheets/actions";
import { TimesheetStatusPill, formatShortDate } from "./shared";
import {
  DOT_CLASS,
  FlagPill,
  Metric,
  PeriodNav,
  SourceTag,
  buildLines,
  dayDot,
  dayLabel,
  describeLine,
  entrySeed,
  istDateTime,
  punchRange,
  weekdayLong,
  weekdayShort,
  type Line,
  type TaskOption,
  type WeekDay,
  type WeekEntry,
  type WeekView,
} from "./timesheet-common";
import { EntrySheet, useRunner, type EntryDraft } from "./timesheet-client";
import { DayTimeline } from "./timesheet-day";
import { QsKindChip } from "./timesheet-qs";
import { qsItemLabel, stageLabel } from "@/shared/qs";

export type TimesheetExtras = Awaited<ReturnType<typeof timesheetExtras>>;

type Props = {
  view: WeekView;
  tasks: TaskOption[];
  extras: TimesheetExtras | null;
  navBase: string;
  /** Manager / HR reading someone's week. */
  readOnly?: boolean;
  /** "day": the visual day timeline; "week": the hours grid. */
  layout?: "day" | "week";
};

export function TimesheetWeek({ view, tasks, extras, navBase, readOnly = false, layout = "week" }: Props) {
  const editable = !readOnly && view.editable;
  const mode = view.policy.mode;
  const days = view.days;
  const today = view.today;
  const lines = React.useMemo(() => buildLines(view.entries, view.projects, view.activities), [view.entries, view.projects, view.activities]);

  // Optimistic cell values and suggestion rows added on desktop; dropped when fresh server data arrives.
  const [optimistic, setOptimistic] = React.useState<Record<string, number>>({});
  const [extraLines, setExtraLines] = React.useState<Line[]>([]);
  const [saving, setSaving] = React.useState(0);
  const [seen, setSeen] = React.useState(view);
  if (seen !== view) {
    setSeen(view);
    setOptimistic({});
    setExtraLines((xs) => xs.filter((x) => !lines.some((l) => l.key === x.key)));
  }

  const [sheet, setSheet] = React.useState<EntryDraft | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [dayOpen, setDayOpen] = React.useState<string | null>(null);
  const [submitOpen, setSubmitOpen] = React.useState(false);
  const defaultDay = days.some((d) => d.key === today) ? today : (days.filter((d) => !d.future).at(-1)?.key ?? days[0].key);
  const [mobileDay, setMobileDay] = React.useState(defaultDay);
  if (!days.some((d) => d.key === mobileDay)) setMobileDay(defaultDay);

  const openAdd = (patch: Partial<EntryDraft> = {}) => {
    setSheet({ workDate: patch.workDate ?? (mobileDay <= today ? mobileDay : defaultDay), taskId: null, projectId: null, activityTypeId: null, note: null, minutes: null, ...patch });
    setSheetOpen(true);
  };
  const openEdit = (e: WeekEntry) => {
    if (!editable) return;
    setSheet({ id: e.id, workDate: e.workDate, taskId: e.task?.id ?? null, taskTitle: e.task?.title ?? null, projectId: e.projectId, activityTypeId: e.activity?.id ?? null, note: e.note, minutes: e.minutes, billable: e.billable, qsKind: e.qsKind, qsItemId: e.qsItem?.id ?? null, qsStage: e.qsStage });
    setSheetOpen(true);
  };

  const allLines = [...lines, ...extraLines.filter((x) => !lines.some((l) => l.key === x.key))];
  const usedTaskIds = new Set(allLines.map((l) => l.taskId).filter(Boolean));
  const suggestions = editable ? view.suggestions.filter((s) => !usedTaskIds.has(s.id)) : [];
  const lineComments = view.entries.filter((e) => e.approverComment);

  /** Add an empty row (task, or project + activity) and put the cursor in today's box. */
  const addLine = (line: Line) => {
    if (!allLines.some((l) => l.key === line.key)) setExtraLines((xs) => [...xs, line]);
    const day = mobileDay <= today ? mobileDay : defaultDay;
    requestAnimationFrame(() => {
      const desktop = window.matchMedia("(min-width: 1024px)").matches;
      const el = document.querySelector<HTMLInputElement>(`[data-scope="${desktop ? "g" : "m"}"][data-line="${CSS.escape(line.key)}"][data-day="${desktop ? defaultDay : day}"]`);
      el?.focus();
    });
  };

  const addSuggestion = (s: WeekView["suggestions"][number]) => {
    if (mode === "DAILY_SUMMARY") {
      openAdd({ taskId: s.id, taskTitle: s.title });
      return;
    }
    const pm = new Map(view.projects.map((p) => [p.id, p]));
    const d = describeLine({ taskId: s.id, taskTitle: s.title, projectId: s.projectId, activityId: null, note: null }, pm, new Map());
    addLine({ key: `t:${s.id}`, kind: "task", taskId: s.id, projectId: s.projectId, activityId: null, note: null, title: d.title, sub: d.sub, taskStatus: s.status, cells: {}, total: 0 });
  };

  const adder = editable && mode !== "DAILY_SUMMARY" && mode !== "QS" ? (
    <AddLineInline mode={mode} tasks={tasks} suggestions={view.suggestions} projects={view.projects} activities={view.activities} usedKeys={new Set(allLines.map((l) => l.key))} onAdd={addLine} onMore={() => openAdd({ workDate: mobileDay <= today ? mobileDay : defaultDay })} />
  ) : null;

  /** Autosave one grid cell. Returns false to keep the typed value for correction. */
  const commitCell = async (line: Line, day: string, text: string): Promise<boolean> => {
    const t = text.trim();
    const minutes = t === "" ? 0 : parseHours(t);
    if (minutes === null) {
      toast.error(`"${t}" isn't a time. Type hours like 1.5, 1:30, 45m or 2h 30m.`);
      return false;
    }
    const entries = line.cells[day] ?? [];
    const current = entries.reduce((s, e) => s + e.minutes, 0);
    if (minutes === current) return true;
    if (minutes > 0 && minutes < 15) {
      toast.error("Minimum is 15 minutes.");
      return false;
    }
    const key = `${line.key}|${day}`;
    setOptimistic((o) => ({ ...o, [key]: minutes }));
    setSaving((n) => n + 1);
    try {
      const e = entries[0];
      const r =
        entries.length === 1 && minutes === 0
          ? await deleteEntryAction(e.id)
          : entries.length === 1
            ? await saveEntryAction({ id: e.id, workDate: day, minutes, taskId: e.task?.id ?? null, projectId: e.projectId, activityTypeId: e.activity?.id ?? null, note: e.note, billable: e.billable })
            : await saveEntryAction({ workDate: day, minutes, taskId: line.taskId, projectId: line.projectId, activityTypeId: line.activityId, note: line.note });
      if (!r.ok) {
        toast.error(r.error);
        setOptimistic((o) => {
          const n = { ...o };
          delete n[key];
          return n;
        });
        return false;
      }
      return true;
    } catch {
      toast.error("Couldn't save. Check your connection and try again.");
      setOptimistic((o) => {
        const n = { ...o };
        delete n[key];
        return n;
      });
      return false;
    } finally {
      setSaving((n) => n - 1);
    }
  };

  const cellMinutes = (line: Line, day: string) => optimistic[`${line.key}|${day}`] ?? (line.cells[day] ?? []).reduce((s, e) => s + e.minutes, 0);
  const dayLogged = (day: WeekDay) => {
    let total = day.loggedMinutes;
    for (const line of allLines) {
      const k = `${line.key}|${day.key}`;
      if (k in optimistic) total += optimistic[k] - (line.cells[day.key] ?? []).reduce((s, e) => s + e.minutes, 0);
    }
    return total;
  };
  const weekLogged = days.reduce((s, d) => s + dayLogged(d), 0);

  const qsMode = mode === "QS";
  const showGrid = mode !== "DAILY_SUMMARY" && !qsMode;
  const entriesOf = (key: string) => view.entries.filter((e) => e.workDate === key);
  const openDay = days.find((d) => d.key === dayOpen) ?? null;

  return (
    <div className="flex flex-col gap-4">
      {/* Period, status and the week's actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <PeriodNav range={view.range} navBase={navBase} today={today} />
        <div className="flex items-center gap-2">
          <TimesheetStatusPill status={view.sheet ? view.status : "NOT_STARTED"} />
          {saving > 0 ? <span className="text-xs text-fg-muted" aria-live="polite">Saving…</span> : null}
        </div>
        {!readOnly && (
          <div className="flex flex-wrap gap-2 sm:ml-auto">
            {editable && mode !== "DAILY_SUMMARY" && (
              <ConfirmDialog
                trigger={
                  <Button variant="secondary" className="flex-1 sm:flex-none">
                    <Copy /> Copy last {days.length === 1 ? "day" : "week"}
                  </Button>
                }
                title={`Copy last ${days.length === 1 ? "day" : "week"}?`}
                description="Rows and hours from the previous period are added to the same weekdays here. Days after today, cancelled and verified tasks are skipped. You can change anything afterwards."
                confirmLabel="Copy"
                onConfirm={async () => {
                  const r = await copyLastWeekAction(view.range.fromKey);
                  if (r.ok) toast.success(r.data.copied ? `Copied ${r.data.copied} ${r.data.copied === 1 ? "entry" : "entries"}.` : "Nothing new to copy for days up to today.");
                  else toast.error(r.error);
                }}
              />
            )}
            {editable && view.totals.logged > 0 && (
              <Button className="flex-1 sm:flex-none" onClick={() => setSubmitOpen(true)}>
                <Send /> {view.status === "RETURNED" ? "Resubmit" : days.length === 1 ? "Submit day" : "Submit week"}
              </Button>
            )}
          </div>
        )}
      </div>

      <StatusBanner view={view} extras={extras} readOnly={readOnly} commentCount={lineComments.length} />

      {/* Week summary */}
      <WeekSummary view={view} logged={weekLogged} />

      {layout === "day" && <DayTimeline view={view} tasks={tasks} editable={editable} dayKey={mobileDay} onDayChange={setMobileDay} />}

      {/* Suggestions */}
      {layout === "week" && suggestions.length > 0 && (
        <section aria-label="Suggested tasks">
          <h2 className="mb-2 text-sm font-medium">You worked on these tasks this week</h2>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-wrap lg:px-0">
            {suggestions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => addSuggestion(s)}
                className="group inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-dashed border-primary/40 bg-primary-soft/50 px-3.5 text-left text-sm transition-colors hover:border-primary hover:bg-primary-soft lg:min-h-10"
                aria-label={`Add hours for ${s.title}`}
              >
                <Plus className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="max-w-56 truncate font-medium">{s.title}</span>
                <span className="text-xs whitespace-nowrap text-fg-muted">{suggestionWhen(s, today)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Desktop week grid */}
      {layout === "day" ? null : showGrid ? (
        <Card className="hidden overflow-hidden lg:block">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="sticky left-0 z-10 min-w-64 bg-surface px-4 py-3 text-left text-xs font-medium text-fg-muted">
                    Work
                  </th>
                  {days.map((d) => (
                    <th key={d.key} scope="col" className={cn("w-[8.75rem] min-w-[8.75rem] px-1.5 py-2 text-center font-normal", d.key === today && "bg-primary-soft/50")}>
                      <button type="button" onClick={() => setDayOpen(d.key)} className="w-full rounded-md px-1 py-1 hover:bg-subtle" aria-label={`Open ${dayLabel(d.key)}`}>
                        <span className={cn("block text-xs", d.key === today ? "font-semibold text-primary" : "text-fg-muted")}>{d.key === today ? "Today" : weekdayShort(d.key)}</span>
                        <span className={cn("block font-semibold tnum", d.weekOff && "text-fg-muted")}>{formatShortDate(d.key)}</span>
                        {d.weekOff && <span className="block text-xs text-muted">Week off</span>}
                      </button>
                    </th>
                  ))}
                  <th scope="col" className="w-24 px-4 py-3 text-right text-xs font-medium text-fg-muted">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {allLines.map((line, r) => (
                  <tr key={line.key} className="group border-b border-border">
                    <th scope="row" className="sticky left-0 z-10 max-w-80 bg-surface px-4 py-2 text-left font-normal group-hover:bg-subtle/40">
                      <LineLabel line={line} />
                    </th>
                    {days.map((d, c) => {
                      const entries = line.cells[d.key] ?? [];
                      const comment = entries.find((e) => e.approverComment)?.approverComment ?? null;
                      return (
                        <td key={d.key} className={cn("px-1.5 py-1.5", d.key === today && "bg-primary-soft/30")}>
                          <HoursCell
                            scope="g"
                            line={line}
                            day={d.key}
                            row={r}
                            col={c}
                            minutes={cellMinutes(line, d.key)}
                            count={entries.length}
                            disabled={!editable || d.future}
                            future={d.future}
                            comment={comment}
                            team={entries.some((e) => e.source === "TEAM_ENTRY")}
                            onCommit={commitCell}
                            onOpenDay={() => setDayOpen(d.key)}
                          />
                        </td>
                      );
                    })}
                    <td className="px-4 py-2 text-right font-semibold tnum">{formatMinutes(days.reduce((s, d) => s + cellMinutes(line, d.key), 0))}</td>
                  </tr>
                ))}
                {allLines.length === 0 && (
                  <tr className="border-b border-border">
                    <td colSpan={days.length + 2} className="px-4 py-10 text-center text-sm text-fg-muted">
                      {editable ? "No time logged yet. Pick the work below and type the hours in the boxes, or copy last week." : "No time logged for this period."}
                    </td>
                  </tr>
                )}
                {editable && (
                  <tr className="border-b border-border">
                    <td colSpan={days.length + 2} className="px-4 py-2">
                      {adder}
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot className="bg-subtle/40">
                <tr className="border-b border-border">
                  <th scope="row" className="sticky left-0 z-10 bg-[color-mix(in_srgb,var(--neutral-100)_40%,var(--surface))] px-4 py-2.5 text-left text-[13px] font-semibold">
                    Logged
                  </th>
                  {days.map((d) => (
                    <td key={d.key} className="px-1.5 py-2.5 text-center font-semibold tnum">
                      {d.future && dayLogged(d) === 0 ? <span className="text-muted">–</span> : formatMinutes(dayLogged(d))}
                    </td>
                  ))}
                  <td className="px-4 py-2.5 text-right text-[15px] font-semibold tnum">{formatMinutes(weekLogged)}</td>
                </tr>
                <tr className="border-b border-border">
                  <th scope="row" className="sticky left-0 z-10 bg-[color-mix(in_srgb,var(--neutral-100)_40%,var(--surface))] px-4 py-2.5 text-left font-normal">
                    <span className="block text-[13px] font-medium">Device</span>
                    <span className="block text-xs text-fg-muted">From attendance punches</span>
                  </th>
                  {days.map((d) => (
                    <td key={d.key} className="px-1.5 py-2 text-center align-top">
                      <DeviceCell day={d} />
                    </td>
                  ))}
                  <td className="px-4 py-2.5 text-right font-medium text-fg-muted tnum">{formatMinutes(view.totals.device)}</td>
                </tr>
                <tr>
                  <th scope="row" className="sticky left-0 z-10 bg-[color-mix(in_srgb,var(--neutral-100)_40%,var(--surface))] px-4 py-2.5 text-left text-[13px] font-medium">
                    Check
                  </th>
                  {days.map((d) => (
                    <td key={d.key} className="px-1.5 py-2 text-center align-top">
                      {d.future ? null : (
                        <FlagPill flag={d.flag} logged={d.loggedMinutes} device={d.deviceMinutes} className="justify-center py-1 text-center leading-4 whitespace-normal" />
                      )}
                    </td>
                  ))}
                  <td className="px-4 py-2.5 text-right text-xs text-fg-muted">{view.totals.flags ? `${view.totals.flags} ${view.totals.flags === 1 ? "day" : "days"} to check` : ""}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      ) : qsMode ? (
        <QsLinesTable view={view} editable={editable} onEdit={openEdit} onAdd={(day) => openAdd({ workDate: day })} />
      ) : (
        <SummaryTable view={view} editable={editable} onOpenDay={setDayOpen} />
      )}

      {/* Phone: day strip + the selected day's entries */}
      <div className={cn("flex flex-col gap-3 lg:hidden", layout === "day" && "hidden")}>
        {days.length > 1 && (
          <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Day">
            {days.map((d) => {
              const active = d.key === mobileDay;
              const dot = dayDot(d);
              return (
                <button
                  key={d.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setMobileDay(d.key)}
                  className={cn(
                    "flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-[10px] border text-xs transition-colors",
                    active ? "border-primary bg-primary-soft text-primary" : "border-transparent text-fg-muted hover:bg-subtle",
                  )}
                  aria-label={`${dayLabel(d.key)}${d.loggedMinutes ? `, ${formatMinutes(d.loggedMinutes)} logged` : ""}`}
                >
                  <span className={cn(d.key === today && "font-semibold")}>{weekdayShort(d.key).slice(0, 3)}</span>
                  <span className={cn("text-base font-semibold tnum", active ? "text-primary" : "text-fg", d.future && "text-muted")}>{Number(d.key.slice(8, 10))}</span>
                  <span aria-hidden className={cn("size-1.5 rounded-full", DOT_CLASS[dot])} />
                </button>
              );
            })}
          </div>
        )}
        {(() => {
          const d = days.find((x) => x.key === mobileDay) ?? days[0];
          if (editable && showGrid && !d.future) {
            return (
              <Card className="overflow-hidden">
                <DayHeader day={d} logged={dayLogged(d)} />
                {allLines.length ? (
                  <ul className="divide-y divide-border border-t border-border">
                    {allLines.map((line, r) => {
                      const entries = line.cells[d.key] ?? [];
                      return (
                        <li key={line.key} className="flex min-h-14 items-center gap-3 px-4 py-2">
                          <div className="min-w-0 flex-1">
                            <LineLabel line={line} />
                          </div>
                          <div className="w-24 shrink-0">
                            <HoursCell
                              scope="m"
                              line={line}
                              day={d.key}
                              row={r}
                              col={0}
                              minutes={cellMinutes(line, d.key)}
                              count={entries.length}
                              disabled={false}
                              future={false}
                              comment={entries.find((e) => e.approverComment)?.approverComment ?? null}
                              team={entries.some((e) => e.source === "TEAM_ENTRY")}
                              onCommit={commitCell}
                              onOpenDay={() => setDayOpen(d.key)}
                              boxed
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="border-t border-border px-4 py-6 text-center text-sm text-fg-muted">Pick the work below, then type the hours in its box.</div>
                )}
                <div className="flex flex-col gap-2 border-t border-border p-3">
                  {adder}
                  {entriesOf(d.key).length > 0 && (
                    <Button variant="tertiary" size="sm" className="self-start" onClick={() => setDayOpen(d.key)}>
                      Notes and entry details
                    </Button>
                  )}
                </div>
              </Card>
            );
          }
          return <DayPanel day={d} entries={entriesOf(d.key)} editable={editable} onEdit={openEdit} onAdd={() => openAdd({ workDate: d.key })} projects={view.projects} activities={view.activities} />;
        })()}
      </div>

      {/* Manager's comments on lines */}
      {lineComments.length > 0 && view.status !== "APPROVED" && (
        <Card className="border-warning/40">
          <div className="flex items-center gap-2 px-4 pt-4">
            <MessageSquareWarning className="size-4 text-warning" aria-hidden />
            <h2 className="text-[15px] font-semibold">Comments on lines</h2>
          </div>
          <ul className="divide-y divide-border px-4 pb-2">
            {lineComments.map((e) => {
              const d = describeLine(entrySeed(e), new Map(view.projects.map((p) => [p.id, p])), new Map(view.activities.map((a) => [a.id, a])));
              return (
                <li key={e.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
                  <div className="shrink-0 text-xs text-fg-muted sm:w-44">
                    <span className="font-medium text-fg">{dayLabel(e.workDate)}</span> · {formatMinutes(e.minutes)}
                    <span className="block truncate">{d.title}</span>
                  </div>
                  <p className="flex-1 text-sm">{e.approverComment}</p>
                  {editable && (
                    <Button variant="tertiary" size="sm" className="self-start" onClick={() => openEdit(e)}>
                      Fix
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {!readOnly && (
        <EntrySheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          draft={sheet}
          mode={mode}
          days={days.map((d) => d.key)}
          today={today}
          tasks={tasks}
          suggestions={view.suggestions}
          projects={view.projects}
          activities={view.activities}
          qsItems={view.qsItems}
          qsPoints={view.qsPoints}
        />
      )}

      <Sheet open={!!openDay} onOpenChange={(o) => !o && setDayOpen(null)}>
        {openDay && (
          <SheetContent title={`${weekdayLong(openDay.key)}, ${formatShortDate(openDay.key, true)}`} description={`${formatMinutes(openDay.loggedMinutes)} logged`}>
            <DayPanel
              day={openDay}
              entries={entriesOf(openDay.key)}
              editable={editable}
              bare
              onEdit={(e) => {
                setDayOpen(null);
                openEdit(e);
              }}
              onAdd={() => {
                setDayOpen(null);
                openAdd({ workDate: openDay.key });
              }}
              projects={view.projects}
              activities={view.activities}
            />
          </SheetContent>
        )}
      </Sheet>

      {editable && <SubmitSheet open={submitOpen} onOpenChange={setSubmitOpen} view={view} />}
    </div>
  );
}

function suggestionWhen(s: WeekView["suggestions"][number], today: string) {
  const key = (d: Date | string | null) => (d ? new Date(new Date(d).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10) : null);
  const done = key(s.doneAt);
  if (done) return done === today ? "Done today" : `Done ${weekdayShort(done)}`;
  if (s.status === "BLOCKED") return "Blocked";
  return "In progress";
}

// ─── Grid pieces ──────────────────────────────────────────────────────────

function LineLabel({ line }: { line: Line }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", line.kind === "task" ? "bg-primary" : line.kind === "project" ? "bg-accent" : "bg-muted")} />
        <span className="truncate font-medium" title={line.title}>
          {line.title}
        </span>
      </div>
      {(line.sub || line.taskStatus) && (
        <div className="mt-0.5 truncate pl-4 text-xs text-fg-muted" title={line.sub ?? undefined}>
          {line.kind === "task" ? (line.sub ?? "Task") : line.sub}
        </div>
      )}
    </div>
  );
}

function HoursCell({
  scope,
  boxed = false,
  line,
  day,
  row,
  col,
  minutes,
  count,
  disabled,
  future,
  comment,
  team,
  onCommit,
  onOpenDay,
}: {
  /** "g" = desktop grid, "m" = phone list; keeps keyboard moves inside the visible layout. */
  scope: "g" | "m";
  /** Always show the box border (phone list), not only on hover. */
  boxed?: boolean;
  line: Line;
  day: string;
  row: number;
  col: number;
  minutes: number;
  count: number;
  disabled: boolean;
  future: boolean;
  comment: string | null;
  team: boolean;
  onCommit: (line: Line, day: string, text: string) => Promise<boolean>;
  onOpenDay: () => void;
}) {
  const [draft, setDraftState] = React.useState<string | null>(null);
  const [bad, setBad] = React.useState(false);
  // The ref is what commit reads, so Enter followed by the blur it causes can't save twice.
  const draftRef = React.useRef<string | null>(null);
  const setDraft = (v: string | null) => {
    draftRef.current = v;
    setDraftState(v);
  };
  const label = `${line.title}, ${dayLabel(day)}`;
  const shown = minutes ? formatMinutes(minutes) : "";

  if (count > 1) {
    return (
      <button type="button" onClick={onOpenDay} className="relative flex h-10 w-full flex-col items-center justify-center rounded-md border border-border bg-surface text-sm font-medium tnum hover:border-primary/50" aria-label={`${label}: ${shown} in ${count} entries. Open the day to edit.`}>
        {shown}
        <span className="text-[11px] leading-none font-normal text-fg-muted">{count} entries</span>
        {comment && <CommentDot comment={comment} />}
      </button>
    );
  }

  const commit = async (el: HTMLInputElement | null, moveDown = false) => {
    const text = draftRef.current;
    if (text === null) {
      if (moveDown) focusCell(scope, row + 1, col);
      return;
    }
    draftRef.current = null; // claimed: a second call (blur after Enter) sees nothing to save
    const okay = await onCommit(line, day, text);
    if (okay) {
      setDraft(null);
      setBad(false);
      if (moveDown) focusCell(scope, row + 1, col);
    } else {
      setDraft(text);
      setBad(true);
      el?.focus();
    }
  };

  return (
    <div className="relative">
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        data-scope={scope}
        data-line={line.key}
        data-day={day}
        data-cell={`${scope}:${row}:${col}`}
        disabled={disabled}
        value={draft ?? shown}
        placeholder={future || disabled ? "" : boxed ? "0:00" : "·"}
        aria-label={label}
        aria-invalid={bad || undefined}
        title={team ? "Entered by your supervisor" : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setBad(false);
        }}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => void commit(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commit(e.currentTarget, true);
          } else if (e.key === "Escape") {
            setDraft(null);
            setBad(false);
            e.currentTarget.blur();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            focusCell(scope, row + 1, col);
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            focusCell(scope, row - 1, col);
          }
        }}
        className={cn(
          "h-10 w-full rounded-md border bg-transparent px-1 text-center text-sm tnum transition-colors outline-none placeholder:text-muted/60",
          boxed ? "h-11 border-border bg-surface" : "border-transparent hover:border-border",
          "focus:border-primary focus:bg-surface focus:ring-2 focus:ring-primary/20",
          minutes ? "font-medium text-fg" : "text-fg-muted",
          team && "bg-info-soft/40",
          disabled && "cursor-not-allowed hover:border-transparent",
          bad && "border-danger bg-danger-soft/40 focus:border-danger focus:ring-danger/20",
        )}
      />
      {comment && <CommentDot comment={comment} />}
    </div>
  );
}

function CommentDot({ comment }: { comment: string }) {
  return <span title={comment} aria-label={`Comment: ${comment}`} role="img" className="absolute top-1 right-1 size-2 rounded-full bg-warning ring-2 ring-surface" />;
}

function focusCell(scope: "g" | "m", row: number, col: number) {
  const el = document.querySelector<HTMLInputElement>(`[data-cell="${scope}:${row}:${col}"]`);
  if (el && !el.disabled) el.focus();
}

function DeviceCell({ day }: { day: WeekDay }) {
  if (day.future) return <span className="text-muted">–</span>;
  const times = punchRange(day.firstIn, day.lastOut);
  if (day.deviceMinutes === null && !day.incomplete) {
    return <span className="text-xs text-muted">{day.weekOff ? "Week off" : "No punches"}</span>;
  }
  return (
    <div className="leading-tight">
      <div className="font-medium tnum">{day.incomplete ? <span className="text-danger">Incomplete</span> : formatMinutes(day.deviceMinutes)}</div>
      {times && <div className="mt-0.5 text-xs text-fg-muted tnum">{times}</div>}
    </div>
  );
}

// ─── Inline "add work" picker (no dialog) ─────────────────────────────────

function AddLineInline({
  mode,
  tasks,
  suggestions,
  projects,
  activities,
  usedKeys,
  onAdd,
  onMore,
}: {
  mode: string;
  tasks: TaskOption[];
  suggestions: WeekView["suggestions"];
  projects: WeekView["projects"];
  activities: WeekView["activities"];
  usedKeys: Set<string>;
  onAdd: (line: Line) => void;
  onMore: () => void;
}) {
  const [projectId, setProjectId] = React.useState("");
  const pm = new Map(projects.map((p) => [p.id, p]));
  const am = new Map(activities.map((a) => [a.id, a]));
  const site = mode === "SITE";

  const projectLine = (pid: string, aid: string | null): Line => {
    const d = describeLine({ taskId: null, projectId: pid || null, activityId: aid, note: null }, pm, am);
    return { key: `p:${pid}:${aid ?? ""}`, kind: "project", taskId: null, projectId: pid || null, activityId: aid, note: null, title: d.title, sub: d.sub, taskStatus: null, cells: {}, total: 0 };
  };

  const pick = (value: string) => {
    if (!value) return;
    if (value.startsWith("t:")) {
      const id = value.slice(2);
      const t = suggestions.find((x) => x.id === id) ?? tasks.find((x) => x.id === id);
      if (!t) return;
      const d = describeLine({ taskId: id, taskTitle: t.title, projectId: t.projectId, activityId: null, note: null }, pm, am);
      onAdd({ key: value, kind: "task", taskId: id, projectId: t.projectId, activityId: null, note: null, title: d.title, sub: d.sub, taskStatus: t.status, cells: {}, total: 0 });
    } else if (value.startsWith("p:")) {
      onAdd(projectLine(value.slice(2), null));
    }
  };

  // Tasks first (this week's suggestions, then the rest), then projects. Rows already on the sheet are left out.
  const seen = new Set<string>();
  const taskOpts = [...suggestions, ...tasks].filter((t) => {
    if (seen.has(t.id) || usedKeys.has(`t:${t.id}`)) return false;
    seen.add(t.id);
    return true;
  });
  const projectOpts = projects.filter((p) => !usedKeys.has(`p:${p.id}:`));
  const more = (
    <Button variant="tertiary" size="sm" onClick={onMore} className="shrink-0">
      More options
    </Button>
  );

  if (site) {
    return (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select aria-label="Site or project" value={projectId} onChange={(e) => {
          const pid = e.target.value;
          setProjectId(pid);
          if (pid && !activities.length) {
            onAdd(projectLine(pid, null));
            setProjectId("");
          }
        }} className="sm:max-w-64">
          <option value="" disabled hidden>+ Add a site or project…</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.code} · {p.name}</option>
          ))}
        </Select>
        {projectId && activities.length > 0 && (
          <Select aria-label="Activity" value="" onChange={(e) => {
            if (!e.target.value) return;
            onAdd(projectLine(projectId, e.target.value));
            setProjectId("");
          }} className="sm:max-w-56" autoFocus>
            <option value="" disabled hidden>Pick the activity…</option>
            {activities.filter((a) => !usedKeys.has(`p:${projectId}:${a.id}`)).map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </Select>
        )}
        {more}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <Select aria-label="Add work to the timesheet" value="" onChange={(e) => pick(e.target.value)} className="sm:max-w-80">
        <option value="" disabled hidden>+ Add a task or project…</option>
        {taskOpts.length > 0 && (
          <optgroup label="My tasks">
            {taskOpts.map((t) => (
              <option key={t.id} value={`t:${t.id}`}>{t.title}</option>
            ))}
          </optgroup>
        )}
        {projectOpts.length > 0 && (
          <optgroup label="Projects">
            {projectOpts.map((p) => (
              <option key={p.id} value={`p:${p.id}`}>{p.code} · {p.name}</option>
            ))}
          </optgroup>
        )}
      </Select>
      {more}
    </div>
  );
}

function DayHeader({ day, logged }: { day: WeekDay; logged: number }) {
  const times = punchRange(day.firstIn, day.lastOut);
  const deviceText = day.incomplete ? "Device: incomplete" : day.deviceMinutes !== null ? `Device ${formatMinutes(day.deviceMinutes)}` : day.weekOff ? null : "No punches";
  return (
    <div className="flex items-start justify-between gap-3 p-4 pb-3">
      <div className="min-w-0">
        <div className="font-semibold">{`${weekdayLong(day.key)}, ${formatShortDate(day.key)}`}</div>
        <div className="mt-0.5 text-[13px] text-fg-muted tnum">
          Logged <span className="font-semibold text-fg">{formatMinutes(logged)}</span>
          {deviceText && <> · {deviceText}</>}
          {times && <span className="block text-xs">{times}</span>}
        </div>
      </div>
      <FlagPill flag={day.flag} logged={day.loggedMinutes} device={day.deviceMinutes} className="shrink-0" />
    </div>
  );
}

// ─── Day panel (phone list, and the day drawer on desktop) ────────────────

function DayPanel({
  day,
  entries,
  editable,
  onEdit,
  onAdd,
  projects,
  activities,
  bare,
}: {
  day: WeekDay;
  entries: WeekEntry[];
  editable: boolean;
  onEdit: (e: WeekEntry) => void;
  onAdd: () => void;
  projects: WeekView["projects"];
  activities: WeekView["activities"];
  bare?: boolean;
}) {
  const pm = new Map(projects.map((p) => [p.id, p]));
  const am = new Map(activities.map((a) => [a.id, a]));
  const times = punchRange(day.firstIn, day.lastOut);
  const deviceText = day.future ? null : day.incomplete ? "Device: incomplete" : day.deviceMinutes !== null ? `Device ${formatMinutes(day.deviceMinutes)}` : day.weekOff ? null : "No punches";
  const body = (
    <>
      <div className={cn("flex items-start justify-between gap-3", bare ? "pb-3" : "p-4 pb-3")}>
        <div className="min-w-0">
          {!bare && <div className="font-semibold">{`${weekdayLong(day.key)}, ${formatShortDate(day.key)}`}</div>}
          <div className="mt-0.5 text-[13px] text-fg-muted tnum">
            Logged <span className="font-semibold text-fg">{formatMinutes(day.loggedMinutes)}</span>
            {deviceText && <> · {deviceText}</>}
            {times && <span className="block text-xs">{times}</span>}
          </div>
        </div>
        {!day.future && <FlagPill flag={day.flag} logged={day.loggedMinutes} device={day.deviceMinutes} className="shrink-0" />}
      </div>
      {entries.length ? (
        <ul className={cn("divide-y divide-border border-t border-border", bare && "-mx-4 sm:-mx-6")}>
          {entries.map((e) => {
            const d = describeLine(entrySeed(e), pm, am);
            if (e.activity && !am.has(e.activity.id)) d.title = [pm.get(e.projectId ?? "")?.name, e.activity.name].filter(Boolean).join(" · ") || d.title;
            const sub = d.kind === "task" ? [d.sub, e.note].filter(Boolean).join(" · ") : d.sub;
            const inner = (
              <>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{d.title}</div>
                  {sub && <div className="truncate text-xs text-fg-muted">{sub}</div>}
                  <SourceTag source={e.source} />
                  {e.approverComment && (
                    <div className="mt-1.5 flex items-start gap-1.5 rounded-md bg-warning-soft px-2 py-1.5 text-xs text-fg">
                      <MessageSquareWarning className="mt-px size-3.5 shrink-0 text-warning" aria-hidden />
                      <span>{e.approverComment}</span>
                    </div>
                  )}
                </div>
                <div className="shrink-0 font-semibold tnum">{formatMinutes(e.minutes)}</div>
                {editable && <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />}
              </>
            );
            return (
              <li key={e.id}>
                {editable ? (
                  <button type="button" onClick={() => onEdit(e)} className={cn("flex min-h-14 w-full items-center gap-3 py-3 text-left hover:bg-subtle/60", bare ? "px-4 sm:px-6" : "px-4")} aria-label={`Edit ${d.title}, ${formatMinutes(e.minutes)}`}>
                    {inner}
                  </button>
                ) : (
                  <div className={cn("flex min-h-14 items-center gap-3 py-3", bare ? "px-4 sm:px-6" : "px-4")}>{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={cn("border-t border-border px-4 py-8 text-center text-sm text-fg-muted", bare && "-mx-4 sm:-mx-6")}>
          {day.future ? "This day hasn't come yet." : day.weekOff ? "Week off. Log time only if you worked." : "Nothing logged for this day."}
        </div>
      )}
      {editable && !day.future && (
        <div className={cn("border-t border-border", bare ? "-mx-4 px-4 pt-3 sm:-mx-6 sm:px-6" : "p-3")}>
          <Button variant="secondary" className="w-full" onClick={onAdd}>
            <Plus /> Add time
          </Button>
        </div>
      )}
    </>
  );
  return bare ? <div>{body}</div> : <Card className="overflow-hidden">{body}</Card>;
}

// ─── Daily summary mode (desktop) ─────────────────────────────────────────

/** QS timesheet on desktop: every line with its project, type of work, item and stage. */
function QsLinesTable({ view, editable, onEdit, onAdd }: { view: WeekView; editable: boolean; onEdit: (e: WeekEntry) => void; onAdd: (day: string) => void }) {
  const pm = new Map(view.projects.map((p) => [p.id, p]));
  const byKind = new Map<string, number>();
  for (const e of view.entries) byKind.set(e.qsKind ?? "", (byKind.get(e.qsKind ?? "") ?? 0) + e.minutes);
  return (
    <Card className="hidden overflow-hidden lg:block">
      {byKind.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 text-sm">
          <span className="text-fg-muted">This {view.days.length === 1 ? "day" : "week"}:</span>
          {[...byKind.entries()].sort((a, b) => b[1] - a[1]).map(([k, m]) => (
            <span key={k || "none"} className="inline-flex items-center gap-1.5">
              {k ? <QsKindChip kind={k} /> : <span className="rounded-full bg-subtle px-2 py-0.5 text-xs text-fg-muted">Other</span>}
              <span className="font-semibold tnum">{formatMinutes(m)}</span>
            </span>
          ))}
        </div>
      )}
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-fg-muted">
            <th className="w-28 px-4 py-3 font-medium">Day</th>
            <th className="w-44 px-3 py-3 font-medium">Project</th>
            <th className="w-32 px-3 py-3 font-medium">Type</th>
            <th className="px-3 py-3 font-medium">Bill / work order / item and what you did</th>
            <th className="w-40 px-3 py-3 font-medium">Stage</th>
            <th className="w-20 px-3 py-3 text-right font-medium">Hours</th>
            <th className="w-36 px-3 py-3 font-medium">Check</th>
            <th className="w-10" />
          </tr>
        </thead>
        <tbody>
          {view.days.map((d) => {
            const es = view.entries.filter((e) => e.workDate === d.key);
            const head = (
              <td rowSpan={Math.max(1, es.length) + (editable && !d.future && es.length ? 1 : 0)} className="border-r border-border px-4 py-3 align-top">
                <div className={cn("font-medium", d.key === view.today && "text-primary")}>{d.key === view.today ? "Today" : weekdayShort(d.key)}</div>
                <div className="text-xs text-fg-muted tnum">{formatShortDate(d.key)}</div>
                {d.loggedMinutes > 0 && <div className="mt-1 text-xs font-semibold tnum">{formatMinutes(d.loggedMinutes)}</div>}
              </td>
            );
            if (!es.length) {
              return (
                <tr key={d.key} className={cn("border-b border-border", d.key === view.today && "bg-primary-soft/30")}>
                  {head}
                  <td colSpan={5} className="px-3 py-3 text-fg-muted">
                    {d.future ? "" : d.weekOff ? "Week off" : "Nothing logged"}
                    {editable && !d.future && (
                      <Button variant="tertiary" size="sm" className="ml-3" onClick={() => onAdd(d.key)}>
                        <Plus /> Add work
                      </Button>
                    )}
                  </td>
                  <td className="px-3 py-3">{!d.future && <FlagPill flag={d.flag} logged={d.loggedMinutes} device={d.deviceMinutes} short />}</td>
                  <td />
                </tr>
              );
            }
            return (
              <React.Fragment key={d.key}>
                {es.map((e, i) => (
                  <tr key={e.id} className={cn("border-b border-border align-top", d.key === view.today && "bg-primary-soft/30")}>
                    {i === 0 && head}
                    <td className="px-3 py-3">{e.projectId ? (pm.get(e.projectId)?.name ?? "Project") : <span className="text-fg-muted">—</span>}</td>
                    <td className="px-3 py-3">{e.qsKind ? <QsKindChip kind={e.qsKind} /> : e.task ? <span className="text-xs text-fg-muted">Task</span> : <span className="text-xs text-fg-muted">Other</span>}</td>
                    <td className="px-3 py-3">
                      <div className="font-medium">{e.qsItem ? qsItemLabel(e.qsItem) : (e.task?.title ?? e.activity?.name ?? "")}</div>
                      {e.note && <div className="mt-0.5 text-fg-muted">{e.note}</div>}
                      {e.approverComment && (
                        <div className="mt-1 flex items-start gap-1 text-xs text-warning">
                          <MessageSquareWarning className="mt-0.5 size-3 shrink-0" aria-hidden /> {e.approverComment}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs">{e.qsKind && e.qsStage ? <span>Moved to <b className="font-medium">{stageLabel(e.qsKind, e.qsStage)}</b></span> : e.qsItem ? <span className="text-fg-muted">{stageLabel(e.qsItem.kind, e.qsItem.stage)}</span> : null}</td>
                    <td className="px-3 py-3 text-right font-semibold tnum">{formatMinutes(e.minutes)}</td>
                    {i === 0 ? (
                      <td rowSpan={es.length + (editable && !d.future ? 1 : 0)} className="px-3 py-3">
                        <FlagPill flag={d.flag} logged={d.loggedMinutes} device={d.deviceMinutes} short />
                      </td>
                    ) : null}
                    <td className="pr-3 py-2">
                      {editable && (
                        <button type="button" onClick={() => onEdit(e)} className="rounded p-1.5 text-fg-muted hover:bg-subtle hover:text-fg" aria-label="Edit this line">
                          <Pencil className="size-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {editable && !d.future && (
                  <tr className={cn("border-b border-border", d.key === view.today && "bg-primary-soft/30")}>
                    <td colSpan={5} className="px-3 py-1.5">
                      <Button variant="tertiary" size="sm" onClick={() => onAdd(d.key)}>
                        <Plus /> Add work
                      </Button>
                    </td>
                    <td />
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

function SummaryTable({ view, editable, onOpenDay }: { view: WeekView; editable: boolean; onOpenDay: (key: string) => void }) {
  return (
    <Card className="hidden overflow-hidden lg:block">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-fg-muted">
            <th className="w-36 px-4 py-3 font-medium">Day</th>
            <th className="px-4 py-3 font-medium">What you did</th>
            <th className="w-24 px-4 py-3 text-right font-medium">Logged</th>
            <th className="w-40 px-4 py-3 font-medium">Device</th>
            <th className="w-56 px-4 py-3 font-medium">Check</th>
            <th className="w-10" />
          </tr>
        </thead>
        <tbody>
          {view.days.map((d) => {
            const es = view.entries.filter((e) => e.workDate === d.key);
            return (
              <tr key={d.key} className={cn("border-b border-border last:border-0", d.key === view.today && "bg-primary-soft/30")}>
                <td className="px-4 py-3">
                  <div className="font-medium">{d.key === view.today ? "Today" : weekdayShort(d.key)}</div>
                  <div className="text-xs text-fg-muted tnum">{formatShortDate(d.key)}</div>
                </td>
                <td className="px-4 py-3">
                  {es.length ? <span className="line-clamp-2">{es.map((e) => e.note).filter(Boolean).join(" · ") || "—"}</span> : <span className="text-fg-muted">{d.future ? "" : d.weekOff ? "Week off" : "Nothing logged"}</span>}
                </td>
                <td className="px-4 py-3 text-right font-semibold tnum">{d.future && !d.loggedMinutes ? "" : formatMinutes(d.loggedMinutes)}</td>
                <td className="px-4 py-3">
                  <DeviceCell day={d} />
                </td>
                <td className="px-4 py-3">{!d.future && <FlagPill flag={d.flag} logged={d.loggedMinutes} device={d.deviceMinutes} />}</td>
                <td className="pr-3">
                  {(editable && !d.future) || es.length ? (
                    <button type="button" onClick={() => onOpenDay(d.key)} className="rounded p-1.5 text-fg-muted hover:bg-subtle hover:text-fg" aria-label={`Open ${dayLabel(d.key)}`}>
                      <ChevronRight className="size-4" />
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

// ─── Summary and status ───────────────────────────────────────────────────

function WeekSummary({ view, logged }: { view: WeekView; logged: number }) {
  const device = view.totals.device;
  const diff = logged - device;
  const flagged = view.days.filter((d) => d.flag === "amber" || d.flag === "red" || d.flag === "incomplete").length;
  const pct = device > 0 ? Math.min(100, Math.round((logged / device) * 100)) : null;
  return (
    <Card className="p-4">
      <div className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
        <Metric label="Logged" value={formatMinutes(logged)} hint={view.days.length > 1 ? `${view.days.filter((d) => d.loggedMinutes > 0).length} of ${view.days.filter((d) => !d.weekOff).length} working days` : undefined} />
        <Metric label="Device hours" value={device ? formatMinutes(device) : "—"} hint={device ? "Gross, first in to last out" : "No punches yet"} />
        <Metric
          label={diff >= 0 ? "Logged above device" : "Logged below device"}
          value={device ? formatMinutes(Math.abs(diff)) : "—"}
          tone={!device ? "default" : diff > view.policy.redOverMinutes ? "danger" : -diff > view.policy.amberGapMinutes * Math.max(1, view.days.filter((d) => d.deviceMinutes !== null).length) ? "warning" : "default"}
        />
        <Metric label="Days to check" value={flagged} tone={flagged ? "warning" : "success"} hint={flagged ? "Amber, red or missing punch" : "All days match"} />
      </div>
      {pct !== null && (
        <div className="mt-4">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-subtle" role="img" aria-label={`Logged ${pct}% of device hours`}>
            <span className={cn("h-full rounded-full", diff > view.policy.redOverMinutes ? "bg-danger" : "bg-primary")} style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-1 text-xs text-fg-muted tnum">Logged {pct}% of device hours</div>
        </div>
      )}
    </Card>
  );
}

function Banner({ tone, icon: Icon, title, children, action }: { tone: "info" | "warning" | "success" | "neutral"; icon: React.ComponentType<{ className?: string }>; title: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode }) {
  const t = {
    info: "border-info/30 bg-info-soft [&_.ic]:text-info",
    warning: "border-warning/40 bg-warning-soft [&_.ic]:text-warning",
    success: "border-success/30 bg-success-soft [&_.ic]:text-success",
    neutral: "border-border bg-subtle [&_.ic]:text-fg-muted",
  }[tone];
  return (
    <div role="status" className={cn("flex flex-col gap-3 rounded-[10px] border p-4 sm:flex-row sm:items-start", t)}>
      <Icon className="ic mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{title}</div>
        {children ? <div className="mt-1 text-sm text-fg">{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function StatusBanner({ view, extras, readOnly, commentCount }: { view: WeekView; extras: TimesheetExtras | null; readOnly: boolean; commentCount: number }) {
  const { pending, call } = useRunner();
  const s = view.sheet;
  const who = view.approver?.name;
  if (view.status === "SUBMITTED" && s) {
    return (
      <Banner
        tone="info"
        icon={Clock}
        title={readOnly ? `Waiting for approval${who ? ` from ${who}` : ""}` : `Waiting for approval${who ? ` from ${who}` : ""}`}
        action={
          !readOnly && view.role.self ? (
            <Button variant="secondary" disabled={pending} onClick={() => call(() => withdrawTimesheetAction(s.id))}>
              <Undo2 /> {pending ? "Withdrawing…" : "Withdraw"}
            </Button>
          ) : null
        }
      >
        <p>
          Submitted {istDateTime(s.submittedAt)}
          {!readOnly ? ". You can withdraw it to make changes while it's waiting." : "."}
        </p>
        {s.employeeNote && <p className="mt-1 text-fg-muted">Note: &ldquo;{s.employeeNote}&rdquo;</p>}
      </Banner>
    );
  }
  if (view.status === "RETURNED") {
    const unlocked = extras?.unlockReason && extras.unlockedAt;
    return (
      <Banner tone="warning" icon={unlocked ? RotateCcw : MessageSquareWarning} title={unlocked ? "HR Admin unlocked this week" : `Rejected${who ? ` by ${who}` : ""}`}>
        {unlocked && <p>Reason: &ldquo;{extras.unlockReason}&rdquo;</p>}
        {s?.approverComment && !unlocked && <p className="rounded-md bg-surface/70 px-3 py-2 text-[15px] leading-6">&ldquo;{s.approverComment}&rdquo;</p>}
        {!readOnly && (
          <p className="mt-2 text-fg-muted">
            {commentCount ? `${commentCount} ${commentCount === 1 ? "line has a comment" : "lines have comments"}. ` : ""}Fix what&rsquo;s needed, then press Resubmit.
          </p>
        )}
      </Banner>
    );
  }
  if (view.status === "APPROVED" && s) {
    return (
      <Banner tone="success" icon={Lock} title={`Approved${extras?.approvedByName ? ` by ${extras.approvedByName}` : who ? ` by ${who}` : ""}${s.approvedAt ? ` on ${formatShortDate(new Date(new Date(s.approvedAt).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10), true)}` : ""}`}>
        <p>This {view.days.length === 1 ? "day" : "week"} is locked. {readOnly ? "HR Admin can unlock it with a reason." : "Ask HR Admin if something needs to change."}</p>
        {s.approverComment && <p className="mt-1 text-fg-muted">Comment: &ldquo;{s.approverComment}&rdquo;</p>}
      </Banner>
    );
  }
  if (view.status === "WITHDRAWN" && !readOnly) {
    return (
      <Banner tone="neutral" icon={Info} title="You withdrew this week">
        Make your changes and submit again when it&rsquo;s ready.
      </Banner>
    );
  }
  if (!readOnly && view.status === "DRAFT" && view.range.toKey < view.today && view.totals.logged > 0) {
    return (
      <Banner tone="neutral" icon={Info} title="Not submitted yet">
        This {view.days.length === 1 ? "day" : "week"} is over. Check the hours and submit it for approval.
      </Banner>
    );
  }
  return null;
}

// ─── Submit ───────────────────────────────────────────────────────────────

function SubmitSheet({ open, onOpenChange, view }: { open: boolean; onOpenChange: (o: boolean) => void; view: WeekView }) {
  const { pending, call } = useRunner();
  const [note, setNote] = React.useState(view.sheet?.employeeNote ?? "");
  const [err, setErr] = React.useState<string | null>(null);
  const red = view.days.filter((d) => d.flag === "red");
  const amber = view.days.filter((d) => d.flag === "amber");
  const missing = view.days.filter((d) => d.flag === "incomplete");
  const empty = view.days.filter((d) => !d.future && !d.weekOff && d.loggedMinutes === 0);
  const noteRequired = view.policy.requireNoteOnRed && red.length > 0;
  const resubmit = view.status === "RETURNED";
  const submit = () => {
    if (noteRequired && !note.trim()) {
      setErr("Add a note: you logged more than the device hours on some days.");
      return;
    }
    call(() => submitTimesheetAction(view.range.fromKey, note.trim() || null), {
      success: view.approver ? `Sent to ${view.approver.name} for approval.` : "Submitted and approved: you have no reporting manager set.",
      onOk: () => onOpenChange(false),
      onError: (r) => setErr(r.fieldErrors?.note?.[0] ?? null),
    });
  };
  const list = (ds: WeekDay[]) => ds.map((d) => dayLabel(d.key)).join(", ");
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title={resubmit ? "Resubmit for approval" : view.days.length === 1 ? "Submit this day" : "Submit this week"}
        description={view.days.length === 1 ? dayLabel(view.range.fromKey) : `${formatShortDate(view.range.fromKey)} – ${formatShortDate(view.range.toKey, true)}`}
        footer={
          <Button className="w-full" onClick={submit} disabled={pending}>
            <Send /> {pending ? "Submitting…" : resubmit ? "Resubmit" : "Submit for approval"}
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 rounded-[10px] border border-border p-4">
            <Metric label="Logged" value={formatMinutes(view.totals.logged)} />
            <Metric label="Device hours" value={view.totals.device ? formatMinutes(view.totals.device) : "—"} />
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Before you send</h3>
            {red.length === 0 && amber.length === 0 && missing.length === 0 && empty.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-success">
                <CheckCircle2 className="size-4" aria-hidden /> Every day matches the device hours.
              </p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {red.length > 0 && <CheckRow tone="danger" text={`More than device on ${list(red)}`} />}
                {amber.length > 0 && <CheckRow tone="warning" text={`Less than device on ${list(amber)}`} />}
                {missing.length > 0 && <CheckRow tone="danger" text={`Missing punch on ${list(missing)}`} />}
                {empty.length > 0 && <CheckRow tone="neutral" text={`${list(empty)} ${empty.length === 1 ? "has" : "have"} no entries`} />}
              </ul>
            )}
            <p className="text-xs text-fg-muted">These don&rsquo;t stop you submitting. Your approver sees the same flags.</p>
          </div>

          <Field label="Note for your approver" htmlFor="ts-submit-note" required={noteRequired} error={err ?? undefined} hint={noteRequired ? "Needed because some days are above device hours." : "Optional"}>
            <Textarea id="ts-submit-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={red.length ? "e.g. Worked at the client's site after punching out" : ""} aria-invalid={!!err} />
          </Field>

          <p className="rounded-[10px] bg-subtle px-3 py-2.5 text-sm text-fg-muted">
            {view.approver ? (
              <>
                Goes to <span className="font-medium text-fg">{view.approver.name}</span> for approval. You can withdraw it while it&rsquo;s waiting.
              </>
            ) : (
              "You have no reporting manager set, so this will be approved straight away."
            )}
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function CheckRow({ tone, text }: { tone: "danger" | "warning" | "neutral"; text: string }) {
  return (
    <li className="flex items-start gap-2">
      <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", tone === "danger" ? "bg-danger" : tone === "warning" ? "bg-warning" : "border border-muted")} />
      <span>{text}</span>
    </li>
  );
}

/** Shown when timesheets are off or the login has no employee record. */
export function TimesheetEmpty({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <Card>
      <EmptyState icon={Clock} title={title} action={action} />
    </Card>
  );
}
