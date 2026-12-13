import * as React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Breadcrumbs } from "./breadcrumbs";

/** Screen title row: breadcrumb, title, optional subtitle, actions on the right. */
export function PageHeader({
  title,
  description,
  actions,
  back,
  crumbs = true,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  back?: React.ReactNode;
  /** Show the Home › Section › Page trail above the title (web only). */
  crumbs?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between lg:mb-5", className)}>
      <div className="min-w-0">
        {back}
        {!back && crumbs && <Breadcrumbs title={title} />}
        <h1 className="text-[20px] leading-7 font-bold tracking-[-0.01em] lg:text-[22px]">{title}</h1>
        {description && <p className="mt-0.5 max-w-3xl text-sm text-fg-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Line icon, one sentence, one action (ui-guide §10). */
export function EmptyState({
  icon: Icon,
  title,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 px-6 py-12 text-center", className)}>
      {Icon && (
        <span className="flex size-14 items-center justify-center rounded-full bg-primary-soft text-primary">
          <Icon className="size-7" strokeWidth={1.75} aria-hidden />
        </span>
      )}
      <p className="max-w-sm text-sm text-fg-muted">{title}</p>
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-subtle", className)} />;
}

/** List row: avatar/icon, title, subtitle, trailing meta (min 56pt). */
export function ListRow({
  leading,
  title,
  subtitle,
  trailing,
  className,
}: {
  leading?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-14 items-center gap-3 px-4 py-2.5", className)}>
      {leading}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{title}</div>
        {subtitle && <div className="truncate text-xs text-fg-muted">{subtitle}</div>}
      </div>
      {trailing}
    </div>
  );
}

/** Read-only label/value pair for detail screens. */
export function DetailItem({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{value ?? "—"}</dd>
    </div>
  );
}
