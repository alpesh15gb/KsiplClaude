// "Waiting for approval": team fixes still pending. Approving happens in the approvals inbox, so this only links there.
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { fmtDate, fmtTime } from "@/components/attendance/status";

export type PendingItem = {
  id: string;
  name: string;
  photoUrl: string | null;
  kindLabel: string;
  fromDate: string;
  toDate: string;
  inTime: string | null;
  outTime: string | null;
  reason: string;
  waitingOn: string[];
};

export function PendingCard({
  items,
  total,
  everyone = false,
}: {
  items: PendingItem[];
  total: number;
  everyone?: boolean;
}) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold">
            Waiting for approval
            {total > 0 && (
              <span className="rounded-full bg-warning-soft px-2 text-xs font-semibold leading-5 text-warning tnum">
                {total}
              </span>
            )}
          </h3>
          <p className="text-xs text-fg-muted">{everyone ? "Attendance fixes waiting across the company" : "Fixes your team asked for"}</p>
        </div>
        {total > 0 && (
          <Link
            href="/approvals"
            className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
          >
            Approvals <ArrowRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      {items.length === 0 ? (
        <div className="flex items-center gap-2 px-4 py-5 text-sm text-fg-muted">
          <CheckCircle2 className="size-5 text-success" aria-hidden />{" "}
          You&apos;re all caught up.
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {items.map((r) => {
            const times = [
              r.inTime && `In ${fmtTime(r.inTime)}`,
              r.outTime && `Out ${fmtTime(r.outTime)}`,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <li key={r.id}>
                <Link
                  href="/approvals"
                  className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-subtle/60"
                >
                  <Avatar name={r.name} src={r.photoUrl} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{r.name}</div>
                    <div className="truncate text-xs text-fg-muted tnum">
                      {r.kindLabel} ·{" "}
                      {r.fromDate === r.toDate
                        ? fmtDate(r.fromDate, { year: false })
                        : `${fmtDate(r.fromDate, { year: false })} – ${fmtDate(r.toDate, { year: false })}`}
                      {times ? ` · ${times}` : ""}
                    </div>
                    <div className="truncate text-xs text-fg-muted">
                      {r.reason}
                      {r.waitingOn.length
                        ? ` · with ${r.waitingOn.join(", ")}`
                        : ""}
                    </div>
                  </div>
                  <span
                    className="h-6 w-1.5 shrink-0 rounded-full border border-dashed border-warning"
                    aria-hidden
                  />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {total > items.length && (
        <div className="border-t border-border px-4 py-2.5 text-sm">
          <Link
            href="/approvals"
            className="font-medium text-primary hover:underline"
          >
            See all {total} in Approvals
          </Link>
        </div>
      )}
    </Card>
  );
}
