// One HR alert: kind icon, title, message, when, employee, details and the handled state.
import Link from "next/link";
import { Bell, CircleCheck, Lock, MapPinOff, ScanSearch, ServerOff, ShieldX, WifiOff, type LucideIcon } from "lucide-react";
import { PUNCH_FLAG_TEXT } from "@/lib/attendance/punch-flags";
import type { AlertRow } from "@/lib/services/attendance/alerts";
import { cn } from "@/lib/utils";
import { fmtIstDateTime, fmtRelative } from "./format";
import { ResolveAlertButton } from "./resolve-alert-button";

type Tone = "danger" | "warning" | "info" | "neutral";
const KIND: Record<string, { icon: LucideIcon; label: string; tone: Tone }> = {
  MOCK_LOCATION: { icon: MapPinOff, label: "Faked location", tone: "danger" },
  DEVICE_OFFLINE: { icon: WifiOff, label: "Machine offline", tone: "warning" },
  RELAY_SILENT: { icon: ServerOff, label: "Relay silent", tone: "warning" },
  WEBHOOK_REJECTED: { icon: ShieldX, label: "Punches turned away", tone: "danger" },
  LOCKED_PERIOD_PUNCH: { icon: Lock, label: "Punch in a locked month", tone: "info" },
  SUSPECT_PUNCH: { icon: ScanSearch, label: "Punch looks wrong", tone: "warning" },
  OTHER: { icon: Bell, label: "Other", tone: "neutral" },
};
const TONE: Record<Tone, string> = {
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
  neutral: "bg-subtle text-fg-muted",
};

/** Plain-language facts from the alert's details (never raw JSON). */
function detailFacts(kind: string, details: unknown): { label: string; value: string; href?: string }[] {
  if (!details || typeof details !== "object" || Array.isArray(details)) return [];
  const d = details as Record<string, unknown>;
  const out: { label: string; value: string; href?: string }[] = [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);
  if (kind === "MOCK_LOCATION") {
    const lat = num(d.lat), lng = num(d.lng), acc = num(d.accuracyM);
    if (lat !== null && lng !== null) out.push({ label: "Phone said it was at", value: `${lat.toFixed(5)}, ${lng.toFixed(5)}${acc !== null ? ` (±${Math.round(acc)} m)` : ""}` });
    if (d.direction === "IN" || d.direction === "OUT") out.push({ label: "Punch", value: d.direction === "IN" ? "In" : "Out" });
    if (typeof d.refused === "boolean") out.push({ label: "Result", value: d.refused ? "Refused, not recorded" : "Recorded, sent for approval" });
    return out;
  }
  if (kind === "SUSPECT_PUNCH") {
    if (Array.isArray(d.flags)) out.push({ label: "Why", value: d.flags.map((f) => PUNCH_FLAG_TEXT[String(f)] ?? String(f)).join(", "), href: "/attendance/punch-checks" });
    const lat = num(d.lat), lng = num(d.lng), acc = num(d.accuracyM);
    if (lat !== null && lng !== null) out.push({ label: "Phone said it was at", value: `${lat.toFixed(5)}, ${lng.toFixed(5)}${acc !== null ? ` (±${Math.round(acc)} m)` : ""}` });
    if (typeof d.held === "boolean") out.push({ label: "Result", value: d.held ? "Recorded, sent for approval" : "Recorded and counted" });
    return out;
  }
  if (kind === "DEVICE_OFFLINE") {
    if (typeof d.serialNumber === "string") out.push({ label: "Serial number", value: d.serialNumber, href: "/devices?tab=devices" });
    return out;
  }
  const skip = new Set(["event", "deviceId", "secret", "token", "key"]);
  for (const [k, v] of Object.entries(d)) {
    if (skip.has(k) || v == null || typeof v === "object") continue;
    const label = k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
    out.push({ label, value: String(v).slice(0, 80) });
    if (out.length >= 4) break;
  }
  return out;
}

export function AlertItem({ a, resolvedBy, canResolve, now }: { a: AlertRow; resolvedBy: string | null; canResolve: boolean; now: Date }) {
  const k = KIND[a.kind] ?? KIND.OTHER;
  const Icon = k.icon;
  const facts = detailFacts(a.kind, a.details);
  const resolved = !!a.resolvedAt;
  return (
    <li className={cn("flex gap-3 px-4 py-4", resolved && "bg-subtle/40")}>
      <span className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-full", resolved ? "bg-subtle text-fg-muted" : TONE[k.tone])}>
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-wide text-fg-muted uppercase">{k.label}</p>
            <h3 className={cn("mt-0.5 font-semibold", resolved && "text-fg-muted")}>{a.title}</h3>
          </div>
          <time
            dateTime={new Date(a.occurredAt).toISOString()}
            title={fmtIstDateTime(a.occurredAt)}
            className="shrink-0 text-xs text-fg-muted sm:text-right"
          >
            <span className="font-medium text-fg">{fmtRelative(a.occurredAt, now)}</span>
            <span className="block">{fmtIstDateTime(a.occurredAt)}</span>
          </time>
        </div>
        <p className="mt-1.5 text-sm text-fg-muted">{a.message}</p>

        {a.employee || facts.length ? (
          <dl className="mt-3 flex flex-wrap gap-2 text-xs">
            {a.employee ? (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1">
                <dt className="sr-only">Employee</dt>
                <dd>
                  <Link href={`/people/${a.employee.id}`} className="font-medium text-primary hover:underline">{a.employee.fullName}</Link>
                  <span className="text-fg-muted"> · {a.employee.code}</span>
                </dd>
              </div>
            ) : null}
            {facts.map((f) => (
              <div key={f.label} className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-2.5 py-1">
                <dt className="text-fg-muted">{f.label}</dt>
                <dd className="tnum font-medium">{f.href ? <Link href={f.href} className="text-primary hover:underline">{f.value}</Link> : f.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {resolved ? (
          <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-success/30 bg-success-soft px-3 py-2 text-[13px]">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
            <p>
              <span className="font-medium">Handled{resolvedBy ? ` by ${resolvedBy}` : " automatically"}</span>
              <span className="text-fg-muted"> on {fmtIstDateTime(a.resolvedAt)}</span>
              {a.resolution ? <span className="block text-fg-muted">“{a.resolution}”</span> : null}
            </p>
          </div>
        ) : canResolve ? (
          <div className="mt-3">
            <ResolveAlertButton id={a.id} title={a.title} />
          </div>
        ) : null}
      </div>
    </li>
  );
}
