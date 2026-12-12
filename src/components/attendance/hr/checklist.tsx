// "Before you lock" checklist (ui-guide §7.2): count, plain hint and a link to fix each item.
// Blocking items are danger, others warning, a zero count is a green tick.
import Link from "next/link";
import { ChevronRight, CircleCheck, OctagonAlert, TriangleAlert } from "lucide-react";
import type { ChecklistItem } from "@/lib/services/attendance/periods";
import { cn } from "@/lib/utils";

export function Checklist({ items }: { items: ChecklistItem[] }) {
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  return (
    <ul className="divide-y divide-border">
      {sorted.map((c) => {
        const clear = c.count === 0;
        const tone = clear ? "success" : c.blocking ? "danger" : "warning";
        const Icon = clear ? CircleCheck : c.blocking ? OctagonAlert : TriangleAlert;
        const body = (
          <>
            <span
              className={cn(
                "mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full",
                tone === "success" && "bg-success-soft text-success",
                tone === "warning" && "bg-warning-soft text-warning",
                tone === "danger" && "bg-danger-soft text-danger",
              )}
            >
              <Icon className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className={cn("font-medium", clear && "text-fg-muted")}>{c.label}</span>
                {!clear && c.blocking ? (
                  <span className="rounded-full bg-danger-soft px-2 py-px text-[11px] font-semibold text-danger">Must fix before locking</span>
                ) : null}
              </span>
              <span className="mt-0.5 block text-[13px] text-fg-muted">{clear ? "All clear." : c.hint}</span>
            </span>
            <span
              className={cn(
                "tnum mt-1 min-w-8 shrink-0 text-right text-base font-semibold",
                tone === "success" && "text-fg-muted",
                tone === "warning" && "text-warning",
                tone === "danger" && "text-danger",
              )}
              aria-label={`${c.count.toLocaleString("en-IN")} ${c.count === 1 ? "item" : "items"}`}
            >
              {c.count.toLocaleString("en-IN")}
            </span>
            {c.href && !clear ? (
              <span className="mt-1 hidden shrink-0 items-center gap-0.5 text-sm font-medium text-primary sm:inline-flex">
                Fix <ChevronRight className="size-4" aria-hidden />
              </span>
            ) : (
              <span className="hidden w-[42px] shrink-0 sm:block" aria-hidden />
            )}
          </>
        );
        const cls = "flex items-start gap-3 px-4 py-3";
        return (
          <li key={c.key}>
            {c.href && !clear ? (
              <Link href={c.href} className={cn(cls, "hover:bg-subtle/70 focus-visible:bg-subtle focus-visible:outline-none")}>
                {body}
              </Link>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const rank = (c: ChecklistItem) => (c.count === 0 ? 2 : c.blocking ? 0 : 1);
