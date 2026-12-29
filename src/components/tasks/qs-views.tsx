// Server-safe pieces of the QS screens: tabs, filter bar, stage pill.
import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { QsKindChip } from "./timesheet-qs-tone";

const TABS = [
  { href: "/timesheets/qs", label: "Board" },
  { href: "/timesheets/qs/register", label: "Register" },
  { href: "/timesheets/qs/plan", label: "Weekly plan" },
  { href: "/timesheets/qs/reports", label: "Reports" },
  { href: "/timesheets/qs/mis", label: "Monthly MIS" },
];

export function QsTabs({ active }: { active: "/timesheets/qs" | "/timesheets/qs/register" | "/timesheets/qs/reports" | "/timesheets/qs/plan" | "/timesheets/qs/mis" }) {
  return (
    <nav aria-label="QS" className="mb-4 flex gap-1 overflow-x-auto border-b border-border">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === active ? "page" : undefined}
          className={cn("-mb-px inline-flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm font-medium", t.href === active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export const KindChip = QsKindChip;

export function StagePill({ label, done, overdue }: { label: string; done?: boolean; overdue?: boolean }) {
  return (
    <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", done ? "bg-success-soft text-success" : overdue ? "bg-danger-soft text-danger" : "bg-subtle text-fg")}>
      {label}
      {overdue && !done ? " · overdue" : ""}
    </span>
  );
}

/** A plain GET form for filters, so filters work without JavaScript and stay in the address. */
export function FilterBar({ children, action, reset }: { children: React.ReactNode; action: string; reset?: boolean }) {
  return (
    <form action={action} method="get" className="mb-4 flex flex-wrap items-end gap-3 rounded-[10px] border border-border bg-surface p-3">
      {children}
      <button type="submit" className="inline-flex min-h-10 items-center rounded-[6px] bg-primary px-4 text-sm font-medium text-white hover:bg-primary/90">
        Show
      </button>
      {reset && (
        <Link href={action} className="inline-flex min-h-10 items-center px-2 text-sm text-fg-muted hover:text-primary">
          Clear
        </Link>
      )}
    </form>
  );
}

export function FilterSelect({ label, name, value, options, className }: { label: string; name: string; value: string; options: { value: string; label: string }[]; className?: string }) {
  return (
    <label className={cn("flex min-w-40 flex-col gap-1 text-[13px] font-medium", className)}>
      {label}
      <select name={name} defaultValue={value} className="h-10 rounded-[6px] border border-input bg-surface px-2 text-sm font-normal">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function FilterDate({ label, name, value }: { label: string; name: string; value: string }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] font-medium">
      {label}
      <input type="date" name={name} defaultValue={value} className="h-10 rounded-[6px] border border-input bg-surface px-2 text-sm font-normal" />
    </label>
  );
}
