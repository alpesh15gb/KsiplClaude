"use client";

import * as React from "react";
import { History } from "lucide-react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { formatDate } from "@/lib/utils";
import { LINE_STATUS_LABEL, LINE_TYPE_LABEL, type HistoryRow, type ReportingRow } from "@/lib/services/hierarchy-core";
import { lineHistoryAction } from "../actions";

const TONE = { APPLIED: "success", SCHEDULED: "info", CANCELLED: "neutral", UNDONE: "warning" } as const;

export function HistorySheet({ employee, open, onOpenChange }: { employee: ReportingRow | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {employee && (
        <SheetContent title="Reporting history" description={employee.name}>
          <Timeline key={employee.id} employeeId={employee.id} />
        </SheetContent>
      )}
    </Sheet>
  );
}

function Timeline({ employeeId }: { employeeId: string }) {
  const [rows, setRows] = React.useState<HistoryRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    lineHistoryAction(employeeId).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data.rows);
      else setError(res.error);
    });
    return () => {
      live = false;
    };
  }, [employeeId]);

  if (error) return <p className="text-sm text-danger">Couldn&apos;t load the history. {error}</p>;
  if (!rows)
    return (
      <div className="flex flex-col gap-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16" />
        ))}
      </div>
    );
  if (rows.length === 0) return <EmptyState icon={History} title="No reporting line changes recorded yet." />;

  return (
    <ol className="relative ml-2 border-l border-border">
      {rows.map((r) => (
        <li key={r.id} className="relative pb-5 pl-5 last:pb-0">
          <span className="absolute top-1.5 -left-[5px] size-2.5 rounded-full bg-primary ring-4 ring-surface" aria-hidden />
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium tnum">{formatDate(r.effectiveFrom)}</span>
            <StatusPill tone={TONE[r.status]}>{LINE_STATUS_LABEL[r.status]}</StatusPill>
          </div>
          <div className="mt-1 text-sm">
            <span className="text-fg-muted">{LINE_TYPE_LABEL[r.lineType]}: </span>
            {r.oldManagerName ?? "Nobody"} → <span className="font-medium">{r.newManagerName ?? "Nobody"}</span>
          </div>
          {r.reason && <p className="mt-0.5 text-sm text-fg-muted">{r.reason}</p>}
          <p className="mt-0.5 text-xs text-fg-muted">
            {r.createdBy ? `By ${r.createdBy}` : "Recorded by the system"} on {formatDate(new Date(new Date(r.createdAt).getTime() + 5.5 * 3600 * 1000))}
            {r.batchId ? " · part of a team move" : ""}
          </p>
        </li>
      ))}
    </ol>
  );
}
