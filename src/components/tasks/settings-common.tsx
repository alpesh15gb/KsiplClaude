"use client";

// Form pieces for Tasks & timesheets settings: sections, switch rows, a
// sticky "Save changes" bar and a small hook that tracks unsaved edits.
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import type { Result } from "@/lib/services/org-common";

export function SettingsSection({ title, description, children, className }: { title: string; description?: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={cn("overflow-hidden", className)}>
      <div className="border-b border-border px-4 py-3.5 lg:px-5">
        <h2 className="text-[16px] leading-6 font-semibold lg:text-[15px]">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] text-fg-muted">{description}</p>}
      </div>
      <div className="divide-y divide-border">{children}</div>
    </Card>
  );
}

/** Label and hint on the left, the control on the right (stacked on phones). */
export function SettingRow({ label, hint, htmlFor, children, error, className }: { label: string; hint?: React.ReactNode; htmlFor?: string; children: React.ReactNode; error?: string; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 lg:px-5", className)}>
      <div className="min-w-0 sm:max-w-[60%]">
        <label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-[13px] text-fg-muted">{hint}</p>}
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </div>
      <div className="shrink-0 sm:min-w-44 sm:text-right">{children}</div>
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none disabled:opacity-50",
        checked ? "bg-primary" : "bg-[var(--neutral-200)]",
      )}
    >
      <span aria-hidden className={cn("absolute left-0.5 size-6 rounded-full bg-white shadow-sm transition-transform", checked && "translate-x-5")} />
    </button>
  );
}

export function SwitchRow({ label, hint, checked, onChange, disabled }: { label: string; hint?: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = React.useId();
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3.5 lg:px-5">
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium">
          {label}
        </label>
        {hint && <p className="mt-0.5 text-[13px] text-fg-muted">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  );
}

/** Tracks edits against the saved values and saves only what changed. */
export function useSettingsForm<T extends Record<string, unknown>>(saved: T, action: (patch: Record<string, unknown>) => Promise<Result<unknown>>) {
  const [values, setValues] = React.useState<T>(saved);
  const [base, setBase] = React.useState<T>(saved);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [pending, start] = React.useTransition();
  // New server values after a save or a refresh: adopt them.
  const [seen, setSeen] = React.useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setBase(saved);
    setValues(saved);
  }
  const changed = Object.keys(values).filter((k) => JSON.stringify(values[k]) !== JSON.stringify(base[k]));
  const set = <K extends keyof T>(k: K, v: T[K]) => {
    setValues((s) => ({ ...s, [k]: v }));
    setErrors((e) => {
      if (!e[k as string]) return e;
      const n = { ...e };
      delete n[k as string];
      return n;
    });
  };
  const save = () => {
    const patch = Object.fromEntries(changed.map((k) => [k, values[k]]));
    start(async () => {
      try {
        const r = await action(patch);
        if (r.ok) {
          toast.success(r.message ?? "Saved.");
          setBase(values);
          setErrors({});
        } else {
          setErrors(Object.fromEntries(Object.entries(r.fieldErrors ?? {}).map(([k, v]) => [k.split(".")[0], v[0]])));
          toast.error(r.error);
        }
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });
  };
  return { values, set, dirty: changed.length > 0, changedCount: changed.length, pending, save, reset: () => setValues(base), errors };
}

export function SaveBar({ dirty, count, pending, onSave, onReset }: { dirty: boolean; count: number; pending: boolean; onSave: () => void; onReset: () => void }) {
  return (
    <div
      className={cn(
        "sticky bottom-20 z-20 mt-4 flex items-center gap-3 rounded-[10px] border border-border bg-surface shadow-card/95 px-4 py-3 shadow-lg backdrop-blur transition-all lg:bottom-4",
        dirty ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0",
      )}
      aria-hidden={!dirty}
    >
      <span className="flex-1 text-sm text-fg-muted">
        {count} unsaved {count === 1 ? "change" : "changes"}
      </span>
      <Button variant="ghost" onClick={onReset} disabled={pending} tabIndex={dirty ? 0 : -1}>
        Undo
      </Button>
      <Button onClick={onSave} disabled={pending || !dirty} tabIndex={dirty ? 0 : -1}>
        {pending ? "Saving…" : "Save changes"}
      </Button>
    </div>
  );
}

export const WEEKDAYS_ISO = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 7, label: "Sunday" },
];

/** Result shape every settings action returns. */
export type ActionResult = Result<unknown>;
