// Small presentational pieces shared by the asset screens (server-safe, no hooks).
import { createElement, type ComponentProps } from "react";
import Link from "next/link";
import { Armchair, Box, Car, CardSim, HardHat, Laptop, Monitor, Printer, Ruler, Smartphone, Wrench, type LucideIcon } from "lucide-react";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  ASSET_CONDITION_LABEL,
  ASSET_REQUEST_STATUS_LABEL,
  ASSET_STATUS_LABEL,
  type AssetConditionKey,
  type AssetRequestStatusKey,
  type AssetStatusKey,
} from "@/shared/assets";

const ICONS: Record<string, LucideIcon> = {
  laptop: Laptop,
  smartphone: Smartphone,
  sim: CardSim,
  car: Car,
  wrench: Wrench,
  "hard-hat": HardHat,
  ruler: Ruler,
  monitor: Monitor,
  printer: Printer,
  armchair: Armchair,
  box: Box,
};

export const ICON_CHOICES = Object.keys(ICONS);

export function categoryIcon(name: string): LucideIcon {
  return ICONS[name] ?? Box;
}

/** The category's icon as an element (unknown names fall back to a box). */
export function CategoryIcon({ name, ...props }: { name: string } & ComponentProps<LucideIcon>) {
  return createElement(categoryIcon(name), props);
}

type Tone = "neutral" | "primary" | "success" | "warning" | "danger" | "info" | "accent";

const STATUS_TONE: Record<AssetStatusKey, Tone> = {
  IN_STOCK: "success",
  ISSUED: "primary",
  IN_REPAIR: "warning",
  LOST: "danger",
  RETIRED: "neutral",
};

/** Tinted square with the category's icon (list rows, cards). */
export function CategoryBadge({ icon, size = 40, className, tone = "primary" }: { icon: string; size?: number; className?: string; tone?: "primary" | "muted" }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[10px]",
        tone === "primary" ? "bg-primary-soft text-primary" : "bg-subtle text-fg-muted",
        className,
      )}
    >
      <CategoryIcon name={icon} className="size-[45%]" strokeWidth={1.75} />
    </span>
  );
}

export function AssetStatusPill({ status, className }: { status: AssetStatusKey; className?: string }) {
  return (
    <StatusPill tone={STATUS_TONE[status]} className={className}>
      {ASSET_STATUS_LABEL[status]}
    </StatusPill>
  );
}

/** Coloured dot + word, for dense rows on phones. */
export function AssetStatusDot({ status }: { status: AssetStatusKey }) {
  const cls = { success: "bg-success", primary: "bg-primary", warning: "bg-warning", danger: "bg-danger", neutral: "bg-muted", info: "bg-info", accent: "bg-accent" }[STATUS_TONE[status]];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-fg-muted">
      <span className={cn("size-2 rounded-full", cls)} aria-hidden />
      {ASSET_STATUS_LABEL[status]}
    </span>
  );
}

const CONDITION_TONE: Record<AssetConditionKey, string> = {
  NEW: "text-success",
  GOOD: "text-success",
  FAIR: "text-warning",
  DAMAGED: "text-danger",
  NOT_WORKING: "text-danger",
};

export function ConditionText({ condition, className }: { condition: AssetConditionKey; className?: string }) {
  return <span className={cn("font-medium", CONDITION_TONE[condition], className)}>{ASSET_CONDITION_LABEL[condition]}</span>;
}

const REQUEST_TONE: Record<AssetRequestStatusKey, Tone> = {
  PENDING: "warning",
  APPROVED: "info",
  REJECTED: "danger",
  WITHDRAWN: "neutral",
  FULFILLED: "success",
};

export function RequestStatusPill({ status, forHr }: { status: AssetRequestStatusKey; forHr?: boolean }) {
  const label = forHr ? { ...ASSET_REQUEST_STATUS_LABEL, APPROVED: "Ready to issue", FULFILLED: "Issued" }[status] : ASSET_REQUEST_STATUS_LABEL[status];
  return <StatusPill tone={REQUEST_TONE[status]}>{label}</StatusPill>;
}

/** Tabs across the asset screens. */
export function AssetsSubNav({ items, active }: { items: { href: string; label: string; count?: number }[]; active: string }) {
  if (items.length < 2) return null;
  return (
    <nav aria-label="Asset sections" className="-mx-4 mb-1 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === active ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium",
            t.href === active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg",
          )}
        >
          {t.label}
          {t.count ? <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-white tnum">{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** Small "label value" stat used in summary strips. */
export function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "success" | "primary" | "warning" | "danger" }) {
  const cls = tone ? { success: "text-success", primary: "text-primary", warning: "text-warning", danger: "text-danger" }[tone] : "";
  return (
    <div className="min-w-0">
      <div className={cn("text-[22px] leading-7 font-semibold tnum", cls)}>{value}</div>
      <div className="truncate text-xs text-fg-muted">{label}</div>
    </div>
  );
}
