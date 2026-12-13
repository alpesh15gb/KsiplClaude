import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export type SegmentedItem = { key: string; label: React.ReactNode; href?: string; onSelect?: () => void };

/**
 * Two or three mutually exclusive views ("Direct reports | Everyone below me").
 * Items with `href` render as links (server pages driven by the URL); items
 * with `onSelect` render as buttons (client state). 44px tap targets.
 */
export function Segmented({ items, value, label, className }: { items: SegmentedItem[]; value: string; label: string; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex rounded-[10px] border border-border bg-subtle p-1", className)}>
      {items.map((it) => {
        const active = it.key === value;
        const cls = cn(
          "inline-flex min-h-11 lg:min-h-9 flex-1 items-center justify-center rounded-[6px] px-3 text-sm font-medium whitespace-nowrap transition-colors sm:flex-none",
          active ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg",
        );
        return it.href ? (
          <Link key={it.key} href={it.href} aria-current={active ? "true" : undefined} className={cls} scroll={false}>
            {it.label}
          </Link>
        ) : (
          <button key={it.key} type="button" aria-pressed={active} onClick={it.onSelect} className={cls}>
            {it.label}
          </button>
        );
      })}
    </div>
  );
}
