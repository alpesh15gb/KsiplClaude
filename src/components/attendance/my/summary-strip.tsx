// Month summary: one hero tile (payable days) and seven compact stat tiles.
import type { MonthView } from "@/lib/services/attendance/views";
import { fmtMinutes } from "@/components/attendance/status";
import { cn } from "@/lib/utils";
import { fmtDays, notInYet } from "./format";

type Tile = { label: string; value: string; sub?: string; dot: string; emphasis?: boolean };

export function SummaryStrip({ view }: { view: MonthView }) {
  // Today, before the first punch, the service counts the day as absent; don't, until the day is over.
  const todayCell = view.days.find((d) => d.date === view.today);
  const early = todayCell && notInYet(todayCell, view.today) && todayCell.status === "ABSENT";
  const s = early
    ? { ...view.summary, absent: Math.max(0, view.summary.absent - 1), lopDays: Math.max(0, view.summary.lopDays - (1 - todayCell.payable)) }
    : view.summary;
  const elapsed = view.days.filter((d) => d.date <= view.today).length - (early ? 1 : 0);
  const isCurrent = view.month === view.today.slice(0, 7);
  const pct = elapsed ? Math.min(100, Math.round((s.payableDays / elapsed) * 100)) : 0;

  const tiles: Tile[] = [
    {
      label: "Present",
      value: String(s.present),
      sub: [s.onDuty ? `+${s.onDuty} on duty / WFH` : null, s.halfDay ? `+${s.halfDay} half ${s.halfDay === 1 ? "day" : "days"}` : null].filter(Boolean).join(" · ") || undefined,
      dot: "bg-success",
    },
    { label: "Absent", value: String(s.absent), dot: "bg-danger" },
    { label: "Late marks", value: String(s.late), sub: s.earlyOut ? `${s.earlyOut} left early` : undefined, dot: "bg-warning" },
    { label: "Missed punches", value: String(s.missedPunch), dot: "bg-danger" },
    { label: "Leave", value: String(s.leave), dot: "bg-info" },
    { label: "Overtime", value: s.otMinutes ? fmtMinutes(s.otMinutes) : "0h", dot: "bg-primary" },
    { label: "Avg worked", value: s.avgWorkedMinutes ? fmtMinutes(s.avgWorkedMinutes) : "—", sub: "per working day", dot: "bg-muted" },
  ];

  return (
    <section aria-label="Month summary" className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(220px,1fr)_3fr]">
      <div className="relative overflow-hidden rounded-[10px] bg-navy p-4 text-white sm:p-5">
        <span aria-hidden className="pointer-events-none absolute -top-10 -right-10 size-36 rounded-full bg-white/10" />
        <span aria-hidden className="pointer-events-none absolute -bottom-12 right-10 size-24 rounded-full bg-primary/25 blur-xl" />
        <p className="relative text-[13px] font-medium opacity-90">Payable days</p>
        <p className="relative mt-1 flex items-baseline gap-2">
          <span className="tnum text-[34px] leading-none font-bold tracking-tight">{fmtDays(s.payableDays)}</span>
          <span className="tnum text-sm opacity-85">of {elapsed} {isCurrent ? "so far" : "days"}</span>
        </p>
        <div className="relative mt-4 h-1.5 overflow-hidden rounded-full bg-white/25" role="presentation">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <p className="relative mt-2 text-xs opacity-85">
          {s.lopDays > 0 ? <>Loss of pay <span className="tnum font-semibold">{fmtDays(s.lopDays)}</span> {s.lopDays === 1 ? "day" : "days"}</> : "No loss of pay this month"}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3 xl:grid-cols-7">
        {tiles.map((t) => (
          <div key={t.label} className={cn("flex min-h-[84px] flex-col justify-between rounded-[10px] border border-border bg-surface shadow-card px-3 py-2.5")}>
            <dt className="flex items-center gap-1.5 text-xs text-fg-muted">
              <span aria-hidden className={cn("size-2 shrink-0 rounded-full", t.dot)} />
              <span className="truncate">{t.label}</span>
            </dt>
            <dd>
              <span className="tnum block text-[22px] leading-7 font-semibold tracking-tight text-fg">{t.value}</span>
              {t.sub ? <span className="block truncate text-[11px] text-fg-muted">{t.sub}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
