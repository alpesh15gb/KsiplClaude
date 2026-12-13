import * as React from "react";
import { cn } from "@/lib/utils";

// Small dependency-free SVG charts. Colours come from CSS variables so they
// follow light and dark mode. Every chart carries a text alternative.

export type ChartColor = "primary" | "navy" | "success" | "info" | "warning" | "danger" | "purple" | "teal" | "muted";
const VAR: Record<ChartColor, string> = {
  primary: "var(--primary-600)",
  navy: "var(--navy-900)",
  success: "var(--success-600)",
  info: "var(--info-600)",
  warning: "var(--accent-500)",
  danger: "var(--danger-600)",
  purple: "var(--purple-600)",
  teal: "var(--teal-600)",
  muted: "var(--neutral-200)",
};
export const chartColor = (c: ChartColor) => VAR[c];

export type Segment = { label: string; value: number; color: ChartColor };

/** Donut with a big centre number and a legend beside or below it. */
export function DonutChart({
  segments,
  centre,
  centreLabel,
  size = 160,
  thickness = 18,
  legend = "right",
  className,
}: {
  segments: Segment[];
  centre?: React.ReactNode;
  centreLabel?: string;
  size?: number;
  thickness?: number;
  legend?: "right" | "below" | "none";
  className?: string;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const summary = segments.map((s) => `${s.label} ${s.value}`).join(", ");
  return (
    <div className={cn("flex items-center gap-5", legend === "below" && "flex-col", className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${centreLabel ?? "Breakdown"}: ${summary}`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--neutral-100)" strokeWidth={thickness} />
          {total > 0 &&
            segments.map((s) => {
              const len = (s.value / total) * c;
              const el = (
                <circle
                  key={s.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={r}
                  fill="none"
                  stroke={VAR[s.color]}
                  strokeWidth={thickness}
                  strokeDasharray={`${Math.max(0, len - (segments.length > 1 ? 2 : 0))} ${c}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
              offset += len;
              return el;
            })}
        </svg>
        {(centre !== undefined || centreLabel) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            {centre !== undefined && <span className="tnum text-[22px] leading-7 font-bold">{centre}</span>}
            {centreLabel && <span className="text-xs text-fg-muted">{centreLabel}</span>}
          </div>
        )}
      </div>
      {legend !== "none" && <Legend items={segments} total={total} />}
    </div>
  );
}

export function Legend({ items, total, className }: { items: Segment[]; total?: number; className?: string }) {
  return (
    <ul className={cn("flex min-w-0 flex-1 flex-col gap-2 text-[13px]", className)}>
      {items.map((s) => (
        <li key={s.label} className="flex items-center gap-2">
          <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: VAR[s.color] }} />
          <span className="min-w-0 flex-1 truncate text-fg-muted">{s.label}</span>
          <span className="tnum font-semibold">{s.value}</span>
          {total ? <span className="tnum w-10 text-right text-xs text-fg-muted">{Math.round((s.value / total) * 100)}%</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Vertical bars, one per label. Optional second series drawn beside it. */
export function BarChart({
  data,
  height = 180,
  color = "primary",
  color2 = "navy",
  series,
  formatValue = (n) => String(n),
  className,
}: {
  data: { label: string; value: number; value2?: number }[];
  height?: number;
  color?: ChartColor;
  color2?: ChartColor;
  series?: [string, string?];
  formatValue?: (n: number) => string;
  className?: string;
}) {
  const max = Math.max(1, ...data.flatMap((d) => [d.value, d.value2 ?? 0]));
  const two = data.some((d) => d.value2 !== undefined);
  const summary = data.map((d) => `${d.label} ${formatValue(d.value)}${two ? ` / ${formatValue(d.value2 ?? 0)}` : ""}`).join(", ");
  return (
    <div className={className}>
      {series && (
        <div className="mb-3 flex gap-4 text-xs text-fg-muted">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: VAR[color] }} aria-hidden />
            {series[0]}
          </span>
          {series[1] && (
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-sm" style={{ background: VAR[color2] }} aria-hidden />
              {series[1]}
            </span>
          )}
        </div>
      )}
      <div role="img" aria-label={summary} className="relative" style={{ height }}>
        <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="border-t border-dashed border-border" />
          ))}
        </div>
        <div className="absolute inset-0 flex items-end gap-2 px-1 pb-px">
          {data.map((d) => (
            <div key={d.label} className="flex h-full min-w-0 flex-1 items-end justify-center gap-1" title={`${d.label}: ${formatValue(d.value)}`}>
              <div className="w-full max-w-7 rounded-t-[4px]" style={{ height: `${(d.value / max) * 100}%`, background: VAR[color] }} />
              {two && <div className="w-full max-w-7 rounded-t-[4px]" style={{ height: `${((d.value2 ?? 0) / max) * 100}%`, background: VAR[color2] }} />}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-2 flex gap-2 px-1 text-[11px] text-fg-muted" aria-hidden>
        {data.map((d) => (
          <div key={d.label} className="min-w-0 flex-1 truncate text-center">
            {d.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Horizontal labelled bars, for "headcount by department" style lists. */
export function HBarList({ data, color = "primary", formatValue = (n: number) => String(n) }: { data: { label: string; value: number }[]; color?: ChartColor; formatValue?: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="flex flex-col gap-3">
      {data.map((d) => (
        <li key={d.label}>
          <div className="mb-1 flex items-center justify-between gap-2 text-[13px]">
            <span className="truncate text-fg-muted">{d.label}</span>
            <span className="tnum font-semibold">{formatValue(d.value)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-subtle">
            <div className="h-full rounded-full" style={{ width: `${(d.value / max) * 100}%`, background: VAR[color] }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Thin progress bar with an accessible label. */
export function ProgressBar({ value, max = 100, color = "primary", label, className }: { value: number; max?: number; color?: ChartColor; label: string; className?: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={max}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-subtle", className)}
    >
      <div className="h-full rounded-full transition-[width]" style={{ width: `${pct}%`, background: VAR[color] }} />
    </div>
  );
}

/** Stacked single bar (e.g. present / late / absent / on leave). */
export function StackedBar({ segments, className }: { segments: Segment[]; className?: string }) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  return (
    <div
      role="img"
      aria-label={segments.map((s) => `${s.label} ${s.value}`).join(", ")}
      className={cn("flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-subtle", className)}
    >
      {segments
        .filter((s) => s.value > 0)
        .map((s) => (
          <div key={s.label} style={{ width: `${(s.value / total) * 100}%`, background: VAR[s.color] }} />
        ))}
    </div>
  );
}

/** Half-circle gauge with the value in the middle. */
export function Gauge({ value, max = 100, label, color = "primary", size = 180, display }: { value: number; max?: number; label: string; color?: ChartColor; size?: number; display?: React.ReactNode }) {
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  const stroke = 16;
  const r = (size - stroke) / 2;
  const c = Math.PI * r;
  const h = size / 2 + stroke / 2;
  return (
    <div className="relative mx-auto" style={{ width: size, height: h }}>
      <svg width={size} height={h} viewBox={`0 0 ${size} ${h}`} role="img" aria-label={`${label}: ${Math.round(pct * 100)}%`}>
        <path d={`M ${stroke / 2} ${size / 2} A ${r} ${r} 0 0 1 ${size - stroke / 2} ${size / 2}`} fill="none" stroke="var(--neutral-100)" strokeWidth={stroke} strokeLinecap="round" />
        <path
          d={`M ${stroke / 2} ${size / 2} A ${r} ${r} 0 0 1 ${size - stroke / 2} ${size / 2}`}
          fill="none"
          stroke={VAR[color]}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${pct * c} ${c}`}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center">
        <span className="tnum text-[24px] leading-8 font-bold">{display ?? `${Math.round(pct * 100)}%`}</span>
        <span className="text-xs text-fg-muted">{label}</span>
      </div>
    </div>
  );
}
