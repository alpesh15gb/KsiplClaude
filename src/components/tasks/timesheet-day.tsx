"use client";

// Visual day timeline for "My timesheet": the person's shift (say 9 am to
// 6 pm) is one big box, and they fill it with coloured blocks of work. Parts
// of the shift not filled yet show as "Not logged" gaps that open a new block
// with one tap. The attendance punch window runs alongside as a green bar. Click or tap an empty spot (or drag with
// a mouse) to make a block, then pick the work. Click a block to change or
// remove it. Hours typed in the week grid without a time show in a list under
// the day and can be placed on it. Same entries and approvals as the grid.
import * as React from "react";
import { Clock, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { formatMinutes } from "@/lib/services/tasks/core";
import { deleteEntryAction, saveEntryAction } from "@/app/(app)/timesheets/actions";
import { formatShortDate } from "./shared";
import { DOT_CLASS, FlagPill, dayDot, describeLine, lineKeyOf, punchRange, weekdayLong, weekdayShort, type TaskOption, type WeekEntry, type WeekView } from "./timesheet-common";
import { useRunner } from "./timesheet-client";
import { STEP, clockLabel, firstFreeStart, hhmmToMinutes, shiftGaps, shiftMinutes, visibleWindow } from "./timesheet-day-core";

const ROW_PX = 14; // height of one 15-minute row
const PALETTE = [
  "bg-primary-soft border-primary/50 text-fg",
  "bg-info-soft border-info/50 text-fg",
  "bg-teal-soft border-teal/50 text-fg",
  "bg-purple-soft border-purple/50 text-fg",
  "bg-pink-soft border-pink/50 text-fg",
  "bg-success-soft border-success/50 text-fg",
];

type Draft = { id?: string; start: number; end: number; work: string; note: string };

type Props = {
  view: WeekView;
  tasks: TaskOption[];
  editable: boolean;
  dayKey: string;
  onDayChange: (key: string) => void;
};

export function DayTimeline({ view, tasks, editable, dayKey, onDayChange }: Props) {
  const day = view.days.find((d) => d.key === dayKey) ?? view.days[0];
  const entries = view.entries.filter((e) => e.workDate === day.key);
  const timed = entries.filter((e) => e.startMinute !== null);
  const untimed = entries.filter((e) => e.startMinute === null);
  const shift = shiftMinutes(view.shift);
  const { from, to } = visibleWindow(day, entries, shift);
  const gaps = day.weekOff ? [] : shiftGaps(shift, timed);
  const canEdit = editable && !day.future;
  const mode = view.policy.mode;
  const pm = new Map(view.projects.map((p) => [p.id, p]));
  const am = new Map(view.activities.map((a) => [a.id, a]));

  // One colour per kind of work, stable across the week.
  const colourKeys = [...new Set(view.entries.map((e) => lineKeyOf(e)))];
  const colourOf = (e: WeekEntry) => PALETTE[Math.max(0, colourKeys.indexOf(lineKeyOf(e))) % PALETTE.length];
  const titleOf = (e: WeekEntry) => {
    const d = describeLine({ taskId: e.task?.id ?? null, taskTitle: e.task?.title, projectId: e.projectId, activityId: e.activity?.id ?? null, note: e.note }, pm, am);
    if (e.activity && !am.has(e.activity.id)) d.title = [pm.get(e.projectId ?? "")?.name, e.activity.name].filter(Boolean).join(" · ") || d.title;
    return d.title;
  };
  const workOf = (e: WeekEntry) => (e.task ? `t:${e.task.id}` : e.projectId || e.activity ? `p:${e.projectId ?? ""}:${e.activity?.id ?? ""}` : "n:");

  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [editing, setEditing] = React.useState<WeekEntry | null>(null);
  const [drag, setDrag] = React.useState<{ a: number; b: number } | null>(null);
  const colRef = React.useRef<HTMLDivElement>(null);
  // The "now" line; read on the client after mount so server and client render the same.
  const [nowMs, setNowMs] = React.useState<number | null>(null);
  React.useEffect(() => {
    const first = setTimeout(() => setNowMs(Date.now()), 0);
    const every = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);

  // The work last used today (or this week) is the default for a new block.
  const lastWork = (() => {
    const src = [...entries].sort((a, b) => (b.startMinute ?? 0) - (a.startMinute ?? 0))[0] ?? view.entries.at(-1);
    return src ? workOf(src) : "";
  })();

  const others = (exceptId?: string) => timed.filter((e) => e.id !== exceptId);
  const nextBlockAfter = (min: number, exceptId?: string) => others(exceptId).filter((e) => e.startMinute! >= min).reduce((m, e) => Math.min(m, e.startMinute!), 1440);
  const insideBlock = (min: number) => timed.some((e) => min >= e.startMinute! && min < e.startMinute! + e.minutes);

  const minuteAt = (clientY: number) => {
    const r = colRef.current!.getBoundingClientRect();
    const raw = from + ((clientY - r.top) / ROW_PX) * STEP;
    return Math.max(from, Math.min(to - STEP, Math.floor(raw / STEP) * STEP));
  };

  const openNew = (start: number, end: number) => {
    const limit = nextBlockAfter(start);
    setEditing(null);
    setDraft({ start, end: Math.max(start + STEP, Math.min(end, limit)), work: lastWork, note: "" });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!canEdit || e.button !== 0) return;
    const m = minuteAt(e.clientY);
    if (insideBlock(m)) return;
    if (e.pointerType === "mouse") {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setDrag({ a: m, b: m });
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    setDrag({ a: drag.a, b: minuteAt(e.clientY) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!canEdit) return;
    if (drag) {
      const lo = Math.min(drag.a, drag.b);
      const hi = Math.max(drag.a, drag.b) + STEP;
      setDrag(null);
      // A plain click (no drag) makes a one-hour block, like a tap on a phone.
      openNew(lo, hi - lo <= STEP ? lo + 60 : hi);
      return;
    }
    if (e.pointerType !== "mouse") {
      const m = minuteAt(e.clientY);
      if (!insideBlock(m)) openNew(m, m + 60);
    }
  };

  const openEdit = (e: WeekEntry) => {
    if (!canEdit) return;
    const start = e.startMinute ?? firstFreeStart(others(e.id), e.minutes, shift.start) ?? 0;
    setEditing(e);
    setDraft({ id: e.id, start, end: Math.min(1440, start + e.minutes), work: workOf(e), note: e.note ?? "" });
  };

  const pin = hhmmToMinutes(day.firstIn);
  const pout = hhmmToMinutes(day.lastOut);
  const nowMin = day.key === view.today && nowMs !== null ? (() => {
    const d = new Date(nowMs + 5.5 * 3600_000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  })() : null;
  const punchEnd = pout ?? (pin !== null && nowMin !== null ? Math.max(pin, nowMin) : null);
  const y = (min: number) => ((min - from) / STEP) * ROW_PX;
  const hours = Array.from({ length: (to - from) / 60 + 1 }, (_, i) => from + i * 60);
  const loggedToday = entries.reduce((s, e) => s + e.minutes, 0);

  return (
    <div className="flex flex-col gap-3">
      {/* Day strip */}
      {view.days.length > 1 && (
        <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Day">
          {view.days.map((d) => {
            const active = d.key === day.key;
            return (
              <button
                key={d.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onDayChange(d.key)}
                className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[10px] border text-xs transition-colors", active ? "border-primary bg-primary-soft text-primary" : "border-transparent text-fg-muted hover:bg-subtle")}
                aria-label={`${weekdayLong(d.key)}${d.loggedMinutes ? `, ${formatMinutes(d.loggedMinutes)} logged` : ""}`}
              >
                <span className={cn(d.key === view.today && "font-semibold")}>{weekdayShort(d.key).slice(0, 3)}</span>
                <span className={cn("text-base font-semibold tnum", active ? "text-primary" : "text-fg", d.future && "text-muted")}>{Number(d.key.slice(8, 10))}</span>
                <span className="text-[10px] tnum">{d.loggedMinutes ? formatMinutes(d.loggedMinutes) : ""}</span>
                <span aria-hidden className={cn("size-1.5 rounded-full", DOT_CLASS[dayDot(d)])} />
              </button>
            );
          })}
        </div>
      )}

      <Card className="overflow-hidden">
        {/* Day summary */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4">
          <div className="min-w-0">
            <div className="font-semibold">{`${weekdayLong(day.key)}, ${formatShortDate(day.key)}`}</div>
            <div className="mt-0.5 text-[13px] text-fg-muted tnum">
              Shift {clockLabel(shift.start)}–{shift.end === 1440 ? "12:00 am" : clockLabel(shift.end)}
              {!view.shift.assigned && " (no shift set)"} · Logged <span className="font-semibold text-fg">{formatMinutes(loggedToday)}</span>
              {gaps.length > 0 && !day.weekOff && <> · <span className="text-warning">{formatMinutes(gaps.reduce((t, g) => t + g.end - g.start, 0))} of the shift not logged</span></>}
              {day.deviceMinutes !== null && <> · Device {formatMinutes(day.deviceMinutes)}</>}
              {punchRange(day.firstIn, day.lastOut) && <span className="block text-xs">{punchRange(day.firstIn, day.lastOut)}</span>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!day.future && <FlagPill flag={day.flag} logged={day.loggedMinutes} device={day.deviceMinutes} />}
            {canEdit && timed.length === 0 && !day.weekOff && (
              <Button variant="secondary" size="sm" onClick={() => openNew(shift.start, shift.end)}>
                <Clock /> Whole shift on one job
              </Button>
            )}
            {canEdit && (
              <Button size="sm" onClick={() => {
                const s = gaps[0]?.start ?? firstFreeStart(timed, 60, shift.start);
                if (s === null || s === undefined) toast.error("The day is full.");
                else openNew(s, gaps[0] && gaps[0].start === s ? Math.min(gaps[0].end, s + 60) : s + 60);
              }}>
                <Plus /> Add a block
              </Button>
            )}
          </div>
        </div>

        {day.future ? (
          <div className="px-4 py-10 text-center text-sm text-fg-muted">This day hasn&apos;t come yet.</div>
        ) : (
          <div className="flex select-none">
            {/* Hour labels */}
            <div className="relative w-16 shrink-0 border-r border-border" style={{ height: y(to) }} aria-hidden>
              {hours.map((h) => (
                <div key={h} className="absolute right-2 -translate-y-1/2 text-[11px] text-fg-muted tnum" style={{ top: y(h) }}>
                  {h < 1440 && h > from ? clockLabel(h).replace(":00", "") : ""}
                </div>
              ))}
            </div>

            {/* The day */}
            <div
              ref={colRef}
              className={cn("relative flex-1", canEdit && "cursor-crosshair touch-pan-y")}
              style={{ height: y(to) }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              role={canEdit ? "application" : undefined}
              aria-label={canEdit ? "Day timeline. Click or tap an empty time to add a block of work." : "Day timeline"}
            >
              {hours.map((h) => (
                <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-border" style={{ top: y(h) }} />
              ))}
              {hours.slice(0, -1).map((h) => (
                <div key={`h${h}`} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/50" style={{ top: y(h + 30) }} />
              ))}

              {/* Outside the shift is greyed; the shift itself is one framed box */}
              <div className="pointer-events-none absolute inset-x-0 top-0 bg-subtle/70" style={{ height: y(shift.start) }} />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-subtle/70" style={{ top: y(shift.end) }} />
              <div className="pointer-events-none absolute right-3 left-0 rounded-md border-2 border-primary/50" style={{ top: y(shift.start), height: y(shift.end) - y(shift.start) }}>
                <span className="absolute -top-2.5 left-2 rounded bg-surface px-1.5 text-[11px] font-semibold text-primary-text">
                  Shift {clockLabel(shift.start)}–{shift.end === 1440 ? "12:00 am" : clockLabel(shift.end)}
                </span>
              </div>

              {/* Parts of the shift not logged yet: tap to fill */}
              {canEdit &&
                gaps.map((g) => (
                  <button
                    key={`gap-${g.start}`}
                    type="button"
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onPointerUp={(ev) => ev.stopPropagation()}
                    onClick={() => openNew(g.start, g.end)}
                    className="absolute right-5 left-2 flex items-center justify-center rounded-md border border-dashed border-warning/60 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,var(--warning-50)_6px,var(--warning-50)_12px)] text-xs font-medium text-fg-muted hover:border-warning hover:text-fg"
                    style={{ top: y(g.start) + 2, height: Math.max(ROW_PX, y(g.end) - y(g.start) - 4) }}
                    aria-label={`Not logged, ${clockLabel(g.start)} to ${clockLabel(g.end)}. Add work for this time.`}
                  >
                    {y(g.end) - y(g.start) >= 28 ? <span><Plus className="mr-1 inline size-3.5" aria-hidden />Not logged · {clockLabel(g.start)}–{g.end === 1440 ? "12:00 am" : clockLabel(g.end)}</span> : <Plus className="size-3.5" aria-hidden />}
                  </button>
                ))}

              {/* Attendance punch window */}
              {pin !== null && punchEnd !== null && punchEnd > pin && (
                <div className={cn("pointer-events-none absolute right-0 w-2 rounded-full", pout !== null ? "bg-success" : "bg-warning")} style={{ top: y(pin), height: y(punchEnd) - y(pin) }} title={punchRange(day.firstIn, day.lastOut) ?? undefined} />
              )}
              {pin !== null && (
                <div className="pointer-events-none absolute right-3 -translate-y-full text-[10px] font-medium text-success" style={{ top: y(pin) }}>
                  In {clockLabel(pin)}
                </div>
              )}
              {pout !== null && (
                <div className="pointer-events-none absolute right-3 text-[10px] font-medium text-success" style={{ top: y(pout) }}>
                  Out {clockLabel(pout)}
                </div>
              )}
              {nowMin !== null && nowMin >= from && nowMin <= to && (
                <div className="pointer-events-none absolute inset-x-0 border-t-2 border-danger/70" style={{ top: y(nowMin) }} aria-hidden />
              )}

              {/* Drag preview */}
              {drag && (
                <div className="pointer-events-none absolute inset-x-1 rounded-md border-2 border-dashed border-primary bg-primary-soft/60" style={{ top: y(Math.min(drag.a, drag.b)), height: y(Math.max(drag.a, drag.b) + STEP) - y(Math.min(drag.a, drag.b)) }} />
              )}

              {/* Blocks */}
              {timed.map((e) => {
                const top = y(e.startMinute!);
                const h = Math.max(ROW_PX, y(e.startMinute! + e.minutes) - top);
                return (
                  <button
                    key={e.id}
                    type="button"
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onPointerUp={(ev) => ev.stopPropagation()}
                    onClick={() => openEdit(e)}
                    disabled={!canEdit}
                    className={cn("absolute right-4 left-1 overflow-hidden rounded-md border px-2 text-left shadow-sm", colourOf(e), canEdit ? "hover:ring-2 hover:ring-primary/30" : "cursor-default")}
                    style={{ top, height: h }}
                    aria-label={`${titleOf(e)}, ${clockLabel(e.startMinute!)} to ${clockLabel(e.startMinute! + e.minutes)}, ${formatMinutes(e.minutes)}`}
                  >
                    <div className={cn("flex gap-2", h < 36 ? "items-center" : "flex-col gap-0 pt-1")}>
                      <span className="truncate text-[13px] font-medium">{titleOf(e)}</span>
                      <span className="shrink-0 text-[11px] text-fg-muted tnum">
                        {clockLabel(e.startMinute!)}–{clockLabel(e.startMinute! + e.minutes)} · {formatMinutes(e.minutes)}
                      </span>
                    </div>
                    {e.approverComment && <span className="absolute top-1 right-1 size-2 rounded-full bg-warning" title={e.approverComment} />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Hours logged without a time of day (typed in the week grid, or older entries) */}
        {untimed.length > 0 && (
          <div className="border-t border-border p-4">
            <div className="mb-2 text-[13px] font-medium">Logged without a time</div>
            <ul className="flex flex-col gap-1.5">
              {untimed.map((e) => (
                <li key={e.id}>
                  <button type="button" disabled={!canEdit} onClick={() => openEdit(e)} className={cn("flex min-h-11 w-full items-center gap-3 rounded-md border px-3 text-left text-sm", colourOf(e))}>
                    <span className="min-w-0 flex-1 truncate font-medium">{titleOf(e)}</span>
                    <span className="shrink-0 tnum">{formatMinutes(e.minutes)}</span>
                    {canEdit && <span className="shrink-0 text-xs text-primary-text">Place on the day</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {canEdit && timed.length === 0 && untimed.length === 0 && (
          <div className="border-t border-border px-4 py-3 text-center text-sm text-fg-muted">Tap a part of your shift to say what you worked on, or drag across the hours with a mouse. The green bar is when the device saw you.</div>
        )}
      </Card>

      <Sheet open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        {draft && (
          <BlockForm
            key={`${draft.id ?? "new"}-${draft.start}`}
            draft={draft}
            entry={editing}
            dayKey={day.key}
            mode={mode}
            view={view}
            tasks={tasks}
            nextBlock={nextBlockAfter(draft.start, draft.id)}
            onDone={() => setDraft(null)}
          />
        )}
      </Sheet>
    </div>
  );
}

// ─── The block form (bottom sheet on phones, side sheet on desktop) ───────

function timeOptions(from: number, to: number) {
  const out: number[] = [];
  for (let m = from; m <= to; m += STEP) out.push(m);
  return out;
}

function BlockForm({ draft, entry, dayKey, mode, view, tasks, nextBlock, onDone }: { draft: Draft; entry: WeekEntry | null; dayKey: string; mode: string; view: WeekView; tasks: TaskOption[]; nextBlock: number; onDone: () => void }) {
  const { pending, call } = useRunner();
  const [start, setStart] = React.useState(draft.start);
  const [end, setEnd] = React.useState(draft.end);
  const [work, setWork] = React.useState(draft.work);
  const [note, setNote] = React.useState(draft.note);
  const [err, setErr] = React.useState<string | null>(null);
  const site = mode === "SITE";
  const summary = mode === "DAILY_SUMMARY";

  // Work options: this week's tasks first, then projects (with each activity for site timesheets).
  const seen = new Set<string>();
  const taskOpts = [...view.suggestions, ...tasks].filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  if (entry?.task && !seen.has(entry.task.id)) taskOpts.unshift({ id: entry.task.id, title: entry.task.title, status: entry.task.status, projectId: entry.projectId, estimatedMinutes: null } as TaskOption);
  const projectOpts = site && view.activities.length
    ? view.projects.flatMap((p) => view.activities.map((a) => ({ value: `p:${p.id}:${a.id}`, label: `${p.name} · ${a.name}` })))
    : view.projects.map((p) => ({ value: `p:${p.id}:`, label: `${p.code} · ${p.name}` }));

  const save = () => {
    const minutes = end - start;
    if (minutes < STEP) return setErr("The end time must be after the start time.");
    if (start + minutes > nextBlock) return setErr(`That overlaps the next block, which starts at ${clockLabel(nextBlock)}.`);
    let taskId: string | null = null;
    let projectId: string | null = null;
    let activityTypeId: string | null = null;
    if (work.startsWith("t:")) taskId = work.slice(2);
    else if (work.startsWith("p:")) {
      const [, p, a] = work.split(":");
      projectId = p || null;
      activityTypeId = a || null;
    }
    if (summary && !note.trim()) return setErr("Write a line about what you did.");
    if (!summary && !taskId && !projectId && !activityTypeId && !note.trim()) return setErr(site ? "Pick the site and activity." : "Pick a task or project, or write what you worked on.");
    setErr(null);
    call(
      () =>
        saveEntryAction({
          id: draft.id ?? null,
          workDate: dayKey,
          minutes,
          startMinute: start,
          taskId: summary ? null : taskId,
          projectId: summary ? null : projectId,
          activityTypeId: summary ? null : activityTypeId,
          note: note.trim() || null,
          billable: entry?.billable ?? null,
        }),
      { success: `Logged ${clockLabel(start)}–${clockLabel(end)} (${formatMinutes(minutes)}).`, onOk: onDone, onError: (r) => setErr(r.error) },
    );
  };

  const remove = async () => {
    if (!draft.id) return;
    const r = await deleteEntryAction(draft.id);
    if (r.ok) {
      toast.success("Block removed.");
      onDone();
    } else toast.error(r.error);
  };

  const starts = timeOptions(0, 1440 - STEP);
  const ends = timeOptions(start + STEP, Math.min(1440, nextBlock));
  return (
    <SheetContent
      title={draft.id ? "Change this block" : "Add a block of work"}
      description={`${weekdayLong(dayKey)}, ${formatShortDate(dayKey)} · ${formatMinutes(Math.max(0, end - start))}`}
      footer={
        <div className="flex gap-2">
          {draft.id && (
            <Button variant="secondary" onClick={remove} disabled={pending} aria-label="Remove this block">
              <Trash2 /> Remove
            </Button>
          )}
          <Button className="flex-1" onClick={save} disabled={pending}>
            {draft.id ? "Save" : "Add block"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">
            <Select value={start} onChange={(e) => {
              const s = Number(e.target.value);
              setStart(s);
              if (end <= s) setEnd(Math.min(1440, s + 60));
            }}>
              {starts.map((m) => (
                <option key={m} value={m}>{clockLabel(m)}</option>
              ))}
            </Select>
          </Field>
          <Field label="To">
            <Select value={end} onChange={(e) => setEnd(Number(e.target.value))}>
              {(ends.includes(end) ? ends : [...ends, end].sort((a, b) => a - b)).map((m) => (
                <option key={m} value={m}>{m === 1440 ? "12:00 am (midnight)" : clockLabel(m)}</option>
              ))}
            </Select>
          </Field>
        </div>

        {!summary && (
          <Field label={site ? "Site and activity" : "Work"}>
            <Select value={work} onChange={(e) => setWork(e.target.value)}>
              <option value="" disabled hidden>{site ? "Pick the site and activity…" : "Pick a task or project…"}</option>
              {!site && taskOpts.length > 0 && (
                <optgroup label="My tasks">
                  {taskOpts.map((t) => (
                    <option key={t.id} value={`t:${t.id}`}>{t.title}</option>
                  ))}
                </optgroup>
              )}
              {projectOpts.length > 0 && (
                <optgroup label={site ? "Sites" : "Projects"}>
                  {projectOpts.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </optgroup>
              )}
              {!site && <option value="n:">Other work (write it below)</option>}
            </Select>
          </Field>
        )}

        <Field label={summary ? "What you did" : "Note (optional)"}>
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={summary ? "Shuttering for slab, 2nd floor" : "Anything your supervisor should know"} />
        </Field>
        {err && <p className="text-sm text-danger" role="alert">{err}</p>}
      </div>
    </SheetContent>
  );
}
