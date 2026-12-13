import * as React from "react";
import type { EmployeeStatus } from "@prisma/client";
import { StatusPill } from "@/components/ui/badge";
import { LABELS } from "@/lib/services/employee-schemas";
import { stateName } from "@/lib/constants/india";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<EmployeeStatus, "success" | "neutral" | "info" | "warning" | "danger"> = {
  ACTIVE: "success",
  DRAFT: "neutral",
  INVITED: "info",
  ON_NOTICE: "warning",
  EXITED: "danger",
};

/** Colour + word, never colour alone (ui-guide §6). */
export function EmployeeStatusPill({ status, className }: { status: EmployeeStatus | null | undefined; className?: string }) {
  if (!status) return null;
  return (
    <StatusPill tone={STATUS_TONE[status]} className={className}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {LABELS.status[status]}
    </StatusPill>
  );
}

/** Section card used on profile and edit screens. */
export function Section({
  title,
  description,
  action,
  children,
  className,
  id,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section id={id} className={cn("rounded-[10px] border border-border bg-surface shadow-card", className)}>
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h2 className="text-[16px] leading-6 font-semibold lg:text-[15px]">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
        </div>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

/** Label/value grid: one column on phones, two or three on wider screens. */
export function Facts({ children, cols = 2 }: { children: React.ReactNode; cols?: 2 | 3 }) {
  return <dl className={cn("grid grid-cols-1 gap-x-6 gap-y-4 text-sm sm:grid-cols-2", cols === 3 && "lg:grid-cols-3")}>{children}</dl>;
}

export function Fact({ label, children, className }: { label: string; children?: React.ReactNode; className?: string }) {
  const empty = children === null || children === undefined || children === "" || children === false;
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{empty ? <span className="text-fg-muted">—</span> : children}</dd>
    </div>
  );
}

type Address = { line1?: string; line2?: string; city?: string; district?: string; stateCode?: string; pincode?: string } | null | undefined;

export function formatAddress(a: Address): string | null {
  if (!a) return null;
  const parts = [a.line1, a.line2, a.city, a.district, a.stateCode ? stateName(a.stateCode) : undefined, a.pincode].filter((x) => x && String(x).trim());
  return parts.length ? parts.join(", ") : null;
}

export function YesNo({ value }: { value: boolean }) {
  return <StatusPill tone={value ? "success" : "neutral"}>{value ? "Applicable" : "Not applicable"}</StatusPill>;
}
