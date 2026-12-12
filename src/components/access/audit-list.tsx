import Link from "next/link";
import { ChevronDown, Globe, Smartphone, Timer } from "lucide-react";
import { StatusPill } from "@/components/ui/badge";
import type { AuditChange, AuditRow } from "@/lib/services/access-audit";

const CHANNEL = {
  WEB: { label: "Web", icon: Globe },
  API: { label: "App / API", icon: Smartphone },
  JOB: { label: "Scheduled job", icon: Timer },
} as const;

function show(v: unknown): string {
  if (v === undefined) return "—";
  if (v === null) return "empty";
  if (typeof v === "string") return v === "" ? "empty" : v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

function Changes({ changes }: { changes: AuditChange[] }) {
  const hasBefore = changes.some((c) => c.before !== undefined);
  const hasAfter = changes.some((c) => c.after !== undefined);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-fg-muted">
            <th className="py-1 pr-3 font-medium">Field</th>
            {hasBefore && <th className="py-1 pr-3 font-medium">Before</th>}
            {hasAfter && <th className="py-1 font-medium">After</th>}
          </tr>
        </thead>
        <tbody className="align-top">
          {changes.map((c) => (
            <tr key={c.key} className="border-t border-border">
              <td className="py-1.5 pr-3 font-medium whitespace-nowrap">
                {c.key}
              </td>
              {hasBefore && (
                <td className="max-w-[40ch] py-1.5 pr-3 font-mono break-all text-danger">
                  {show(c.before)}
                </td>
              )}
              {hasAfter && (
                <td className="max-w-[40ch] py-1.5 font-mono break-all text-success">
                  {show(c.after)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AuditList({ rows }: { rows: AuditRow[] }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => {
        const ch = CHANNEL[r.channel];
        const hasDetail = r.changes.length > 0 || r.reason || r.ip;
        const summary = (
          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-4">
            <div className="tnum shrink-0 text-xs text-fg-muted sm:w-44 sm:pt-0.5 sm:text-sm">
              {r.when}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="font-medium">{r.actorName}</span> ·{" "}
                {r.actionText}
              </p>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
                {r.entityLabel &&
                  (r.entityHref ? (
                    <Link
                      href={r.entityHref}
                      className="text-primary hover:underline"
                    >
                      {r.entityLabel}
                    </Link>
                  ) : (
                    <span>{r.entityLabel}</span>
                  ))}
                {r.actionText !== r.action && (
                  <code className="font-mono">{r.action}</code>
                )}
                <span className="inline-flex items-center gap-1">
                  <ch.icon className="size-3" aria-hidden /> {ch.label}
                </span>
              </div>
            </div>
            {hasDetail && (
              <span className="hidden items-center gap-1 text-xs text-fg-muted sm:inline-flex">
                {r.changes.length > 0 && (
                  <StatusPill tone="neutral">
                    {r.changes.length} changed
                  </StatusPill>
                )}
                <ChevronDown
                  className="size-4 transition-transform group-open:rotate-180"
                  aria-hidden
                />
              </span>
            )}
          </div>
        );
        return (
          <li key={r.id}>
            {hasDetail ? (
              <details className="group">
                <summary className="min-h-14 cursor-pointer list-none px-4 py-3 hover:bg-subtle/60 [&::-webkit-details-marker]:hidden">
                  {summary}
                </summary>
                <div className="space-y-2 bg-subtle/40 px-4 pt-1 pb-4 sm:pl-[13rem]">
                  {r.reason && (
                    <p className="text-sm">
                      <span className="text-fg-muted">Reason:</span> {r.reason}
                    </p>
                  )}
                  {r.changes.length > 0 && <Changes changes={r.changes} />}
                  <p className="text-xs text-fg-muted">
                    {r.ip ? `From ${r.ip}` : "No IP recorded"}
                    {r.entityId ? ` · Record ${r.entityId}` : ""}
                  </p>
                </div>
              </details>
            ) : (
              <div className="min-h-14 px-4 py-3">{summary}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
