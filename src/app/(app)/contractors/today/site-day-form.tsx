"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Cpu } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import type { DayMark, SiteDayView } from "@/lib/services/contractors/daily";
import { markSiteDayAction } from "../actions";

const MARKS: { value: DayMark; label: string; on: string }[] = [
  { value: "P", label: "Present", on: "bg-success text-white border-success" },
  { value: "H", label: "Half", on: "bg-warning text-white border-warning" },
  { value: "A", label: "Absent", on: "bg-danger text-white border-danger" },
];

export function SiteDayForm({ view }: { view: SiteDayView }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const initial = React.useMemo(() => Object.fromEntries(view.sites.flatMap((s) => s.workers.map((w) => [w.id, w.mark]))), [view]);
  const [marks, setMarks] = React.useState<Record<string, DayMark>>(initial);
  // After a save or a new day, start again from what the server shows.
  const [shown, setShown] = React.useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setMarks(initial);
  }
  const changed = Object.keys(marks).filter((id) => marks[id] !== initial[id]);
  const editable = view.canMark && !view.locked;

  const setAll = (ids: string[], mark: DayMark) => setMarks((m) => ({ ...m, ...Object.fromEntries(ids.filter((id) => !m[id]).map((id) => [id, mark])) }));
  const save = () =>
    start(async () => {
      const r = await markSiteDayAction({ date: view.date, marks: changed.map((workerId) => ({ workerId, mark: marks[workerId] })) });
      if (r.ok) {
        toast.success(r.message ?? "Saved.");
        router.refresh();
      } else toast.error(r.error);
    });

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form className="flex items-end gap-2" action="/contractors/today">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-fg-muted">Day</span>
            <Input type="date" name="date" defaultValue={view.date} max={view.today} className="w-44" />
          </label>
          <Button type="submit" variant="secondary">Show</Button>
        </form>
        {view.locked && <p className="text-sm text-fg-muted">This month&apos;s wage sheet is verified, so the marks can&apos;t change here.</p>}
      </div>
      {view.sites.map((s) => {
        const unmarked = s.workers.filter((w) => !marks[w.id]).map((w) => w.id);
        return (
          <Card key={s.id ?? "none"}>
            <CardHeader
              title={s.code ? `${s.name} (${s.code})` : s.name}
              description={`${s.counts.present} present · ${s.counts.half} half · ${s.counts.absent} absent · ${s.counts.unmarked} not marked`}
              action={editable && unmarked.length > 0 ? <Button size="sm" variant="ghost" onClick={() => setAll(unmarked, "P")}>Mark the rest present</Button> : undefined}
            />
            <ul className="divide-y divide-border">
              {s.workers.map((w) => (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 lg:px-5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{w.name}</p>
                    <p className="flex items-center gap-1 truncate text-xs text-fg-muted">
                      {w.code} · {w.contractor}
                      {w.trade ? ` · ${w.trade}` : ""}
                      {w.fromMachine && marks[w.id] === initial[w.id] && (
                        <span className="inline-flex items-center gap-0.5"><Cpu className="size-3" aria-hidden /> from the machine</span>
                      )}
                    </p>
                  </div>
                  <div className="flex gap-1" role="group" aria-label={`Mark ${w.name}`}>
                    {MARKS.map((m) => (
                      <button
                        key={m.value}
                        type="button"
                        disabled={!editable || pending}
                        aria-pressed={marks[w.id] === m.value}
                        onClick={() => setMarks((x) => ({ ...x, [w.id]: x[w.id] === m.value ? "" : m.value }))}
                        className={cn(
                          "min-h-9 min-w-16 rounded-md border border-border px-2 text-xs font-medium transition-colors disabled:opacity-60",
                          marks[w.id] === m.value ? m.on : "bg-surface hover:bg-subtle",
                        )}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      {editable && (
        <div className="sticky bottom-3 flex justify-end">
          <Button onClick={save} disabled={pending || changed.length === 0}>
            {pending ? "Saving…" : changed.length ? `Save ${changed.length} ${changed.length === 1 ? "mark" : "marks"}` : "Nothing to save"}
          </Button>
        </div>
      )}
    </>
  );
}
