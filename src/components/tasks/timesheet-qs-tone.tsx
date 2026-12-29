// Colours of the QS work types. Server-safe.
import * as React from "react";
import { cn } from "@/lib/utils";
import { QS_KIND_DEFS, type QsKind } from "@/shared/qs";

export const QS_TONE: Record<string, string> = {
  blue: "bg-info-soft text-info",
  teal: "bg-teal-soft text-teal",
  amber: "bg-warning-soft text-warning",
  green: "bg-success-soft text-success",
  purple: "bg-purple-soft text-purple",
  coral: "bg-primary-soft text-primary",
  pink: "bg-pink-soft text-pink",
  gray: "bg-subtle text-fg-muted",
  red: "bg-danger-soft text-danger",
};

/** Coloured chip with the short name of a QS work type. */
export function QsKindChip({ kind, className }: { kind: string | null | undefined; className?: string }) {
  if (!kind || !(kind in QS_KIND_DEFS)) return null;
  const def = QS_KIND_DEFS[kind as QsKind];
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", QS_TONE[def.tone], className)}>{def.short}</span>;
}
