import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

// Status pill: always colour + word (ui-guide §6, §12.1).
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
        accent: "bg-[color-mix(in_srgb,var(--accent-500)_18%,transparent)] text-[color-mix(in_srgb,var(--accent-500)_70%,black)] dark:text-accent",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export function StatusPill({
  className,
  tone,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof pillVariants>) {
  return <span className={cn(pillVariants({ tone }), className)} {...props} />;
}

/** "Done 9" style count chip (ui-guide §12.4). */
export function StatChip({ label, value, tone = "neutral" }: { label: string; value: number | string; tone?: VariantProps<typeof pillVariants>["tone"] }) {
  return (
    <span className={cn(pillVariants({ tone }), "px-3 py-1 text-[13px]")}>
      {label} <span className="tnum font-semibold">{value}</span>
    </span>
  );
}
