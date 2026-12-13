// Building blocks shared by the work report screens (board, summary, roll-up,
// proposals). Server-safe: no hooks, so server and client components can use them.
import * as React from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronRight } from "lucide-react";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type QueryRecord = Record<string, string>;

/** Merges a patch into the current query (null/"" removes a key) and builds the URL. */
export function buildHref(path: string, query: QueryRecord, patch: Record<string, string | null | undefined> = {}): string {
  const next: QueryRecord = { ...query };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === "") delete next[k];
    else next[k] = v;
  }
  const qs = new URLSearchParams(next).toString();
  return qs ? `${path}?${qs}` : path;
}

/** Sub-navigation for the report area. */
export function ReportNav({
  active,
  items,
  className,
}: {
  active: "board" | "summary" | "rollup" | "proposals";
  items: { key: "board" | "summary" | "rollup" | "proposals"; label: string; href: string; count?: number }[];
  className?: string;
}) {
  return (
    <nav aria-label="Work report" className={cn("-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0", className)}>
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          aria-current={it.key === active ? "page" : undefined}
          className={cn(
            "-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors",
            it.key === active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg",
          )}
        >
          {it.label}
          {it.count ? <span className="tnum rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-white">{it.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

export type KpiTone = "neutral" | "success" | "warning" | "danger" | "info" | "primary";

const TONE_DOT: Record<KpiTone, string> = {
  neutral: "bg-muted",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  primary: "bg-primary",
};

const TONE_TEXT: Record<KpiTone, string> = {
  neutral: "text-fg",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  info: "text-info",
  primary: "text-primary",
};

export type Kpi = {
  key: string;
  label: string;
  value: string;
  tone: KpiTone;
  hint?: React.ReactNode;
  href?: string;
  active?: boolean;
  /** Colour the number only when it signals a problem (e.g. overdue > 0). */
  emphasise?: boolean;
  ariaLabel?: string;
};

/** Stat tiles: scroll sideways on phones, one even row on desktop (ui-guide §12.4 stat chip). */
export function KpiStrip({ items, className }: { items: Kpi[]; className?: string }) {
  return (
    <div className={cn("-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 lg:grid lg:overflow-visible", className)} style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((k) => {
        const body = (
          <>
            <span className="flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-fg-muted">
              <span aria-hidden className={cn("size-2 rounded-full", TONE_DOT[k.tone])} />
              {k.label}
            </span>
            <span className={cn("tnum mt-1 block text-[22px] leading-7 font-semibold", k.emphasise ? TONE_TEXT[k.tone] : "text-fg")}>{k.value}</span>
            {k.hint ? <span className="mt-0.5 block truncate text-[11px] text-fg-muted">{k.hint}</span> : null}
          </>
        );
        const cls = cn(
          "min-w-[118px] shrink-0 snap-start rounded-[12px] border bg-surface px-3 py-2.5 text-left transition-colors lg:min-w-0",
          k.active ? "border-primary ring-2 ring-primary/20" : "border-border",
          k.href && "hover:border-primary/50 hover:bg-primary-soft/40 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none",
        );
        return k.href ? (
          <Link key={k.key} href={k.href} scroll={false} aria-current={k.active ? "true" : undefined} aria-label={k.ariaLabel} className={cls}>
            {body}
          </Link>
        ) : (
          <div key={k.key} className={cls}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/** ↑ / ↓ / → with the word, never colour alone. */
export function TrendArrow({ trend, className, withWord = false }: { trend: "up" | "down" | "flat" | null | undefined; className?: string; withWord?: boolean }) {
  if (!trend) return <span className={cn("text-xs text-fg-muted", className)}>—</span>;
  const map = {
    up: { Icon: ArrowUpRight, cls: "text-success", word: "Better" },
    down: { Icon: ArrowDownRight, cls: "text-danger", word: "Worse" },
    flat: { Icon: ArrowRight, cls: "text-fg-muted", word: "Same" },
  } as const;
  const { Icon, cls, word } = map[trend];
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium", cls, className)} title={`${word} than the previous period`}>
      <Icon className="size-3.5" aria-hidden />
      <span className={withWord ? "" : "sr-only"}>{word}</span>
    </span>
  );
}

/** "+5 pts" / "−3" vs previous period, with a word for screen readers. */
export function Delta({ current, previous, unit = "", goodWhenUp = true }: { current: number | null; previous: number | null; unit?: string; goodWhenUp?: boolean }) {
  if (current === null || previous === null) return <span className="text-fg-muted">No earlier data</span>;
  const d = current - previous;
  if (d === 0) return <span className="text-fg-muted">Same as before</span>;
  const good = goodWhenUp ? d > 0 : d < 0;
  return (
    <span className={good ? "text-success" : "text-danger"}>
      {d > 0 ? "▲" : "▼"} <span className="tnum">{Math.abs(d)}</span>
      {unit} vs before
    </span>
  );
}

/** Thin progress bar for a percentage, with the number beside it. */
export function PctBar({ value, className, tone = "primary" }: { value: number | null; className?: string; tone?: "primary" | "success" | "warning" | "danger" }) {
  const bg = { primary: "bg-primary", success: "bg-success", warning: "bg-warning", danger: "bg-danger" }[tone];
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <span className="relative h-1.5 w-full min-w-10 overflow-hidden rounded-full bg-subtle" aria-hidden>
        {value !== null ? <span className={cn("absolute inset-y-0 left-0 rounded-full", bg)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /> : null}
      </span>
      <span className="tnum w-10 shrink-0 text-right text-sm">{value === null ? "—" : `${value}%`}</span>
    </span>
  );
}

/** Tone for a completion / on-time percentage. */
export function pctTone(v: number | null): "success" | "warning" | "danger" | "primary" {
  if (v === null) return "primary";
  if (v >= 85) return "success";
  if (v >= 60) return "warning";
  return "danger";
}

export const BADGE_LABEL = { not_punched: "Not punched in", on_leave: "On leave", week_off: "Week off" } as const;

export function PersonBadges({ badges }: { badges: (keyof typeof BADGE_LABEL)[] }) {
  if (!badges.length) return null;
  return (
    <>
      {badges.map((b) => (
        <StatusPill key={b} tone={b === "not_punched" ? "warning" : b === "on_leave" ? "info" : "neutral"} className="text-[11px]">
          {BADGE_LABEL[b]}
        </StatusPill>
      ))}
    </>
  );
}

/** Breadcrumb for drill-downs: Roll-up › Ravi Kumar's team. */
export function Breadcrumb({ items }: { items: { label: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-1 flex flex-wrap items-center gap-1 text-xs text-fg-muted">
      {items.map((it, i) => (
        <React.Fragment key={i}>
          {i > 0 && <ChevronRight className="size-3.5" aria-hidden />}
          {it.href ? (
            <Link href={it.href} className="hover:text-primary hover:underline">
              {it.label}
            </Link>
          ) : (
            <span aria-current="page">{it.label}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "10 Dec 2026" for a YYYY-MM-DD key. */
export function longDate(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "Thu, 10 Dec" for a YYYY-MM-DD key. */
export function weekdayDate(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]}, ${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]}`;
}

/** "6:30 pm" in IST for an ISO instant. */
export function istClock(iso: string | Date): string {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/** "10 Dec 2026, 6:30 pm" in IST. */
export function istDateTime(iso: string | Date): string {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600_000);
  return `${longDate(d.toISOString().slice(0, 10))}, ${istClock(iso)}`;
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
}
