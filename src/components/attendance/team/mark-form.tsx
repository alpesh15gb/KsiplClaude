"use client";
// Mark a team member's day on their behalf (ui-guide §7.2 "mark on behalf with reason"): add missing punch times,
// mark a status, on duty or work from home. Applied at once for a supervisor's own team or HR.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Briefcase, Clock, Home, Loader2, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Checkbox,
  Field,
  Input,
  Select,
  Textarea,
} from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/components/attendance/status";
import { markTeamAttendanceAction } from "@/app/(app)/team/attendance/actions";

export type MarkTarget = {
  employeeId: string;
  name: string;
  date: string;
  shift?: { start: string; end: string } | null;
};

type Mode = "FIX_PUNCH" | "MARK_STATUS" | "ON_DUTY" | "WFH";
type MarkStatus = "PRESENT" | "HALF_DAY" | "ABSENT" | "ON_DUTY";

const MODES: { key: Mode; label: string; hint: string; icon: typeof Clock }[] =
  [
    {
      key: "FIX_PUNCH",
      label: "Add punch times",
      hint: "The machine missed an in or out",
      icon: Clock,
    },
    {
      key: "MARK_STATUS",
      label: "Mark status",
      hint: "Present, half day, absent or on duty",
      icon: UserCheck,
    },
    {
      key: "ON_DUTY",
      label: "On duty",
      hint: "Working away from the site",
      icon: Briefcase,
    },
    {
      key: "WFH",
      label: "Work from home",
      hint: "Worked from home this day",
      icon: Home,
    },
  ];

const STATUSES: {
  key: MarkStatus;
  label: string;
  letter: string;
  cls: string;
}[] = [
  {
    key: "PRESENT",
    label: "Present",
    letter: "P",
    cls: "border-success/40 bg-success-soft text-success",
  },
  {
    key: "HALF_DAY",
    label: "Half day",
    letter: "HD",
    cls: "border-warning/40 bg-warning-soft text-warning",
  },
  {
    key: "ABSENT",
    label: "Absent",
    letter: "A",
    cls: "border-danger/40 bg-danger-soft text-danger",
  },
  {
    key: "ON_DUTY",
    label: "On duty",
    letter: "OD",
    cls: "border-primary/40 bg-primary-soft text-primary",
  },
];

const DEFAULT_REASON: Record<Mode, string> = {
  FIX_PUNCH: "Machine not working",
  MARK_STATUS: "Other",
  ON_DUTY: "Client or site visit",
  WFH: "Working from home",
};

type Errors = Record<string, string[] | undefined>;

export function MarkForm({
  target,
  reasons,
  onDone,
  onCancel,
  initialMode = "FIX_PUNCH",
}: {
  target: MarkTarget;
  reasons: readonly string[];
  onDone?: () => void;
  onCancel?: () => void;
  initialMode?: Mode;
}) {
  const router = useRouter();
  const [mode, setMode] = React.useState<Mode>(initialMode);
  const [inTime, setInTime] = React.useState(
    target.shift?.start?.slice(0, 5) ?? "",
  );
  const [outTime, setOutTime] = React.useState(
    target.shift?.end?.slice(0, 5) ?? "",
  );
  const [outNextDay, setOutNextDay] = React.useState(
    !!target.shift && target.shift.end < target.shift.start,
  );
  const [status, setStatus] = React.useState<MarkStatus>("PRESENT");
  const [halfDay, setHalfDay] = React.useState<"FULL" | "FIRST" | "SECOND">(
    "FULL",
  );
  const [reason, setReason] = React.useState(DEFAULT_REASON[initialMode]);
  const [reasonTouched, setReasonTouched] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [errors, setErrors] = React.useState<Errors>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [busy, start] = React.useTransition();

  const pickMode = (m: Mode) => {
    setMode(m);
    setErrors({});
    setFormError(null);
    if (!reasonTouched) setReason(DEFAULT_REASON[m]);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    if (reason === "Other" && !note.trim()) {
      setErrors({ note: ["Add a short note when the reason is Other"] });
      return;
    }
    const input: Record<string, unknown> = {
      employeeId: target.employeeId,
      kind: mode,
      fromDate: target.date,
      reason,
      note,
    };
    if (mode === "FIX_PUNCH")
      Object.assign(input, { inTime, outTime, outNextDay });
    if (mode === "MARK_STATUS")
      Object.assign(input, { requestedStatus: status });
    if (mode === "ON_DUTY" || mode === "WFH") Object.assign(input, { halfDay });
    start(async () => {
      const r = await markTeamAttendanceAction(input);
      if (!r.ok) {
        const fe =
          "fieldErrors" in r
            ? (r.fieldErrors as Errors | undefined)
            : undefined;
        if (fe && Object.keys(fe).length) setErrors(fe);
        setFormError(r.error);
        return;
      }
      toast.success(
        r.message ?? `Done. ${target.name}'s attendance is updated.`,
      );
      router.refresh();
      onDone?.();
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <div className="flex items-center justify-between gap-3 rounded-[10px] bg-subtle px-3 py-2.5 text-sm">
        <div className="min-w-0">
          <div className="truncate font-medium">{target.name}</div>
          <div className="text-xs text-fg-muted">
            {fmtDate(target.date, { weekday: true })}
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--accent-500)_18%,transparent)] px-2.5 py-0.5 text-xs font-medium text-[color-mix(in_srgb,var(--accent-500)_70%,black)] dark:text-accent">
          Applies at once
        </span>
      </div>

      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">
          What do you want to do?
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {MODES.map((m) => {
            const active = m.key === mode;
            const Icon = m.icon;
            return (
              <button
                key={m.key}
                type="button"
                aria-pressed={active}
                onClick={() => pickMode(m.key)}
                className={cn(
                  "flex min-h-16 flex-col items-start gap-1 rounded-[10px] border p-3 text-left transition-colors",
                  active
                    ? "border-primary bg-primary-soft ring-1 ring-primary"
                    : "border-border bg-surface hover:bg-subtle",
                )}
              >
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 text-sm font-medium",
                    active && "text-primary",
                  )}
                >
                  <Icon className="size-4" aria-hidden /> {m.label}
                </span>
                <span className="text-xs leading-4 text-fg-muted">
                  {m.hint}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {mode === "FIX_PUNCH" && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="In time" htmlFor="mk-in" error={errors.inTime}>
              <Input
                id="mk-in"
                type="time"
                value={inTime}
                onChange={(e) => setInTime(e.target.value)}
                aria-invalid={!!errors.inTime}
                className="tnum"
              />
            </Field>
            <Field label="Out time" htmlFor="mk-out" error={errors.outTime}>
              <Input
                id="mk-out"
                type="time"
                value={outTime}
                onChange={(e) => setOutTime(e.target.value)}
                aria-invalid={!!errors.outTime}
                className="tnum"
              />
            </Field>
          </div>
          <p className="-mt-1 text-xs text-fg-muted">
            Leave one empty if only that punch is missing.
          </p>
          <Checkbox
            label="Out time is the next day (night shift)"
            checked={outNextDay}
            onChange={(e) => setOutNextDay(e.target.checked)}
          />
        </div>
      )}

      {mode === "MARK_STATUS" && (
        <fieldset>
          <legend className="mb-2 text-[13px] font-medium">Mark as</legend>
          <div
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
            role="radiogroup"
          >
            {STATUSES.map((s) => {
              const active = s.key === status;
              return (
                <button
                  key={s.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setStatus(s.key)}
                  className={cn(
                    "flex min-h-12 items-center gap-2 rounded-[10px] border px-3 text-sm font-medium transition-colors",
                    active
                      ? "border-primary ring-1 ring-primary"
                      : "border-border hover:bg-subtle",
                  )}
                >
                  <span
                    className={cn(
                      "inline-flex h-6 min-w-7 items-center justify-center rounded-md border px-1 text-[11px] font-semibold",
                      s.cls,
                    )}
                  >
                    {s.letter}
                  </span>
                  {s.label}
                </button>
              );
            })}
          </div>
          {errors.requestedStatus && (
            <p className="mt-1.5 text-xs text-danger">
              {errors.requestedStatus[0]}
            </p>
          )}
        </fieldset>
      )}

      {(mode === "ON_DUTY" || mode === "WFH") && (
        <Field label="For" htmlFor="mk-half" error={errors.halfDay}>
          <Select
            id="mk-half"
            value={halfDay}
            onChange={(e) => setHalfDay(e.target.value as typeof halfDay)}
          >
            <option value="FULL">Full day</option>
            <option value="FIRST">First half</option>
            <option value="SECOND">Second half</option>
          </Select>
        </Field>
      )}

      <Field label="Reason" htmlFor="mk-reason" error={errors.reason} required>
        <Select
          id="mk-reason"
          value={reason}
          aria-invalid={!!errors.reason}
          onChange={(e) => {
            setReason(e.target.value);
            setReasonTouched(true);
          }}
        >
          {reasons.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </Select>
      </Field>

      <Field
        label="Note"
        htmlFor="mk-note"
        error={errors.note}
        hint="Shown in their attendance history and the audit log."
      >
        <Textarea
          id="mk-note"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
          aria-invalid={!!errors.note}
          placeholder="e.g. Machine at the gate was down, saw them on site at 9:30"
        />
      </Field>

      {formError && (
        <p
          role="alert"
          className="rounded-[8px] border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {formError}
        </p>
      )}

      <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-col-reverse gap-2 border-t border-border bg-surface px-4 py-3 sm:-mx-6 sm:flex-row sm:justify-end sm:px-6">
        {onCancel && (
          <Button
            type="button"
            variant="secondary"
            onClick={onCancel}
            disabled={busy}
          >
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Save for{" "}
          {target.name.split(" ")[0]}
        </Button>
      </div>
    </form>
  );
}
