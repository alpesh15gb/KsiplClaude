"use client";
// "My requests": this month's fixes with status, who they wait on, and Withdraw on pending ones.
import { Clock, BriefcaseBusiness, House, BadgeCheck, UserCheck, FileClock } from "lucide-react";
import type { RegularisationRow } from "@/lib/services/attendance/regularisation";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { StatusPill as Pill } from "@/components/ui/badge";
import { fmtDate, fmtTime } from "@/components/attendance/status";
import { cn } from "@/lib/utils";
import { KIND_LABEL, REQ_STATUS, HALF_LABEL, istYmd } from "./format";
import { WithdrawButton } from "./withdraw-button";

const ICON: Record<string, { icon: typeof Clock; cls: string }> = {
  FIX_PUNCH: { icon: Clock, cls: "bg-primary-soft text-primary" },
  ON_DUTY: { icon: BriefcaseBusiness, cls: "bg-info-soft text-info" },
  WFH: { icon: House, cls: "bg-info-soft text-info" },
  EXEMPT: { icon: BadgeCheck, cls: "bg-success-soft text-success" },
  MARK_STATUS: { icon: UserCheck, cls: "bg-subtle text-fg-muted" },
};

function when(r: RegularisationRow) {
  const range = r.fromDate === r.toDate ? fmtDate(r.fromDate, { weekday: true, year: false }) : `${fmtDate(r.fromDate, { year: false })} – ${fmtDate(r.toDate, { year: false })}`;
  return r.halfDay && r.halfDay !== "FULL" ? `${range} · ${HALF_LABEL[r.halfDay]}` : range;
}

export function MyRequests({
  rows, error, isSelf, monthLabel, onOpenDay, onNew,
}: {
  rows: RegularisationRow[] | null;
  error?: string | null;
  isSelf: boolean;
  monthLabel: string;
  onOpenDay: (date: string) => void;
  onNew?: () => void;
}) {
  const pending = rows?.filter((r) => r.status === "PENDING").length ?? 0;
  return (
    <Card>
      <CardHeader
        title={isSelf ? "My requests" : "Requests"}
        description={`Fixes for days in ${monthLabel}${pending ? ` · ${pending} waiting` : ""}`}
      />
      {error ? (
        <EmptyState icon={FileClock} title={error} />
      ) : !rows || rows.length === 0 ? (
        <EmptyState
          icon={FileClock}
          title={isSelf ? `No fix requests for ${monthLabel}.` : `No fix requests for ${monthLabel}.`}
          action={isSelf && onNew ? <Button variant="tertiary" size="sm" onClick={onNew}>Request a fix</Button> : undefined}
          className="py-8"
        />
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {rows.map((r) => {
            const st = REQ_STATUS[r.status] ?? { label: r.status, tone: "neutral" as const };
            const ic = ICON[r.kind] ?? ICON.FIX_PUNCH;
            const Icon = ic.icon;
            const times = [r.inTime && `In ${fmtTime(r.inTime)}`, r.outTime && `Out ${fmtTime(r.outTime)}`].filter(Boolean).join(" · ");
            const by = r.source === "MANAGER_MARK" ? "Marked by manager" : r.source === "HR_CORRECTION" ? "Corrected by HR" : null;
            return (
              <li key={r.id} className="flex gap-3 px-4 py-3.5">
                <span className={cn("mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-full", ic.cls)}>
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <button type="button" onClick={() => onOpenDay(r.fromDate)} className="min-w-0 text-left font-medium text-fg hover:text-primary focus-visible:text-primary focus-visible:outline-none">
                      {KIND_LABEL[r.kind] ?? r.kindLabel} <span className="font-normal text-fg-muted">· {when(r)}</span>
                    </button>
                    <Pill tone={st.tone}>{st.label}</Pill>
                  </div>
                  <p className="tnum mt-0.5 text-sm text-fg-muted">{[times, r.reason].filter(Boolean).join(" · ")}</p>
                  {r.note ? <p className="mt-0.5 line-clamp-2 text-sm text-fg-muted">&ldquo;{r.note}&rdquo;</p> : null}
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-fg-muted">
                      {r.status === "PENDING" && r.waitingOn.length
                        ? <>Waiting on <span className="font-medium text-fg">{r.waitingOn.join(", ")}</span></>
                        : by ?? (r.decisionComment ? <>Approver&apos;s note: {r.decisionComment}</> : null)}
                      {r.status === "PENDING" || by || r.decisionComment ? " · " : ""}
                      Sent {fmtDate(istYmd(r.createdAt), { year: false })}
                    </p>
                    {isSelf && r.status === "PENDING" ? <WithdrawButton id={r.id} what={`${KIND_LABEL[r.kind] ?? r.kindLabel} for ${when(r)}`} /> : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
