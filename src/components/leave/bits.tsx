// Small presentational pieces shared by the leave screens (server-safe, no hooks).
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { fmtDays, fmtDayMonth, fmtRange, type ISODate } from "@/lib/services/leave/engine/dates";

export const STATUS_TEXT: Record<string, { label: string; tone: "neutral" | "primary" | "success" | "warning" | "danger" | "info" }> = {
  PENDING: { label: "Waiting for approval", tone: "warning" },
  APPROVED: { label: "Approved", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
  WITHDRAWN: { label: "Withdrawn", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
  PARTIALLY_CANCELLED: { label: "Partly cancelled", tone: "info" },
};

export function LeaveStatus({ status, kind }: { status: string; kind?: string }) {
  const s = STATUS_TEXT[status] ?? { label: status, tone: "neutral" as const };
  return <StatusPill tone={s.tone}>{kind === "CANCEL" && status === "PENDING" ? "Cancellation waiting" : s.label}</StatusPill>;
}

export function TypeDot({ colour, className }: { colour: string; className?: string }) {
  return <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-full", className)} style={{ background: colour }} />;
}

export function TypeBadge({ code, colour, className }: { code: string; colour: string; className?: string }) {
  return (
    <span
      className={cn("inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[13px] font-semibold", className)}
      style={{ background: `color-mix(in srgb, ${colour} 14%, transparent)`, color: colour }}
    >
      {code}
    </span>
  );
}

export function portionText(fromPortion: string, toPortion: string, from: ISODate, to: ISODate) {
  const h = (p: string) => (p === "FIRST_HALF" ? "first half" : p === "SECOND_HALF" ? "second half" : "");
  if (from === to) return h(fromPortion) ? `${h(fromPortion)}` : "";
  const parts = [h(fromPortion) && `${fmtDayMonth(from)} ${h(fromPortion)}`, h(toPortion) && `${fmtDayMonth(to)} ${h(toPortion)}`].filter(Boolean);
  return parts.join(", ");
}

export type RequestRowData = {
  id: string; status: string; kind: string; from: ISODate; to: ISODate; days: number; fromPortion: string; toPortion: string;
  type: { code: string; name: string; colour: string }; employee?: { name: string } | null; reason?: string | null;
};

export function RequestRow({ r, showName, href }: { r: RequestRowData; showName?: boolean; href?: string }) {
  const half = portionText(r.fromPortion, r.toPortion, r.from, r.to);
  return (
    <Link href={href ?? `/leave/requests/${r.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-subtle">
      <TypeBadge code={r.type.code} colour={r.type.colour} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">
          {showName && r.employee ? `${r.employee.name} · ` : ""}
          {r.kind === "CANCEL" ? `Cancel ${r.type.name.toLowerCase()}` : r.type.name}
        </div>
        <div className="truncate text-xs text-fg-muted">
          {fmtRange(r.from, r.to, true)} · {fmtDays(r.days)}
          {half ? ` · ${half}` : ""}
        </div>
      </div>
      <div className="hidden sm:block"><LeaveStatus status={r.status} kind={r.kind} /></div>
      <span className="sm:hidden"><StatusDot status={r.status} /></span>
      <ChevronRight className="size-4 text-fg-muted" aria-hidden />
    </Link>
  );
}

function StatusDot({ status }: { status: string }) {
  const tone = STATUS_TEXT[status]?.tone ?? "neutral";
  const cls = { warning: "bg-warning", success: "bg-success", danger: "bg-danger", info: "bg-info", neutral: "bg-muted", primary: "bg-primary" }[tone];
  return (
    <span className="inline-flex items-center gap-1 text-xs text-fg-muted">
      <span className={cn("size-2 rounded-full", cls)} aria-hidden />
      {STATUS_TEXT[status]?.label.replace("Waiting for approval", "Waiting") ?? status}
    </span>
  );
}

export function SubNav({ items, active }: { items: { href: string; label: string; count?: number }[]; active: string }) {
  return (
    <nav aria-label="Leave sections" className="-mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href.split("?")[0] === active ? "page" : undefined}
          className={cn("-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium", t.href.split("?")[0] === active ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg")}
        >
          {t.label}
          {t.count ? <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-white tnum">{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
