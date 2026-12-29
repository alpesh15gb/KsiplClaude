// The timesheet's history: each submit, rejection (with the reason and the
// marked lines), approval, withdrawal and unlock. Server-safe.
import * as React from "react";
import { Check, LockOpen, Send, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatMinutes } from "@/lib/services/tasks/core";
import { dayLabel, istDateTime } from "./timesheet-common";

export type HistoryRow = {
  id: string;
  action: "SUBMITTED" | "APPROVED" | "REJECTED" | "WITHDRAWN" | "UNLOCKED";
  round: number;
  at: string;
  by: string | null;
  comment: string | null;
  totalMinutes: number | null;
  lines: { workDate: string; minutes: number; label: string; comment: string }[];
};

const META = {
  SUBMITTED: { label: "Submitted", icon: Send, tone: "text-info" },
  APPROVED: { label: "Approved", icon: Check, tone: "text-success" },
  REJECTED: { label: "Rejected", icon: X, tone: "text-danger" },
  WITHDRAWN: { label: "Withdrawn", icon: Undo2, tone: "text-fg-muted" },
  UNLOCKED: { label: "Unlocked after approval", icon: LockOpen, tone: "text-warning" },
} as const;

export function TimesheetHistory({ history, className }: { history: HistoryRow[]; className?: string }) {
  if (!history.length) return null;
  return (
    <section aria-label="Approval history" className={cn("rounded-[10px] border border-border bg-surface p-4 shadow-card", className)}>
      <h2 className="mb-3 text-[15px] font-semibold">Approval history</h2>
      <ol className="flex flex-col gap-3">
        {[...history].reverse().map((h) => {
          const m = META[h.action] ?? META.SUBMITTED;
          const Icon = m.icon;
          return (
            <li key={h.id} className="flex gap-3">
              <Icon className={cn("mt-0.5 size-4 shrink-0", m.tone)} aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <div>
                  <span className="font-medium">{m.label}</span>
                  {h.by ? ` by ${h.by}` : ""}
                  <span className="text-fg-muted">
                    {" "}
                    · {istDateTime(h.at)}
                    {h.round > 1 ? ` · round ${h.round}` : ""}
                    {h.totalMinutes ? ` · ${formatMinutes(h.totalMinutes)}` : ""}
                  </span>
                </div>
                {h.comment && <p className={cn("mt-0.5", h.action === "REJECTED" && "text-danger")}>&ldquo;{h.comment}&rdquo;</p>}
                {h.lines.length > 0 && (
                  <ul className="mt-1 flex flex-col gap-1 border-l-2 border-border pl-3 text-xs">
                    {h.lines.map((l, i) => (
                      <li key={i}>
                        <span className="text-fg-muted">
                          {l.workDate ? dayLabel(l.workDate) : ""} · {formatMinutes(l.minutes)} · {l.label}
                        </span>
                        <span className="block">{l.comment}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
