import * as React from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowDownRight, ArrowUpRight, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export type StatTone = "primary" | "navy" | "success" | "info" | "warning" | "danger" | "purple" | "pink" | "teal";

const TONE: Record<StatTone, string> = {
  primary: "bg-primary text-white",
  navy: "bg-navy text-white",
  success: "bg-success text-white",
  info: "bg-info text-white",
  warning: "bg-accent text-white",
  danger: "bg-danger text-white",
  purple: "bg-purple text-white",
  pink: "bg-pink text-white",
  teal: "bg-teal text-white",
};

const SOFT: Record<StatTone, string> = {
  primary: "bg-primary-soft text-primary",
  navy: "bg-navy-soft text-navy dark:text-fg",
  success: "bg-success-soft text-success",
  info: "bg-info-soft text-info",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  purple: "bg-purple-soft text-purple",
  pink: "bg-pink-soft text-pink",
  teal: "bg-teal-soft text-teal",
};

/** Round coloured icon used on stat tiles and list rows. */
export function IconBubble({ icon: Icon, tone = "primary", soft, size = 40, className }: { icon: LucideIcon; tone?: StatTone; soft?: boolean; size?: number; className?: string }) {
  return (
    <span
      style={{ width: size, height: size }}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full", soft ? SOFT[tone] : TONE[tone], className)}
      aria-hidden
    >
      <Icon style={{ width: size * 0.48, height: size * 0.48 }} />
    </span>
  );
}

/**
 * KPI tile: round icon, label, big number, optional change and "View all".
 * The number is the point; everything else is quiet.
 */
export function StatTile({
  icon,
  tone = "primary",
  label,
  value,
  hint,
  delta,
  href,
  className,
}: {
  icon: LucideIcon;
  tone?: StatTone;
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  /** Positive = up (good), negative = down. Shown as "+4.2%". */
  delta?: { value: number; label?: string; goodWhenUp?: boolean };
  href?: string;
  className?: string;
}) {
  const up = delta && delta.value >= 0;
  const good = delta && (delta.goodWhenUp === false ? !up : up);
  return (
    <div className={cn("flex flex-col gap-3 rounded-[10px] border border-border bg-surface p-4 shadow-card lg:p-5", className)}>
      <div className="flex items-start justify-between gap-3">
        <IconBubble icon={icon} tone={tone} size={40} />
        {delta && (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold",
              good ? "bg-success-soft text-success" : "bg-danger-soft text-danger",
            )}
          >
            {up ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownRight className="size-3.5" aria-hidden />}
            {up ? "+" : ""}
            {delta.value}%
            {delta.label && <span className="sr-only"> {delta.label}</span>}
          </span>
        )}
      </div>
      <div>
        <div className="text-[13px] font-medium text-fg-muted">{label}</div>
        <div className="tnum mt-0.5 text-[24px] leading-8 font-bold">{value}</div>
        {hint && <div className="mt-0.5 text-xs text-fg-muted">{hint}</div>}
      </div>
      {href && (
        <Link href={href} className="mt-auto inline-flex items-center gap-0.5 text-[13px] font-medium text-fg-muted hover:text-primary">
          View all <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
    </div>
  );
}

/** Compact tile for tight grids: icon left, number and label right. */
export function MiniStat({ icon, tone = "primary", label, value, href }: { icon: LucideIcon; tone?: StatTone; label: string; value: React.ReactNode; href?: string }) {
  const body = (
    <>
      <IconBubble icon={icon} tone={tone} soft size={42} />
      <div className="min-w-0">
        <div className="tnum text-[20px] leading-7 font-bold">{value}</div>
        <div className="truncate text-xs text-fg-muted">{label}</div>
      </div>
    </>
  );
  const cls = "flex items-center gap-3 rounded-[10px] border border-border bg-surface p-3.5 shadow-card";
  return href ? (
    <Link href={href} className={cn(cls, "hover:border-primary/40")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
