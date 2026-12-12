"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** Colour dot + short code, e.g. ● GEN. */
export function ShiftDot({ colour, className }: { colour: string | null; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full", className)} style={{ background: colour ?? "var(--muted-400)" }} />;
}

/** Compact roster chip: shift code on a soft tint of its colour, or WO. */
export function RosterChip({
  code,
  colour,
  weeklyOff,
  changed,
  halfOff,
  className,
}: {
  code: string | null;
  colour: string | null;
  weeklyOff?: boolean;
  changed?: boolean;
  halfOff?: boolean;
  className?: string;
}) {
  if (weeklyOff) {
    return (
      <span className={cn("relative inline-flex h-7 min-w-12 items-center justify-center rounded-md bg-subtle px-2 text-xs font-semibold text-fg-muted", className)}>
        WO
        {changed && <ChangedMark />}
      </span>
    );
  }
  if (!code) {
    return (
      <span className={cn("relative inline-flex h-7 min-w-12 items-center justify-center rounded-md border border-dashed border-border px-2 text-xs text-fg-muted", className)}>
        —{changed && <ChangedMark />}
      </span>
    );
  }
  const c = colour ?? "#6b7280";
  return (
    <span
      className={cn("relative inline-flex h-7 min-w-12 items-center justify-center gap-1 rounded-md px-2 text-xs font-semibold", className)}
      style={{ background: `color-mix(in srgb, ${c} 16%, transparent)`, color: `color-mix(in srgb, ${c} 75%, var(--neutral-900))` }}
    >
      {code}
      {halfOff && <span className="font-normal">½</span>}
      {changed && <ChangedMark />}
    </span>
  );
}

function ChangedMark() {
  return <span aria-label="changed on the roster" title="Changed on the roster" className="absolute -top-1 -right-1 size-2 rounded-full bg-accent ring-2 ring-surface" />;
}

/** Toggle chip backed by a real checkbox (so the form posts it). */
export function ChipCheckbox({ name, value, label, checked, onChange, disabled }: { name: string; value: string; label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label
      className={cn(
        "inline-flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border px-3 text-sm font-medium select-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/40",
        checked ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-fg hover:bg-subtle",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <input type="checkbox" className="sr-only" name={name} value={value} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
