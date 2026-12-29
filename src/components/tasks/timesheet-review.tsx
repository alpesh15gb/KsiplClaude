"use client";

// The approver's card for one person's week (spec §8.3): totals, flags, hours
// by project and by type of work, every line they worked on, the employee's note,
// then Approve (one tap) or Reject (reason required, optional comments on lines),
// and the approval history. HR Admin can unlock an approved week.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, LockOpen, MessageSquarePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { formatMinutes } from "@/lib/services/tasks/core";
import { decideTimesheetAction, unlockTimesheetAction } from "@/app/(app)/timesheets/actions";
import { PersonChip, TimesheetStatusPill } from "./shared";
import { TimesheetHistory, type HistoryRow } from "./timesheet-history";
import { QsKindChip } from "./timesheet-qs-tone";
import { qsKindShort, stageLabel } from "@/shared/qs";
import { Metric, dayLabel, describeLine,
  entrySeed, istDateTime, type WeekView } from "./timesheet-common";

export function TimesheetReview({ view, backHref, history = [] }: { view: WeekView; backHref: string; history?: HistoryRow[] }) {
  const router = useRouter();
  const [returnOpen, setReturnOpen] = React.useState(false);
  const [unlockOpen, setUnlockOpen] = React.useState(false);
  const [pending, start] = React.useTransition();
  const s = view.sheet;
  const canDecide = !!s && view.status === "SUBMITTED" && view.role.canApprove;
  const canUnlock = !!s && view.status === "APPROVED" && view.role.canUnlock;

  const pm = new Map(view.projects.map((p) => [p.id, p]));
  const byProject = new Map<string, number>();
  for (const e of view.entries) {
    const label = e.projectId ? (pm.get(e.projectId)?.name ?? "Project") : e.task ? "Tasks without a project" : "No project";
    byProject.set(label, (byProject.get(label) ?? 0) + e.minutes);
  }
  const projectRows = [...byProject.entries()].sort((a, b) => b[1] - a[1]);
  const byKind = new Map<string, number>();
  for (const e of view.entries) {
    const k = e.qsKind ? qsKindShort(e.qsKind) : e.task ? "Tasks" : e.activity ? e.activity.name : "Other work";
    byKind.set(k, (byKind.get(k) ?? 0) + e.minutes);
  }
  const kindRows = [...byKind.entries()].sort((a, b) => b[1] - a[1]);
  const am = new Map(view.activities.map((a) => [a.id, a]));
  const red = view.days.filter((d) => d.flag === "red");
  const amber = view.days.filter((d) => d.flag === "amber");
  const missing = view.days.filter((d) => d.flag === "incomplete");
  const empty = view.days.filter((d) => !d.future && !d.weekOff && d.loggedMinutes === 0);
  const holiday = view.days.filter((d) => d.weekOff && d.loggedMinutes > 0);

  const approve = () =>
    start(async () => {
      try {
        const r = await decideTimesheetAction({ sheetId: s!.id, decision: "approve" });
        if (r.ok) {
          toast.success(`Approved ${view.person.name}'s timesheet.`);
          router.push(backHref);
        } else toast.error(r.error);
      } catch {
        toast.error("Couldn't reach the server. Check your connection and try again.");
      }
    });

  return (
    <Card className="mb-4 overflow-hidden">
      <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <PersonChip name={view.person.name} photoUrl={view.person.photoUrl} size={40} sub={[view.person.designation, view.person.department, view.person.code].filter(Boolean).join(" · ")} />
            <TimesheetStatusPill status={s ? view.status : "NOT_STARTED"} />
          </div>
          {s?.submittedAt && <p className="text-xs text-fg-muted">Submitted {istDateTime(s.submittedAt)}{s.round > 1 ? ` · round ${s.round}` : ""}</p>}
        </div>
        {(canDecide || canUnlock) && (
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            {canDecide && (
              <>
                <Button variant="secondary" onClick={() => setReturnOpen(true)} disabled={pending}>
                  <X /> Reject
                </Button>
                <Button onClick={approve} disabled={pending}>
                  <Check /> {pending ? "Approving…" : "Approve"}
                </Button>
              </>
            )}
            {canUnlock && (
              <Button variant="secondary" onClick={() => setUnlockOpen(true)}>
                <LockOpen /> Unlock
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 border-t border-border p-4 sm:grid-cols-4">
        <Metric label="Logged" value={formatMinutes(view.totals.logged)} />
        <Metric label="Device hours" value={view.totals.device ? formatMinutes(view.totals.device) : "—"} />
        <Metric label="Gap" value={view.totals.device ? formatMinutes(Math.abs(view.totals.logged - view.totals.device)) : "—"} hint={view.totals.device ? (view.totals.logged >= view.totals.device ? "Logged above device" : "Logged below device") : undefined} />
        <Metric label="Days to check" value={red.length + amber.length + missing.length} tone={red.length + missing.length ? "danger" : amber.length ? "warning" : "success"} />
      </div>

      {(red.length > 0 || amber.length > 0 || missing.length > 0 || empty.length > 0 || holiday.length > 0 || projectRows.length > 0 || s?.employeeNote) && (
        <div className="grid grid-cols-1 gap-4 border-t border-border p-4 lg:grid-cols-2">
          <div className="flex flex-col gap-2 text-sm">
            {s?.employeeNote && (
              <p className="rounded-md bg-subtle px-3 py-2">
                <span className="text-xs text-fg-muted">Their note</span>
                <span className="block">&ldquo;{s.employeeNote}&rdquo;</span>
              </p>
            )}
            {red.length > 0 && <Flag tone="danger" text={`More than device on ${red.map((d) => dayLabel(d.key)).join(", ")}`} />}
            {missing.length > 0 && <Flag tone="danger" text={`Missing punch on ${missing.map((d) => dayLabel(d.key)).join(", ")}`} />}
            {amber.length > 0 && <Flag tone="warning" text={`Less than device on ${amber.map((d) => dayLabel(d.key)).join(", ")}`} />}
            {holiday.length > 0 && <Flag tone="info" text={`Worked on a week off: ${holiday.map((d) => dayLabel(d.key)).join(", ")}`} />}
            {empty.length > 0 && <Flag tone="neutral" text={`No entries on ${empty.map((d) => dayLabel(d.key)).join(", ")}`} />}
          </div>
          {projectRows.length > 0 && (
            <div className="flex flex-col gap-4">
            <div>
              <div className="mb-1.5 text-xs font-medium text-fg-muted">Hours by project or site</div>
              <ul className="flex flex-col gap-1.5">
                {projectRows.map(([label, min]) => (
                  <li key={label} className="flex items-center gap-3 text-sm">
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="h-1.5 w-24 overflow-hidden rounded-full bg-subtle" aria-hidden>
                      <span className="block h-full rounded-full bg-primary" style={{ width: `${view.totals.logged ? Math.round((min / view.totals.logged) * 100) : 0}%` }} />
                    </span>
                    <span className="w-16 text-right font-medium tnum">{formatMinutes(min)}</span>
                  </li>
                ))}
              </ul>
            </div>
            {kindRows.length > 1 && (
              <div>
                <div className="mb-1.5 text-xs font-medium text-fg-muted">Hours by type of work</div>
                <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
                  {kindRows.map(([label, min]) => (
                    <li key={label}>
                      {label} <span className="font-semibold tnum">{formatMinutes(min)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            </div>
          )}
        </div>
      )}

      {view.entries.length > 0 && (
        <div className="border-t border-border">
          <div className="px-4 pt-4 text-[15px] font-semibold">What {view.person.name.split(" ")[0]} worked on</div>
          <ul className="divide-y divide-border px-4 pb-2">
            {view.entries.map((e) => {
              const d = describeLine(entrySeed(e), pm, am);
              return (
                <li key={e.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-start sm:gap-4">
                  <div className="shrink-0 text-xs text-fg-muted tnum sm:w-24">{dayLabel(e.workDate)}</div>
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <QsKindChip kind={e.qsKind} />
                      <span className="font-medium">{e.qsKind ? d.title.replace(/^[^·]+· ?/, "") || d.title : d.title}</span>
                      {e.projectId && e.qsKind && <span className="text-fg-muted">· {pm.get(e.projectId)?.name ?? ""}</span>}
                    </div>
                    {e.qsKind && e.qsStage && <div className="text-xs text-fg-muted">Moved to {stageLabel(e.qsKind, e.qsStage)}</div>}
                    {e.note && (e.qsKind || e.task) && <div className="text-fg-muted">{e.note}</div>}
                    {!e.qsKind && !e.task && d.sub && <div className="text-fg-muted">{d.sub}</div>}
                    {e.approverComment && <div className="mt-0.5 text-xs text-warning">Your comment: {e.approverComment}</div>}
                  </div>
                  <div className="shrink-0 text-right text-sm font-semibold tnum sm:w-16">{formatMinutes(e.minutes)}</div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {history.length > 0 && <TimesheetHistory history={history} className="rounded-none border-x-0 border-b-0 shadow-none" />}

      {canDecide && <ReturnSheet open={returnOpen} onOpenChange={setReturnOpen} view={view} onDone={() => router.push(backHref)} />}
      {canUnlock && <UnlockSheet open={unlockOpen} onOpenChange={setUnlockOpen} view={view} />}
    </Card>
  );
}

function Flag({ tone, text }: { tone: "danger" | "warning" | "neutral" | "info"; text: string }) {
  return (
    <p className="flex items-start gap-2">
      <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", tone === "danger" ? "bg-danger" : tone === "warning" ? "bg-warning" : tone === "info" ? "bg-info" : "border border-muted")} />
      <span>{text}</span>
    </p>
  );
}

function ReturnSheet({ open, onOpenChange, view, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; view: WeekView; onDone: () => void }) {
  const [comment, setComment] = React.useState("");
  const [lineComments, setLineComments] = React.useState<Record<string, string>>({});
  const [openLines, setOpenLines] = React.useState<Set<string>>(new Set());
  const [err, setErr] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const pm = new Map(view.projects.map((p) => [p.id, p]));
  const am = new Map(view.activities.map((a) => [a.id, a]));
  const flagged = new Set(view.days.filter((d) => d.flag === "red" || d.flag === "amber" || d.flag === "incomplete").map((d) => d.key));

  const send = () => {
    if (!comment.trim()) {
      setErr("Give a reason for rejecting so they can fix it.");
      return;
    }
    const entryComments = Object.fromEntries(Object.entries(lineComments).filter(([, v]) => v.trim()));
    start(async () => {
      try {
        const r = await decideTimesheetAction({ sheetId: view.sheet!.id, decision: "reject", comment: comment.trim(), entryComments });
        if (r.ok) {
          toast.success(`Rejected. ${view.person.name} will see your reason and the marked lines.`);
          onOpenChange(false);
          onDone();
        } else {
          setErr(r.fieldErrors?.comment?.[0] ?? null);
          toast.error(r.error);
        }
      } catch {
        toast.error("Couldn't reach the server. Check your connection and try again.");
      }
    });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title={`Reject ${view.person.name}'s timesheet`}
        description="They see your reason and the lines you mark, fix them and resubmit."
        footer={
          <Button className="w-full" onClick={send} disabled={pending}>
            {pending ? "Rejecting…" : "Reject timesheet"}
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          <Field label="Reason for rejecting" htmlFor="ts-return" required error={err ?? undefined}>
            <Textarea id="ts-return" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder="e.g. Tuesday shows 10h but you punched out at 6 pm. Please correct." autoFocus />
          </Field>
          {view.entries.length > 0 && (
            <div className="flex flex-col gap-2">
              <div>
                <div className="text-[13px] font-medium">Mark the lines that are wrong</div>
                <p className="text-xs text-fg-muted">Optional. Add a comment on each line to fix. Days with a flag are marked.</p>
              </div>
              <ul className="divide-y divide-border rounded-[10px] border border-border">
                {view.entries.map((e) => {
                  const d = describeLine(entrySeed(e), pm, am);
                  const isOpen = openLines.has(e.id);
                  return (
                    <li key={e.id} className="px-3 py-2.5">
                      <div className="flex items-center gap-3">
                        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", flagged.has(e.workDate) ? "bg-warning" : "bg-transparent")} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{d.title}</div>
                          <div className="text-xs text-fg-muted tnum">
                            {dayLabel(e.workDate)} · {formatMinutes(e.minutes)}
                          </div>
                        </div>
                        {!isOpen && (
                          <Button variant="ghost" size="sm" onClick={() => setOpenLines((s) => new Set(s).add(e.id))} aria-label={`Comment on ${d.title}, ${dayLabel(e.workDate)}`}>
                            <MessageSquarePlus />
                          </Button>
                        )}
                      </div>
                      {isOpen && (
                        <Textarea
                          value={lineComments[e.id] ?? ""}
                          onChange={(ev) => setLineComments((m) => ({ ...m, [e.id]: ev.target.value }))}
                          maxLength={500}
                          placeholder="Comment on this line"
                          className="mt-2 min-h-16"
                          aria-label={`Comment on ${d.title}, ${dayLabel(e.workDate)}`}
                          autoFocus
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function UnlockSheet({ open, onOpenChange, view }: { open: boolean; onOpenChange: (o: boolean) => void; view: WeekView }) {
  const [reason, setReason] = React.useState("");
  const [err, setErr] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const unlock = () => {
    if (!reason.trim()) {
      setErr("Give a reason. It's kept in the audit log and shown to the person.");
      return;
    }
    start(async () => {
      try {
        const r = await unlockTimesheetAction(view.sheet!.id, reason.trim());
        if (r.ok) {
          toast.success(`Unlocked. ${view.person.name} can edit and resubmit.`);
          onOpenChange(false);
        } else toast.error(r.error);
      } catch {
        toast.error("Couldn't reach the server. Check your connection and try again.");
      }
    });
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title="Unlock this approved week?"
        description={`${view.person.name}'s week goes back to them as Rejected. They edit it and submit again for approval.`}
        footer={
          <Button variant="danger" className="w-full" onClick={unlock} disabled={pending}>
            <LockOpen /> {pending ? "Unlocking…" : "Unlock week"}
          </Button>
        }
      >
        <Field label="Reason" htmlFor="ts-unlock" required error={err ?? undefined} hint="Kept in the audit log and shown to the person.">
          <Textarea id="ts-unlock" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Hours for the Block C site were logged against the wrong project." autoFocus />
        </Field>
        <p className="mt-4 rounded-[10px] bg-warning-soft px-3 py-2.5 text-sm">Unlock only before the payroll month for these days is locked.</p>
      </SheetContent>
    </Sheet>
  );
}
