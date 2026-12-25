"use client";
// Regularise sheet (ui-guide §7.1): what happened · times or dates · reason · who it goes to · send.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Clock, BriefcaseBusiness, House, BadgeCheck, Send, CircleAlert, Moon } from "lucide-react";
import type { DayCell } from "@/lib/services/attendance/views";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { toast } from "@/components/ui/toaster";
import { StatusPill, fmtDate, fmtTime } from "@/components/attendance/status";
import { cn } from "@/lib/utils";
import { createRegularisationAction } from "@/app/(app)/attendance/actions";
import { addDaysYmd, isNightShift, EXEMPT_STATUSES } from "./format";

export type Route = { label: string; windowDays: number; monthlyLimit: number; usedThisMonth: number };
type Kind = "FIX_PUNCH" | "ON_DUTY" | "WFH" | "EXEMPT";

const KINDS: { key: Kind; label: string; hint: string; icon: typeof Clock }[] = [
  { key: "FIX_PUNCH", label: "Fix punches", hint: "Add a missing or wrong in / out time", icon: Clock },
  { key: "ON_DUTY", label: "On duty", hint: "Working at a client or site", icon: BriefcaseBusiness },
  { key: "WFH", label: "Work from home", hint: "Worked from home that day", icon: House },
  { key: "EXEMPT", label: "Count as present", hint: "Excuse an absence with a reason", icon: BadgeCheck },
];
const DEFAULT_REASON: Partial<Record<Kind, string>> = { ON_DUTY: "Client or site visit", WFH: "Working from home" };

type Props = {
  initialDate: string;
  initialDay?: DayCell | null;
  days: DayCell[];
  today: string;
  route: Route;
  reasons: string[];
  onClose: () => void;
  onDone: () => void;
};

export function RegulariseSheet({ initialDate, initialDay, days, today, route, reasons, onClose, onDone }: Props) {
  const router = useRouter();
  const [fromDate, setFromDate] = React.useState(initialDate);
  const day = React.useMemo(() => days.find((d) => d.date === fromDate) ?? (initialDay?.date === fromDate ? initialDay : null), [days, fromDate, initialDay]);
  const exemptOk = !!day?.status && EXEMPT_STATUSES.includes(day.status);
  const night = isNightShift(day?.shift ?? null);

  const [chosenKind, setKind] = React.useState<Kind>("FIX_PUNCH");
  const kind: Kind = chosenKind === "EXEMPT" && !exemptOk ? "FIX_PUNCH" : chosenKind;
  const [toDate, setToDate] = React.useState(initialDate);
  const [halfDay, setHalfDay] = React.useState<"FULL" | "FIRST" | "SECOND">("FULL");
  const [inTime, setInTime] = React.useState("");
  const [outTime, setOutTime] = React.useState("");
  const [nextDayChoice, setOutNextDay] = React.useState<boolean | null>(null);
  const outNextDay = nextDayChoice ?? night;
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string[] | undefined>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();

  const minDate = addDaysYmd(today, -route.windowDays);
  const range = kind === "ON_DUTY" || kind === "WFH";
  const overLimit = route.usedThisMonth >= route.monthlyLimit;

  const pick = (k: Kind) => {
    setKind(k);
    setErrors({});
    setFormError(null);
    if (!reason || Object.values(DEFAULT_REASON).includes(reason)) setReason(DEFAULT_REASON[k] ?? "");
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError(null);
    if (!reason) {
      setErrors({ reason: ["Pick a reason"] });
      return;
    }
    if (kind === "FIX_PUNCH" && !inTime && !outTime) {
      setErrors({ inTime: ["Enter the in time, the out time, or both"] });
      return;
    }
    const payload: Record<string, unknown> = { kind, fromDate, halfDay: range ? halfDay : "FULL", reason, note };
    if (range) payload.toDate = toDate < fromDate ? fromDate : toDate;
    if (kind === "FIX_PUNCH") Object.assign(payload, { inTime, outTime, outNextDay: night && outNextDay && !!outTime });
    start(async () => {
      try {
        const r = await createRegularisationAction(payload);
        if (r.ok) {
          toast.success(r.message ?? `Sent to ${r.data.goesTo}.`, { description: r.data.warnings.length ? r.data.warnings.join(" ") : undefined });
          onDone();
          router.refresh();
        } else {
          setErrors(r.fieldErrors ?? {});
          setFormError(r.error);
        }
      } catch {
        setFormError("Couldn't send your request. Check your connection and try again.");
      }
    });
  };

  const formId = "regularise-form";
  const machineLine = day
    ? day.firstIn
      ? `On record: in ${fmtTime(day.firstIn)}${day.lastOut ? `, out ${fmtTime(day.lastOut)}` : ", no out punch"}`
      : day.status === "ON_LEAVE" || day.status === "WEEKLY_OFF" || day.status === "HOLIDAY" ? null : "On record: no punches"
    : null;

  return (
    <Sheet open onOpenChange={(o) => !o && !pending && onClose()}>
      <SheetContent
        title="Request a fix"
        description={day?.shift ? `${day.shift.name} · ${fmtTime(day.shift.start)} – ${fmtTime(day.shift.end)}` : "Your approver checks it, then the day is worked out again."}
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>Cancel</Button>
            <Button type="submit" form={formId} disabled={pending} className="sm:min-w-40">
              <Send /> {pending ? "Sending…" : "Send request"}
            </Button>
          </div>
        }
      >
        <form id={formId} onSubmit={submit} className="space-y-6" noValidate>
          {formError ? (
            <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-fg">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
              <span>{formError}</span>
            </div>
          ) : null}

          <fieldset>
            <legend className="mb-2 text-[13px] font-medium text-fg">What happened?</legend>
            <div className="grid grid-cols-2 gap-2">
              {KINDS.filter((k) => k.key !== "EXEMPT" || exemptOk).map((k) => {
                const active = k.key === kind;
                const Icon = k.icon;
                return (
                  <label
                    key={k.key}
                    className={cn(
                      "relative flex min-h-[76px] cursor-pointer flex-col gap-1 rounded-[10px] border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/40",
                      active ? "border-primary bg-primary-soft" : "border-border bg-surface hover:bg-subtle",
                    )}
                  >
                    <input type="radio" name="kind" value={k.key} checked={active} onChange={() => pick(k.key)} className="sr-only" />
                    <span className={cn("inline-flex items-center gap-2 text-sm font-semibold", active ? "text-primary" : "text-fg")}>
                      <Icon className="size-4 shrink-0" aria-hidden /> {k.label}
                    </span>
                    <span className="text-xs leading-4 text-fg-muted">{k.hint}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className={cn("grid gap-3", range && "grid-cols-2")}>
            <Field label={range ? "From" : "Day"} htmlFor="reg-from" error={errors.fromDate} hint={range ? undefined : `You can fix the last ${route.windowDays} days.`}>
              <Input
                id="reg-from"
                type="date"
                value={fromDate}
                min={minDate}
                max={today}
                aria-invalid={!!errors.fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setOutNextDay(null);
                  if (toDate < e.target.value) setToDate(e.target.value);
                }}
              />
            </Field>
            {range ? (
              <Field label="To" htmlFor="reg-to" error={errors.toDate}>
                <Input id="reg-to" type="date" value={toDate} min={fromDate} max={today} aria-invalid={!!errors.toDate} onChange={(e) => setToDate(e.target.value)} />
              </Field>
            ) : null}
          </div>
          {day && !range ? (
            <div className="-mt-3 flex items-center gap-2 text-xs text-fg-muted">
              <StatusPill status={day.status} code={day.leaveCode ?? day.code} late={day.isLate} pending={!!day.pending} size="sm" />
              <span className="tnum">{fmtDate(day.date, { weekday: true })}{machineLine ? ` · ${machineLine}` : ""}</span>
            </div>
          ) : null}

          {range ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-[13px] font-medium text-fg">For</span>
              <Segmented
                label="Full or half day"
                value={halfDay}
                className="w-full sm:w-auto"
                items={(["FULL", "FIRST", "SECOND"] as const).map((h) => ({ key: h, label: h === "FULL" ? "Full day" : h === "FIRST" ? "First half" : "Second half", onSelect: () => setHalfDay(h) }))}
              />
            </div>
          ) : null}

          {kind === "FIX_PUNCH" ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-3">
                <Field label="In time" htmlFor="reg-in" error={errors.inTime}>
                  <Input id="reg-in" type="time" value={inTime} aria-invalid={!!errors.inTime} onChange={(e) => setInTime(e.target.value)} className="tnum" />
                </Field>
                <Field label="Out time" htmlFor="reg-out" error={errors.outTime}>
                  <Input id="reg-out" type="time" value={outTime} aria-invalid={!!errors.outTime} onChange={(e) => setOutTime(e.target.value)} className="tnum" />
                </Field>
              </div>
              <p className="text-xs text-fg-muted">Fill only the time that&apos;s missing or wrong. Your other punches stay as they are.</p>
              {night ? (
                <div className="flex items-center gap-2 rounded-[10px] bg-subtle px-3">
                  <Moon className="size-4 text-fg-muted" aria-hidden />
                  <Checkbox label="Out time is next morning" checked={outNextDay} onChange={(e) => setOutNextDay(e.target.checked)} />
                </div>
              ) : null}
            </div>
          ) : null}

          <Field label="Reason" htmlFor="reg-reason" error={errors.reason} required>
            <Select id="reg-reason" value={reason} aria-invalid={!!errors.reason} onChange={(e) => setReason(e.target.value)}>
              <option value="" disabled>Pick a reason</option>
              {reasons.map((r) => <option key={r} value={r}>{r}</option>)}
            </Select>
          </Field>
          <Field label="Note (optional)" htmlFor="reg-note" error={errors.note} hint="Anything your approver should know.">
            <Textarea id="reg-note" value={note} maxLength={500} rows={3} className="min-h-20" onChange={(e) => setNote(e.target.value)} />
          </Field>

          <div className="rounded-[10px] border border-border bg-subtle/60 p-3.5">
            <p className="text-sm text-fg">
              Goes to <span className="font-semibold">{route.label}</span>
            </p>
            <div className="mt-2 flex items-center gap-3">
              <div className="flex gap-1" aria-hidden>
                {Array.from({ length: Math.max(route.monthlyLimit, 1) }, (_, i) => (
                  <span key={i} className={cn("h-1.5 w-6 rounded-full", i < route.usedThisMonth ? (overLimit ? "bg-warning" : "bg-primary") : "bg-border")} />
                ))}
              </div>
              <p className="tnum text-xs text-fg-muted">
                You&apos;ve used {route.usedThisMonth} of {route.monthlyLimit} fixes this month
              </p>
            </div>
            {overLimit ? <p className="mt-2 text-xs text-warning">You&apos;re past the monthly limit, so HR checks this one too.</p> : null}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
