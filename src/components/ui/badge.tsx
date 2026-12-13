import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Status pill: always colour + word, never colour alone.
export const pillVariants = cva(
  "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      tone: {
        neutral: "bg-subtle text-fg-muted",
        primary: "bg-primary-soft text-primary",
        success: "bg-success-soft text-success",
        warning: "bg-warning-soft text-warning",
        danger: "bg-danger-soft text-danger",
        info: "bg-info-soft text-info",
        accent: "bg-warning-soft text-warning",
        navy: "bg-navy-soft text-navy dark:text-fg",
        purple: "bg-purple-soft text-purple",
      },
      solid: { true: "", false: "" },
    },
    compoundVariants: [
      { tone: "success", solid: true, className: "bg-success text-white" },
      { tone: "danger", solid: true, className: "bg-danger text-white" },
      { tone: "primary", solid: true, className: "bg-primary text-white" },
      { tone: "info", solid: true, className: "bg-info text-white" },
      { tone: "navy", solid: true, className: "bg-navy text-white" },
    ],
    defaultVariants: { tone: "neutral", solid: false },
  },
);

export type Tone = NonNullable<VariantProps<typeof pillVariants>["tone"]>;

export function StatusPill({
  className,
  tone,
  solid,
  dot,
  children,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof pillVariants> & { dot?: boolean }) {
  return (
    <span className={cn(pillVariants({ tone, solid }), className)} {...props}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** "Done 9" style count chip. */
export function StatChip({ label, value, tone = "neutral" }: { label: string; value: number | string; tone?: Tone }) {
  return (
    <span className={cn(pillVariants({ tone }), "px-3 py-1 text-[13px]")}>
      {label} <span className="tnum font-semibold">{value}</span>
    </span>
  );
}
