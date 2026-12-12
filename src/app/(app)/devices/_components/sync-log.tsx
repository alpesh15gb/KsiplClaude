"use client";

import { History } from "lucide-react";
import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { formatIstDateTime } from "@/lib/attendance/geo";
import type { SyncLogEntry } from "@/lib/services/devices";
import { Pager } from "./pager";

type Paged = { rows: SyncLogEntry[]; total: number; page: number; pageCount: number };

export function SyncLogTab({ data }: { data: Paged }) {
  return (
    <div>
      <p className="mb-3 text-sm text-fg-muted">Every push from the relay and every sync run, newest first. Times are IST.</p>
      {data.rows.length === 0 ? (
        <Card>
          <EmptyState icon={History} title="Nothing has happened yet. Entries appear when the relay sends its first punch." />
        </Card>
      ) : (
        <Card className="divide-y divide-border">
          {data.rows.map((e) => (
            <div key={e.id} className="flex min-h-14 flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{e.title}</span>
                  <StatusPill tone={e.tone}>{e.outcome}</StatusPill>
                </div>
                {e.detail && <p className="mt-0.5 text-xs break-words text-fg-muted">{e.detail}</p>}
              </div>
              <div className="shrink-0 text-xs text-fg-muted sm:text-right">
                <div className="tnum">{formatIstDateTime(new Date(e.at))}</div>
                {e.connection && <div>{e.connection}</div>}
              </div>
            </div>
          ))}
        </Card>
      )}
      <Pager tab="log" param="lpage" page={data.page} pageCount={data.pageCount} />
    </div>
  );
}
