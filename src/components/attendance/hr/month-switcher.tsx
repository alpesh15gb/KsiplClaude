// Previous / next month links around the month name (URL driven, so it works without JS).
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { fmtMonth, shiftMonth } from "@/components/attendance/status";
import { cn } from "@/lib/utils";

export function MonthSwitcher({ month, basePath, max, className }: { month: string; basePath: string; max?: string; className?: string }) {
  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const nextOk = !max || next <= max;
  const btn = "inline-flex size-11 items-center justify-center rounded-[6px] text-fg-muted hover:bg-subtle hover:text-fg lg:size-9";
  return (
    <div className={cn("inline-flex items-center rounded-[10px] border border-border bg-surface p-0.5", className)}>
      <Link href={`${basePath}?month=${prev}`} className={btn} aria-label={`Previous month, ${fmtMonth(prev)}`} scroll={false}>
        <ChevronLeft className="size-5" aria-hidden />
      </Link>
      <span className="min-w-36 px-2 text-center text-[15px] font-semibold tnum" aria-live="polite">{fmtMonth(month)}</span>
      {nextOk ? (
        <Link href={`${basePath}?month=${next}`} className={btn} aria-label={`Next month, ${fmtMonth(next)}`} scroll={false}>
          <ChevronRight className="size-5" aria-hidden />
        </Link>
      ) : (
        <span className={cn(btn, "pointer-events-none opacity-40")} aria-hidden>
          <ChevronRight className="size-5" />
        </span>
      )}
    </div>
  );
}
