// Small presentational pieces shared by the Tasks screens (chips, section
// headings, progress). No hooks, so server and client components can use them.
import * as React from "react";
import { cn } from "@/lib/utils";

/** Toggle chip: 44 px tap target on phones, colour + check when picked. */
export function TaskChip({
  selected,
  onClick,
  children,
  tone = "primary",
  disabled,
  className,
  title,
}: {
  selected?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  tone?: "primary" | "danger" | "warning";
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  const on =
    tone === "danger"
      ? "border-danger bg-danger-soft text-danger"
      : tone === "warning"
        ? "border-warning bg-warning-soft text-warning"
        : "border-primary bg-primary-soft text-primary";
  return (
    <button
      type="button"
      aria-pressed={!!selected}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors lg:min-h-9",
        "focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none disabled:opacity-50",
        selected ? on : "border-border bg-surface text-fg hover:border-fg-muted/40 hover:bg-subtle",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function ChipRow({ className, children, label }: { className?: string; children: React.ReactNode; label?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {children}
    </div>
  );
}

/** Heading inside a card section: title, optional count and trailing action. */
export function SectionTitle({ title, meta, action, className }: { title: string; meta?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <h2 className="flex items-baseline gap-2 text-[15px] font-semibold">
        {title}
        {meta !== undefined && meta !== null && <span className="text-sm font-normal text-fg-muted tnum">{meta}</span>}
      </h2>
      {action}
    </div>
  );
}

/** Thin progress bar (checklist, logged vs estimate). */
export function ThinProgress({ value, max, tone = "primary", className, label }: { value: number; max: number; tone?: "primary" | "success" | "warning" | "danger"; className?: string; label?: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const bar = { primary: "bg-primary", success: "bg-success", warning: "bg-warning", danger: "bg-danger" }[tone];
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label} className={cn("h-1.5 w-full overflow-hidden rounded-full bg-subtle", className)}>
      <div className={cn("h-full rounded-full transition-[width]", bar)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Soft coloured note box (warnings, banners). */
export function Callout({ tone = "info", icon, title, children, action, className }: { tone?: "info" | "warning" | "danger" | "success" | "neutral"; icon?: React.ReactNode; title?: React.ReactNode; children?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  const tones = {
    info: "border-info/25 bg-info-soft text-fg",
    warning: "border-warning/30 bg-warning-soft text-fg",
    danger: "border-danger/30 bg-danger-soft text-fg",
    success: "border-success/30 bg-success-soft text-fg",
    neutral: "border-border bg-subtle text-fg",
  };
  const iconTone = { info: "text-info", warning: "text-warning", danger: "text-danger", success: "text-success", neutral: "text-fg-muted" };
  return (
    <div className={cn("flex gap-3 rounded-[12px] border px-4 py-3 text-sm", tones[tone], className)}>
      {icon && <span className={cn("mt-0.5 shrink-0 [&_svg]:size-[18px]", iconTone[tone])}>{icon}</span>}
      <div className="min-w-0 flex-1">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cn(title && "mt-0.5", "text-fg-muted")}>{children}</div>}
        {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
      </div>
    </div>
  );
}
