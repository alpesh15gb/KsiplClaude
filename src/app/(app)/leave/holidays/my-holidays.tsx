"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import type { MyHoliday } from "@/lib/services/leave/holidays";
import { cn } from "@/lib/utils";
import { pickHolidayAction, unpickHolidayAction } from "../actions";

const TYPE: Record<string, string> = { NATIONAL: "National", STATE: "State", FESTIVAL: "Festival", COMPANY: "Company", OPTIONAL: "Optional" };
const month = (iso: string) => new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export function MyHolidayList({ holidays, left }: { holidays: MyHoliday[]; left: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [onlyOptional, setOnlyOptional] = React.useState(false);
  const list = onlyOptional ? holidays.filter((h) => h.optional) : holidays;
  const groups = list.reduce<Record<string, MyHoliday[]>>((g, h) => ((g[h.date.slice(0, 7)] ??= []).push(h), g), {});

  async function act(h: MyHoliday) {
    setBusy(h.id);
    const res = h.picked ? await unpickHolidayAction(h.id) : await pickHolidayAction(h.id);
    setBusy(null);
    if (!res.ok) return toast.error(res.error);
    toast.success(res.message ?? (h.picked ? "Removed." : "Picked."));
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex items-center gap-2 self-end text-sm text-fg-muted">
        <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={onlyOptional} onChange={(e) => setOnlyOptional(e.target.checked)} />
        Only optional holidays
      </label>
      {Object.entries(groups).map(([m, hs]) => (
        <Card key={m} className="overflow-hidden">
          <div className="border-b border-border bg-subtle px-4 py-2 text-xs font-semibold tracking-wide text-fg-muted uppercase">{month(`${m}-01`)}</div>
          <ul className="divide-y divide-border">
            {hs.map((h) => (
              <li key={h.id} className={cn("flex min-h-16 items-center gap-3 px-4 py-2.5", h.isPast && "opacity-60")}>
                <div className={cn("flex w-12 shrink-0 flex-col items-center rounded-[10px] py-1", h.optional ? "bg-info-soft text-info" : "bg-warning-soft text-warning")}>
                  <span className="text-lg leading-6 font-semibold tnum">{Number(h.date.slice(8))}</span>
                  <span className="text-[11px] uppercase">{h.weekday}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{h.name}</div>
                  <div className="text-xs text-fg-muted">
                    {TYPE[h.type] ?? h.type}{h.onWeeklyOff ? " · falls on your weekly off" : ""}
                  </div>
                </div>
                {h.optional && (
                  h.picked ? (
                    <div className="flex items-center gap-2">
                      {h.leaveRequestId ? (
                        <Link href={`/leave/requests/${h.leaveRequestId}`}><StatusPill tone={h.pickStatus === "APPROVED" ? "success" : "warning"}>{h.pickStatus === "APPROVED" ? "Picked" : "Waiting"}</StatusPill></Link>
                      ) : <StatusPill tone="success">Picked</StatusPill>}
                      {h.pickOpen && <Button size="sm" variant="ghost" disabled={busy === h.id} onClick={() => act(h)}>Remove</Button>}
                    </div>
                  ) : h.pickOpen ? (
                    <Button size="sm" variant="secondary" disabled={busy === h.id || left <= 0} onClick={() => act(h)} title={left <= 0 ? "You've used all your optional holidays" : undefined}>Pick</Button>
                  ) : (
                    <span className="text-xs text-fg-muted">{h.isPast ? "Passed" : "Closed"}</span>
                  )
                )}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
