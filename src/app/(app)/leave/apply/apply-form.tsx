"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Info, Loader2, Users, XCircle, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { addDays, fmtDate, fmtDays, fmtNum, fmtWeekday, fmtDayMonth } from "@/lib/services/leave/engine/dates";
import type { Preview } from "@/lib/services/leave/requests";
import { applyLeaveAction, previewLeaveAction } from "../actions";

export type ApplyType = {
  id: string; code: string; name: string; colour: string; kind: string; available: number | null; quota: number | null; perEventDays: number | null;
  eligible: boolean; ineligibleReason: string | null; halfDayAllowed: boolean; reasonRequired: boolean; category: string;
};
type Portion = "FULL" | "FIRST_HALF" | "SECOND_HALF";

function Choice({ options, value, onChange, label }: { options: { key: string; label: string }[]; value: string; onChange: (k: string) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-full rounded-[10px] border border-border bg-subtle p-1 sm:w-auto">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          role="radio"
          aria-checked={o.key === value}
          onClick={() => onChange(o.key)}
          className={cn("min-h-10 flex-1 rounded-[6px] px-3 text-sm font-medium whitespace-nowrap sm:flex-none", o.key === value ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ApplyForm({
  types, defaultTypeId, defaultFrom, today, employeeId, onBehalf, people, policyMissing,
}: {
  types: ApplyType[]; defaultTypeId?: string; defaultFrom?: string; today: string; employeeId: string | null; onBehalf: boolean;
  people: { id: string; label: string }[] | null; policyMissing: boolean;
}) {
  const router = useRouter();
  const usable = types.filter((t) => t.eligible);
  const [typeId, setTypeId] = React.useState(defaultTypeId && usable.some((t) => t.id === defaultTypeId) ? defaultTypeId : usable[0]?.id ?? "");
  const [from, setFrom] = React.useState(defaultFrom ?? "");
  const [to, setTo] = React.useState(defaultFrom ?? "");
  const [fromPortion, setFromPortion] = React.useState<Portion>("FULL");
  const [toPortion, setToPortion] = React.useState<Portion>("FULL");
  const [reason, setReason] = React.useState("");
  const [approveNow, setApproveNow] = React.useState(onBehalf);
  const [rawPreview, setPreview] = React.useState<Preview | null>(null);
  const [rawError, setPreviewError] = React.useState<string | null>(null);
  const [rawLoading, setLoading] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const type = types.find((t) => t.id === typeId);
  const single = from && to && from === to;
  const isOH = type?.category === "OPTIONAL_HOLIDAY";

  const ready = !!(typeId && from && to && to >= from && employeeId);
  React.useEffect(() => {
    if (!ready) return;
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true);
      const res = await previewLeaveAction({ leaveTypeId: typeId, from, to, fromPortion, toPortion: single ? fromPortion : toPortion, reason, employeeId: onBehalf ? employeeId : undefined, override: onBehalf });
      if (!live) return;
      setLoading(false);
      if (res.ok) {
        setPreview(res.data);
        setPreviewError(null);
      } else {
        setPreview(null);
        setPreviewError(res.error);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [ready, typeId, from, to, fromPortion, toPortion, single, reason, employeeId, onBehalf]);

  const setRange = (f: string, t: string) => {
    setFrom(f);
    setTo(t < f ? f : t);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!employeeId) return;
    setSending(true);
    const res = await applyLeaveAction({ leaveTypeId: typeId, from, to, fromPortion, toPortion: single ? fromPortion : toPortion, reason: reason || null, employeeId: onBehalf ? employeeId : undefined, approveNow: onBehalf && approveNow, override: onBehalf });
    setSending(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(res.message ?? "Sent.");
    router.push(`/leave/requests/${res.data.id}`);
    router.refresh();
  }

  const preview = ready ? rawPreview : null;
  const previewError = ready ? rawError : null;
  const loading = ready && rawLoading;
  const v = preview?.validation;
  const blocking = v ? v.errors.filter((x) => !(onBehalf && x.overridable)) : [];
  const canSend = !!preview && blocking.length === 0 && preview.days.total > 0 && (!type?.reasonRequired || reason.trim().length > 0 || isOH);
  const firstApprovers = preview?.chain.filter((c) => c.order === 1).map((c) => c.name.split(" ")[0]) ?? [];

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pb-24 sm:pb-0">
      {people && (
        <Card className="p-4">
          <Field label="Applying for" htmlFor="emp" hint="HR can apply on someone's behalf, for example when they called in sick.">
            <Select id="emp" value={employeeId ?? ""} onChange={(e) => router.push(`/leave/apply?employee=${e.target.value}`)}>
              <option value="" disabled>Pick an employee</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </Select>
          </Field>
        </Card>
      )}
      {policyMissing && <p className="rounded-[10px] bg-warning-soft px-4 py-3 text-sm text-warning">No leave policy applies to this employee yet. HR can assign one in Leave settings.</p>}

      {employeeId && types.length > 0 && (
        <>
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold">Leave type</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {types.map((t) => {
                const sel = t.id === typeId;
                const sub = t.kind === "per-event" ? `Up to ${fmtNum(t.perEventDays ?? 0)} days` : t.kind === "unpaid" ? "Unpaid" : t.kind === "optional" ? `${fmtNum(t.available ?? 0)} of ${t.quota} left` : `${fmtNum(t.available ?? 0)} available`;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={!t.eligible}
                    title={t.ineligibleReason ?? undefined}
                    onClick={() => setTypeId(t.id)}
                    aria-pressed={sel}
                    className={cn(
                      "flex min-h-[60px] flex-col items-start justify-center rounded-[10px] border px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-45",
                      sel ? "border-transparent ring-2" : "border-border hover:bg-subtle",
                    )}
                    style={sel ? { background: `color-mix(in srgb, ${t.colour} 10%, transparent)`, boxShadow: `0 0 0 2px ${t.colour}` } : undefined}
                  >
                    <span className="flex items-center gap-2 text-sm font-medium">
                      <span className="size-2.5 rounded-full" style={{ background: t.colour }} aria-hidden />
                      {t.name}
                    </span>
                    <span className="text-xs text-fg-muted tnum">{t.eligible ? sub : t.ineligibleReason}</span>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Dates</h2>
              <div className="flex gap-1.5">
                {[["Today", today], ["Tomorrow", addDays(today, 1)]].map(([l, d]) => (
                  <button key={l} type="button" onClick={() => setRange(d, d)} className="h-8 rounded-full border border-border px-3 text-xs font-medium hover:bg-subtle">{l}</button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="From" htmlFor="from">
                <Input id="from" type="date" value={from} onChange={(e) => setRange(e.target.value, to && to >= e.target.value ? to : e.target.value)} required />
              </Field>
              <Field label={isOH ? "Holiday" : "To"} htmlFor="to">
                <Input id="to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required disabled={isOH} />
              </Field>
            </div>
            {type?.halfDayAllowed && from && to && (
              <div className="mt-3 flex flex-col gap-2">
                {single ? (
                  <Choice label="Day part" value={fromPortion} onChange={(k) => setFromPortion(k as Portion)} options={[{ key: "FULL", label: "Full day" }, { key: "FIRST_HALF", label: "First half" }, { key: "SECOND_HALF", label: "Second half" }]} />
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <p className="mb-1 text-xs text-fg-muted">On {fmtDayMonth(from)}</p>
                      <Choice label="Start day part" value={fromPortion} onChange={(k) => setFromPortion(k as Portion)} options={[{ key: "FULL", label: "Full day" }, { key: "SECOND_HALF", label: "From 2nd half" }]} />
                    </div>
                    <div>
                      <p className="mb-1 text-xs text-fg-muted">On {fmtDayMonth(to)}</p>
                      <Choice label="End day part" value={toPortion} onChange={(k) => setToPortion(k as Portion)} options={[{ key: "FULL", label: "Full day" }, { key: "FIRST_HALF", label: "Till 1st half" }]} />
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>

          {(previewError || preview || loading) && (
            <Card className="overflow-hidden" aria-live="polite">
              {previewError ? (
                <p className="flex items-start gap-2 p-4 text-sm text-danger"><XCircle className="mt-0.5 size-4 shrink-0" /> {previewError}</p>
              ) : !preview ? (
                <p className="flex items-center gap-2 p-4 text-sm text-fg-muted"><Loader2 className="size-4 animate-spin" /> Working out your days…</p>
              ) : (
                <>
                  <div className="flex items-center gap-4 border-b border-border p-4" style={{ background: `color-mix(in srgb, ${preview.type.colour} 7%, transparent)` }}>
                    <div className="text-[32px] leading-9 font-semibold tnum" style={{ color: preview.type.colour }}>{fmtNum(preview.days.total)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{preview.days.total === 1 ? "day" : preview.days.total === 0.5 ? "half day" : "days"} of {preview.type.name.toLowerCase()}</div>
                      <div className="text-xs text-fg-muted">
                        {preview.days.offDays > 0 ? `${preview.days.offDays} weekly off or holiday ${preview.days.offDays === 1 ? "day isn't" : "days aren't"} counted` : "Only working days are counted"}
                        {loading && <Loader2 className="ml-2 inline size-3 animate-spin" />}
                      </div>
                    </div>
                    {preview.balance.tracks && preview.balance.before !== null && preview.balance.after !== null && (
                      <div className="text-right text-xs text-fg-muted">
                        <div className="flex items-center justify-end gap-1 text-sm font-semibold text-fg tnum">{fmtNum(preview.balance.before)} <ArrowRight className="size-3.5" /> {fmtNum(preview.balance.after)}</div>
                        balance after
                      </div>
                    )}
                  </div>
                  <ul className="flex flex-wrap gap-1.5 p-4">
                    {preview.days.lines.slice(0, 40).map((l) => (
                      <li
                        key={l.date}
                        title={l.isOff ? l.offLabel : l.isSandwich ? "Counted: sandwiched between leave days" : undefined}
                        className={cn("flex min-w-[52px] flex-col items-center rounded-[6px] border px-2 py-1 text-[11px] leading-4", l.countedDays > 0 ? "border-transparent text-white" : "border-dashed border-border text-fg-muted")}
                        style={l.countedDays > 0 ? { background: preview.type.colour } : undefined}
                      >
                        <span className="font-medium">{fmtWeekday(l.date).slice(0, 3)}</span>
                        <span className="tnum">{fmtDayMonth(l.date)}</span>
                        <span>{l.countedDays === 0.5 ? "½" : l.countedDays === 1 ? (l.isSandwich ? "1 · S" : "1") : l.offKind === "HOLIDAY" ? "Hol" : "Off"}</span>
                      </li>
                    ))}
                    {preview.days.lines.length > 40 && <li className="self-center text-xs text-fg-muted">+{preview.days.lines.length - 40} more days</li>}
                  </ul>
                  {v && (v.errors.length > 0 || v.warnings.length > 0 || v.info.length > 0) && (
                    <ul className="flex flex-col gap-2 px-4 pb-4 text-sm">
                      {v.errors.map((x) => (
                        <li key={x.code} className={cn("flex items-start gap-2", onBehalf && x.overridable ? "text-warning" : "text-danger")}>
                          {onBehalf && x.overridable ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : <XCircle className="mt-0.5 size-4 shrink-0" />}
                          <span>{x.message}{onBehalf && x.overridable ? " As HR you can still go ahead." : ""}</span>
                        </li>
                      ))}
                      {v.warnings.map((x) => <li key={x.code} className="flex items-start gap-2 text-warning"><AlertTriangle className="mt-0.5 size-4 shrink-0" /> {x.message}</li>)}
                      {v.info.map((x) => <li key={x} className="flex items-start gap-2 text-fg-muted"><Info className="mt-0.5 size-4 shrink-0" /> {x}</li>)}
                    </ul>
                  )}
                  <div className="grid grid-cols-1 gap-3 border-t border-border p-4 text-sm sm:grid-cols-2">
                    <div>
                      <div className="text-xs text-fg-muted">Goes to</div>
                      {preview.autoApprove || (onBehalf && approveNow) ? (
                        <div className="mt-0.5 flex items-center gap-1.5 font-medium text-success"><CheckCircle2 className="size-4" /> Approved straight away</div>
                      ) : (
                        <ol className="mt-0.5 flex flex-wrap items-center gap-1 font-medium">
                          {[...new Set(preview.chain.map((c) => c.order))].map((o, i) => (
                            <li key={o} className="flex items-center gap-1">
                              {i > 0 && <ArrowRight className="size-3.5 text-fg-muted" />}
                              {preview.chain.filter((c) => c.order === o).map((c) => c.name.split(" ")[0]).join(" or ")}
                              {preview.chain.find((c) => c.order === o)?.role === "HR" ? " (HR)" : ""}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>
                    <div>
                      <div className="text-xs text-fg-muted">Team on those days</div>
                      {preview.teamOff.length === 0 ? (
                        <div className="mt-0.5 font-medium">No one else is off</div>
                      ) : (
                        <div className="mt-0.5 flex items-start gap-1.5 font-medium"><Users className="mt-0.5 size-4 shrink-0 text-warning" />{preview.teamOff.slice(0, 3).map((t) => `${t.names.join(", ")} on ${fmtDayMonth(t.date)}`).join("; ")}</div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </Card>
          )}

          <Card className="p-4">
            <Field label="Reason" htmlFor="reason" required={type?.reasonRequired && !isOH} hint={v?.docRequired ? `A document is needed${v.docDueDate ? ` by ${fmtDate(v.docDueDate)}` : ""}. You can send it to HR after applying.` : "Your manager sees this."}>
              <Textarea id="reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={isOH ? "Optional" : "For example: family function in Nashik"} />
            </Field>
            {onBehalf && (
              <div className="mt-3">
                <Checkbox label="Approve it now (skip the manager's approval)" checked={approveNow} onChange={(e) => setApproveNow(e.target.checked)} />
              </div>
            )}
          </Card>

          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 p-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0">
            <div className="mx-auto flex max-w-3xl items-center gap-3">
              <p className="hidden flex-1 text-sm text-fg-muted sm:block">
                {preview ? (preview.autoApprove || (onBehalf && approveNow) ? "This will be approved straight away." : `${firstApprovers.join(" or ")} will get a notification.`) : "Pick dates to see the summary."}
              </p>
              <Button type="submit" disabled={!canSend || sending} className="w-full sm:w-auto">
                {sending && <Loader2 className="animate-spin" />}
                {preview ? `Send ${fmtDays(preview.days.total)} ${onBehalf && approveNow ? "and approve" : "for approval"}` : "Send for approval"}
              </Button>
            </div>
          </div>
        </>
      )}
    </form>
  );
}
