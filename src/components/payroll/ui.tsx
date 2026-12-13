// Payroll presentational pieces (server-safe).
import * as React from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹ amount with Indian grouping. Whole rupees unless `paise`. */
export function rupees(n: number | null | undefined, paise = false) {
  const v = n ?? 0;
  return `${v < 0 ? "-" : ""}₹${(paise ? inr2 : inr).format(Math.abs(v))}`;
}

/** Short form for big totals: ₹18.4 L, ₹1.2 Cr. */
export function rupeesShort(n: number) {
  const a = Math.abs(n);
  if (a >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (a >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return rupees(n);
}

export function Money({ value, className, paise }: { value: number | null | undefined; className?: string; paise?: boolean }) {
  return <span className={cn("tnum", className)}>{rupees(value, paise)}</span>;
}

const RUN_TONE: Record<string, React.ComponentProps<typeof StatusPill>["tone"]> = {
  DRAFT: "neutral",
  ATTENDANCE_LOCKED: "info",
  COMPUTED: "info",
  IN_APPROVAL: "warning",
  APPROVED: "primary",
  PUBLISHED: "primary",
  PAID: "success",
  LOCKED: "success",
};

export function RunStatusPill({ status, label, parallel }: { status: string; label: string; parallel?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusPill tone={RUN_TONE[status] ?? "neutral"}>{label}</StatusPill>
      {parallel && <StatusPill tone="accent">Parallel</StatusPill>}
    </span>
  );
}

/** Horizontal stepper on desktop, compact "Step 3 of 7" bar on phones. */
export function RunStepper({ steps, current }: { steps: { key: string; label: string }[]; current: number }) {
  const pct = Math.round(((current + 1) / steps.length) * 100);
  return (
    <div>
      <div className="sm:hidden">
        <div className="flex items-center justify-between text-xs text-fg-muted">
          <span>
            Step {Math.min(current + 1, steps.length)} of {steps.length}
          </span>
          <span className="font-medium text-fg">{steps[Math.min(current, steps.length - 1)]?.label}</span>
        </div>
        <div className="mt-2 h-1.5 rounded-full bg-subtle">
          <div className="h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <ol className="hidden items-center sm:flex" aria-label="Payroll steps">
        {steps.map((s, i) => {
          const done = i < current;
          const here = i === current;
          return (
            <li key={s.key} className="flex flex-1 items-center last:flex-none">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold",
                    done && "border-primary bg-primary text-white",
                    here && "border-accent bg-accent text-[#3b2600]",
                    !done && !here && "border-border text-fg-muted",
                  )}
                  aria-current={here ? "step" : undefined}
                >
                  {done ? <Check className="size-4" aria-hidden /> : i + 1}
                </span>
                <span className={cn("text-xs whitespace-nowrap", here ? "font-semibold text-fg" : "text-fg-muted")}>{s.label}</span>
              </div>
              {i < steps.length - 1 && <span className={cn("mx-2 h-px flex-1", done ? "bg-primary" : "bg-border")} aria-hidden />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Large figure tile used on payroll summaries. */
export function Figure({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "accent" | "primary" }) {
  return (
    <div
      className={cn(
        "rounded-[10px] border border-border bg-surface shadow-card p-4",
        tone === "accent" && "border-transparent bg-[color-mix(in_srgb,var(--accent-500)_14%,var(--color-surface))]",
        tone === "primary" && "border-transparent bg-primary-soft",
      )}
    >
      <p className="text-xs text-fg-muted">{label}</p>
      <p className="mt-1 text-[22px] leading-7 font-semibold tnum">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-fg-muted">{hint}</p>}
    </div>
  );
}

/** Underlined tab strip driven by ?tab= links (same look as Approvals). */
export function LinkTabs({ tabs, active, label }: { tabs: { key: string; label: string; href: string; count?: number }[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          scroll={false}
          aria-current={t.key === active ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium",
            t.key === active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg",
          )}
        >
          {t.label}
          {t.count ? <span className="rounded-full bg-subtle px-1.5 text-[11px] leading-5 font-semibold text-fg-muted tnum">{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** Simple horizontal bar, for "where the money goes". */
export function SplitBar({ parts }: { parts: { label: string; value: number; className: string }[] }) {
  const total = parts.reduce((t, p) => t + Math.max(0, p.value), 0) || 1;
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-subtle" role="img" aria-label={parts.map((p) => `${p.label} ${rupees(p.value)}`).join(", ")}>
        {parts.map((p) => (
          <div key={p.label} className={p.className} style={{ width: `${(Math.max(0, p.value) / total) * 100}%` }} />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-4">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2">
            <span className={cn("size-2.5 shrink-0 rounded-full", p.className)} aria-hidden />
            <span className="text-fg-muted">{p.label}</span>
            <span className="ml-auto font-medium tnum">{rupeesShort(p.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Small "‹ Back to …" link above a page title. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mb-1 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-primary">
      <span aria-hidden>‹</span> {label}
    </Link>
  );
}

/** Label/value pairs in a tidy two-column list. */
export function KeyValues({ items, className }: { items: { label: string; value: React.ReactNode; strong?: boolean }[]; className?: string }) {
  return (
    <dl className={cn("divide-y divide-border", className)}>
      {items.map((it, i) => (
        <div key={i} className="flex items-center justify-between gap-4 py-2 text-sm">
          <dt className="text-fg-muted">{it.label}</dt>
          <dd className={cn("text-right tnum", it.strong && "font-semibold")}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
