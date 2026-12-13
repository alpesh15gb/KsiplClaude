"use client";
import { SelfieThumb } from "@/components/attendance/selfie-thumb";
// Day detail sheet (ui-guide §7.1): shift, status, worked time, every punch with its source, requests, and the
// one action "Fix this day".
import * as React from "react";
import { Fingerprint, Smartphone, PenLine, CircleAlert, Lock, Hourglass } from "lucide-react";
import type { DayDetail, PunchView } from "@/lib/services/attendance/views";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { StatusPill as Pill } from "@/components/ui/badge";
import { StatusPill, statusMeta, fmtDate, fmtTime, fmtMinutes } from "@/components/attendance/status";
import { cn } from "@/lib/utils";
import { addDaysYmd, dayActionLabel, dayFlags, notInYet, KIND_LABEL, REQ_STATUS } from "./format";
import { dayDetailAction } from "@/app/(app)/attendance/actions";
import { WithdrawButton } from "./withdraw-button";

type Props = {
  date: string;
  employeeId?: string;
  isSelf: boolean;
  today: string;
  windowDays: number;
  reloadKey: number;
  onClose: () => void;
  onFix: (detail: DayDetail) => void;
  onChanged: () => void;
};

export function DaySheet({ date, employeeId, isSelf, today, windowDays, reloadKey, onClose, onFix, onChanged }: Props) {
  const [attempt, setAttempt] = React.useState(0);
  const key = `${employeeId ?? ""}|${date}|${reloadKey}|${attempt}`;
  const [res, setRes] = React.useState<{ key: string; detail?: DayDetail; error?: string } | null>(null);

  React.useEffect(() => {
    let live = true;
    dayDetailAction({ employeeId, date })
      .then((r) => live && setRes(r.ok ? { key, detail: r.data } : { key, error: r.error }))
      .catch(() => live && setRes({ key, error: "Couldn't load this day. Check your connection and try again." }));
    return () => {
      live = false;
    };
  }, [key, date, employeeId]);

  // Keep showing the last detail of this same day while a reload runs (no flicker after a fix).
  const d = res?.detail && res.detail.day.date === date ? res.detail : null;
  const error = res?.key === key ? res.error ?? null : null;
  const shift = d?.day.shift;
  const description = shift ? `${shift.name} · ${fmtTime(shift.start)} – ${fmtTime(shift.end)}` : d ? "No shift on this day" : "Loading…";

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={fmtDate(date, { weekday: true })} description={description} footer={d && isSelf ? <Footer d={d} today={today} windowDays={windowDays} onFix={onFix} onChanged={onChanged} /> : undefined}>
        {error && !d ? (
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <CircleAlert className="size-9 text-danger" strokeWidth={1.5} aria-hidden />
            <p className="text-sm text-fg-muted">{error}</p>
            <Button variant="secondary" size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
          </div>
        ) : !d ? (
          <Loading />
        ) : (
          <Body d={d} today={today} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function Loading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading the day">
      <Skeleton className="h-20 w-full rounded-[10px]" />
      <div className="grid grid-cols-3 gap-3">
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-12" />)}
      </div>
      {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}
    </div>
  );
}

function Body({ d, today }: { d: DayDetail; today: string }) {
  const day = d.day;
  const meta = statusMeta(day.status);
  const waiting = notInYet(day, today);
  const flags = dayFlags(day);
  const headline = waiting
    ? "No punch yet today"
    : day.status === "ON_LEAVE" ? `On leave${day.leaveCode ? ` (${day.leaveCode})` : ""}` : meta?.label ?? "Not worked out yet";
  const sub = waiting
    ? day.shift ? `Your shift starts at ${fmtTime(day.shift.start)}. Punches show here as they arrive.` : "Punches show here as they arrive."
    : day.holidayName ?? (day.status ? null : "This day hasn't been worked out yet. Check back in a few minutes.");

  const stats: { label: string; value: string; tone?: string }[] = [
    { label: "First in", value: day.firstIn ? fmtTime(day.firstIn) : "—" },
    { label: "Last out", value: day.lastOut ? fmtTime(day.lastOut) : day.isInProgress ? "At work" : "—" },
    { label: "Worked", value: fmtMinutes(day.effectiveMinutes || day.workedMinutes) },
    { label: "First in to last out", value: fmtMinutes(day.grossMinutes) },
  ];
  if (day.lateMinutes > 0) stats.push({ label: "Late by", value: fmtMinutes(day.lateMinutes, true), tone: "text-warning" });
  if (day.earlyMinutes > 0) stats.push({ label: "Left early by", value: fmtMinutes(day.earlyMinutes, true), tone: "text-warning" });
  if (day.otMinutes > 0) stats.push({ label: "Overtime", value: fmtMinutes(day.otMinutes), tone: "text-info" });

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3 rounded-[10px] border border-border bg-subtle/50 p-3.5">
        {waiting ? (
          <span className="inline-flex h-7 min-w-9 items-center justify-center rounded-md border border-dashed border-primary/50 px-2 text-xs font-semibold text-primary">–</span>
        ) : (
          <StatusPill status={day.status} code={day.leaveCode ?? day.code} late={day.isLate} pending={!!day.pending} />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-fg">{headline}</p>
          {sub ? <p className="text-sm text-fg-muted">{sub}</p> : null}
          {flags.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {flags.map((f) => <Pill key={f.label} tone={f.tone} className="px-2 py-0 text-[11px] leading-5">{f.label}</Pill>)}
            </div>
          ) : null}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className="min-w-0">
            <dt className="text-xs text-fg-muted">{s.label}</dt>
            <dd className={cn("tnum mt-0.5 font-semibold text-fg", s.tone)}>{s.value}</dd>
          </div>
        ))}
      </dl>

      <section>
        <h3 className="mb-2 text-[13px] font-medium text-fg-muted">Punches</h3>
        {d.punches.length ? (
          <ol className="relative">
            {d.punches.map((p, i) => <PunchRow key={p.id} p={p} date={day.date} last={i === d.punches.length - 1} />)}
          </ol>
        ) : (
          <p className="rounded-[10px] border border-dashed border-border px-3 py-4 text-center text-sm text-fg-muted">No punches on this day.</p>
        )}
      </section>

      {d.requests.length ? (
        <section>
          <h3 className="mb-2 text-[13px] font-medium text-fg-muted">Requests for this day</h3>
          <ul className="space-y-2">
            {d.requests.map((r) => {
              const st = REQ_STATUS[r.status] ?? { label: r.status, tone: "neutral" as const };
              const times = [r.inTime && `In ${fmtTime(r.inTime)}`, r.outTime && `Out ${fmtTime(r.outTime)}`].filter(Boolean).join(" · ");
              return (
                <li key={r.id} className="rounded-[10px] border border-border px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{KIND_LABEL[r.kind] ?? r.kind}</span>
                    <Pill tone={st.tone}>{st.label}</Pill>
                  </div>
                  <p className="text-sm text-fg-muted">{[times, r.reason].filter(Boolean).join(" · ")}</p>
                  {r.decisionComment ? <p className="mt-1 text-xs text-fg-muted">Note from approver: {r.decisionComment}</p> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {day.remarks.length ? <p className="text-xs text-fg-muted">{day.remarks.join(" · ")}</p> : null}
    </div>
  );
}

const SOURCE: Record<PunchView["source"], { label: string; icon: typeof Fingerprint; cls: string }> = {
  DEVICE: { label: "Machine", icon: Fingerprint, cls: "bg-primary-soft text-primary" },
  MOBILE: { label: "Phone", icon: Smartphone, cls: "bg-info-soft text-info" },
  MANUAL: { label: "Added by fix", icon: PenLine, cls: "bg-success-soft text-success" },
};

function PunchRow({ p, date, last }: { p: PunchView; date: string; last: boolean }) {
  const s = SOURCE[p.source];
  const Icon = s.icon;
  const dir = p.direction === "IN" ? "In" : p.direction === "OUT" ? "Out" : null;
  const nextDay = p.at.slice(0, 10) !== date;
  const where = p.source === "MANUAL" ? null : p.where;
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {!last ? <span aria-hidden className="absolute top-9 bottom-0 left-[17px] w-px bg-border" /> : null}
      <span className={cn("relative z-[1] inline-flex size-9 shrink-0 items-center justify-center rounded-full", p.counted ? s.cls : "bg-subtle text-fg-muted")}>
        <Icon className="size-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("tnum font-semibold", p.counted ? "text-fg" : "text-fg-muted line-through decoration-fg-muted/60")}>{fmtTime(p.at)}</span>
          {dir ? <Pill tone={dir === "In" ? "success" : "neutral"} className="px-2 py-0 text-[11px] leading-5">{dir}</Pill> : null}
          {nextDay ? <span className="text-xs text-fg-muted">next day</span> : null}
        </div>
        <p className="truncate text-[13px] text-fg-muted">
          {s.label}
          {where ? ` · ${where}` : ""}
        </p>
        {p.note ? <p className={cn("text-xs", p.counted ? "text-fg-muted" : "text-fg-muted italic")}>{p.note}{!p.counted && !p.note.toLowerCase().includes("not counted") ? " · not counted" : ""}</p> : null}
      </div>
      {p.selfieUrl ? <SelfieThumb url={p.selfieUrl} when={fmtTime(p.at)} className="mt-0.5" /> : null}
    </li>
  );
}

function Footer({ d, today, windowDays, onFix, onChanged }: { d: DayDetail; today: string; windowDays: number; onFix: (d: DayDetail) => void; onChanged: () => void }) {
  const day = d.day;
  const pending = d.requests.find((r) => r.status === "PENDING");
  if (pending) {
    return (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-center gap-2 text-sm text-fg-muted">
          <Hourglass className="size-4 shrink-0 text-warning" aria-hidden /> Your request ({KIND_LABEL[pending.kind] ?? "fix"}) is waiting for approval.
        </p>
        <WithdrawButton id={pending.id} what={`${KIND_LABEL[pending.kind] ?? "Request"} for ${fmtDate(day.date)}`} onDone={onChanged} />
      </div>
    );
  }
  if (day.date > today) return null;
  if (day.isLocked) {
    return (
      <p className="flex items-center gap-2 text-sm text-fg-muted">
        <Lock className="size-4 shrink-0" aria-hidden /> This day is locked for payroll. Ask HR to correct it.
      </p>
    );
  }
  const outside = day.date < addDaysYmd(today, -windowDays);
  if (!d.canRegularise || outside) {
    return (
      <div className="flex flex-col gap-2">
        <Button disabled className="w-full">Fix this day</Button>
        <p className="text-center text-xs text-fg-muted">
          {outside ? `You can fix a day up to ${windowDays} days after it. For older days, ask HR.` : "This day can't be fixed from here. Ask HR."}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Button className="w-full" onClick={() => onFix(d)}>Fix this day</Button>
      <p className="text-center text-xs text-fg-muted">{dayActionLabel(day)}</p>
    </div>
  );
}
