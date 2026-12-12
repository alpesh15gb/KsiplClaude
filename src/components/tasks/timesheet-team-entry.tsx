"use client";

// "Log for team member" (spec §8.4 team entry): a supervisor logs the same
// site, activity and hours for several people at once, e.g. site staff
// without smartphones. "All present" ticks the people who punched that day.
import * as React from "react";
import { Search, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea, fieldBase } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { formatMinutes, parseHours } from "@/lib/services/tasks/core";
import type { TeamEntryPerson } from "@/lib/services/tasks/admin";
import { logTeamEntriesAction } from "@/app/(app)/timesheets/actions";
import { HoursField } from "./timesheet-client";
import { weekdayShort, type ActivityLite, type ProjectLite } from "./timesheet-common";
import { formatShortDate } from "./shared";

export function TeamEntrySheet({
  open,
  onOpenChange,
  roster,
  days,
  today,
  projects,
  activities,
  mode,
  autoApprove,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  roster: TeamEntryPerson[];
  days: string[];
  today: string;
  projects: ProjectLite[];
  activities: ActivityLite[];
  mode: string;
  autoApprove: boolean;
}) {
  const allowed = days.filter((d) => d <= today);
  const [day, setDay] = React.useState(allowed.includes(today) ? today : (allowed.at(-1) ?? today));
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [projectId, setProjectId] = React.useState("");
  const [activityId, setActivityId] = React.useState("");
  const [hours, setHours] = React.useState("8h");
  const [note, setNote] = React.useState("");
  const [q, setQ] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [pending, start] = React.useTransition();

  const locked = (p: TeamEntryPerson) => p.status === "SUBMITTED" || p.status === "APPROVED";
  const present = roster.filter((p) => p.punchedDays.includes(day) && !locked(p));
  const shown = roster.filter((p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase()) || p.code.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const save = () => {
    const minutes = parseHours(hours);
    const errs: Record<string, string> = {};
    if (!picked.size) errs.people = "Tick at least one person.";
    if (minutes === null) errs.minutes = "Enter the hours, like 8, 7:30 or 6h 30m.";
    else if (minutes < 15) errs.minutes = "Minimum is 15 minutes.";
    if (mode === "SITE" && !projectId) errs.projectId = "Pick the site.";
    if (!projectId && !activityId && !note.trim()) errs.projectId = "Pick a site or project, or add a note.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    start(async () => {
      try {
        const r = await logTeamEntriesAction({ employeeIds: [...picked], workDate: day, minutes, projectId: projectId || null, activityTypeId: activityId || null, note: note.trim() || null });
        if (!r.ok) {
          toast.error(r.error);
          return;
        }
        toast.success(`Logged ${formatMinutes(minutes!)} for ${r.data.saved} ${r.data.saved === 1 ? "person" : "people"} on ${weekdayShort(day)}, ${formatShortDate(day)}.`);
        if (r.data.failed.length) {
          toast.warning(`Not saved for ${r.data.failed.map((f) => f.name).join(", ")}: ${r.data.failed[0].reason}`, { duration: 8000 });
          setPicked(new Set(r.data.failed.map((f) => f.employeeId)));
        } else {
          setPicked(new Set());
          onOpenChange(false);
        }
      } catch {
        toast.error("Couldn't reach the server. Check your connection and try again.");
      }
    });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title="Log for team members"
        description={autoApprove ? "For people without a phone. Hours go on each person's timesheet, marked as entered by you." : "For people without a phone. Hours go on each person's timesheet, marked as entered by you, and are approved with their week."}
        footer={
          <Button className="w-full" onClick={save} disabled={pending}>
            {pending ? "Saving…" : picked.size ? `Save for ${picked.size} ${picked.size === 1 ? "person" : "people"}` : "Save"}
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          {allowed.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] leading-[18px] font-medium">Day</span>
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="Day">
                {allowed.map((d) => (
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

          <Field label={mode === "SITE" ? "Site" : "Site or project"} htmlFor="te-project" required={mode === "SITE"} error={errors.projectId}>
            <Select id="te-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-invalid={!!errors.projectId}>
              <option value="">{mode === "SITE" ? "Pick a site" : "No project"}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </Select>
          </Field>
          {activities.length > 0 && (
            <Field label="Activity" htmlFor="te-activity" hint="Optional">
              <Select id="te-activity" value={activityId} onChange={(e) => setActivityId(e.target.value)}>
                <option value="">No activity</option>
                {activities.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <HoursField text={hours} onText={setHours} error={errors.minutes} id="te-hours" />

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] leading-[18px] font-medium">
                People<span className="text-danger"> *</span>
              </span>
              <div className="flex gap-1">
                <Button type="button" variant="tertiary" size="sm" disabled={!present.length} onClick={() => setPicked(new Set(present.map((p) => p.id)))}>
                  <UserCheck /> All present ({present.length})
                </Button>
                {picked.size > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
                    Clear
                  </Button>
                )}
              </div>
            </div>
            {roster.length > 8 && (
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or employee ID" aria-label="Search people" className={cn(fieldBase, "h-11 pl-9 lg:h-10")} />
              </div>
            )}
            <ul className="max-h-80 overflow-y-auto rounded-[10px] border border-border" aria-label="People">
              {shown.map((p) => {
                const isLocked = locked(p);
                const punched = p.punchedDays.includes(day);
                return (
                  <li key={p.id} className="border-b border-border last:border-0">
                    <label className={cn("flex min-h-14 items-center gap-3 px-3 py-2", isLocked ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-subtle/60", picked.has(p.id) && "bg-primary-soft/60")}>
                      <input type="checkbox" className="size-5 shrink-0 rounded border-border accent-[var(--primary-600)]" checked={picked.has(p.id)} disabled={isLocked} onChange={() => toggle(p.id)} />
                      <Avatar name={p.name} src={p.photoUrl} size={32} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{p.name}</span>
                        <span className="block truncate text-xs text-fg-muted">
                          {isLocked ? (p.status === "APPROVED" ? "Week approved, locked" : "Week submitted, waiting for approval") : [p.designation, p.code].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className={cn("shrink-0 text-xs", punched ? "text-success" : "text-muted")}>{punched ? "Punched" : "No punch"}</span>
                    </label>
                  </li>
                );
              })}
              {shown.length === 0 && <li className="px-4 py-6 text-center text-sm text-fg-muted">No one matches &ldquo;{q}&rdquo;.</li>}
            </ul>
            {errors.people && <p className="text-xs text-danger">{errors.people}</p>}
          </div>

          <Field label="Note" htmlFor="te-note" hint="Optional, e.g. quantity done">
            <Textarea id="te-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="min-h-16" />
          </Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}
