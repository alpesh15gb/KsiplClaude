"use client";
// Monthly muster for contract workers: tap a day to cycle P → H → A → W → blank.
import * as React from "react";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRun, type ActionResult } from "@/components/payroll/client";
import { cn } from "@/lib/utils";

type Worker = { id: string; code: string; name: string; firstDay: number; lastDay: number; days: string[]; otHours: number };

const NEXT: Record<string, string> = { "": "P", P: "H", H: "A", A: "W", W: "" };
const CELL: Record<string, string> = {
  P: "bg-success-soft text-success",
  H: "bg-warning-soft text-warning",
  A: "bg-danger-soft text-danger",
  W: "bg-subtle text-fg-muted",
  "": "",
};
const DOW = ["S", "M", "T", "W", "T", "F", "S"];

export function MusterGrid({
  workers,
  daysInMonth,
  weekdays,
  editable,
  save,
}: {
  workers: Worker[];
  daysInMonth: number;
  weekdays: number[];
  editable: boolean;
  save: (entries: { workerId: string; days: string[]; otHours: number }[]) => Promise<ActionResult>;
}) {
  const [rows, setRows] = React.useState(() => workers.map((w) => ({ ...w, ot: String(w.otHours || "") })));
  const [dirty, setDirty] = React.useState(false);
  const { pending, go } = useRun();

  const inRange = (w: Worker, d: number) => d >= w.firstDay && d <= w.lastDay;
  const setDay = (i: number, d: number, v: string) => {
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, days: r.days.map((x, j) => (j === d - 1 ? v : x)) } : r)));
    setDirty(true);
  };
  const fillRow = (i: number) => {
    setRows((rs) => rs.map((r, k) => (k === i ? { ...r, days: r.days.map((x, j) => (x === "" && inRange(r, j + 1) ? (weekdays[j] === 0 ? "W" : "P") : x)) } : r)));
    setDirty(true);
  };
  const fillDay = (d: number) => {
    setRows((rs) => rs.map((r) => ({ ...r, days: r.days.map((x, j) => (j === d - 1 && x === "" && inRange(r, d) ? "P" : x)) })));
    setDirty(true);
  };
  const worked = (r: { days: string[] }) => r.days.reduce((n, x) => n + (x === "P" ? 1 : x === "H" ? 0.5 : 0), 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-surface px-2 py-1 text-left font-medium">Worker</th>
              {Array.from({ length: daysInMonth }, (_, j) => (
                <th key={j} className={cn("min-w-7 px-0.5 py-1 text-center font-medium", weekdays[j] === 0 && "text-fg-muted")}>
                  {editable ? (
                    <button type="button" className="w-full hover:text-primary" title={`Mark everyone present on day ${j + 1}`} onClick={() => fillDay(j + 1)}>
                      <span className="block">{j + 1}</span>
                      <span className="block text-[11px] text-fg-muted">{DOW[weekdays[j]]}</span>
                    </button>
                  ) : (
                    <>
                      <span className="block">{j + 1}</span>
                      <span className="block text-[11px] text-fg-muted">{DOW[weekdays[j]]}</span>
                    </>
                  )}
                </th>
              ))}
              <th className="px-2 py-1 text-right font-medium">Days</th>
              <th className="px-2 py-1 text-right font-medium">OT hrs</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.id} className="border-t border-border">
                <td className="sticky left-0 z-10 bg-surface px-2 py-1">
                  <p className="max-w-40 truncate font-medium">{r.name}</p>
                  <p className="text-[11px] text-fg-muted">
                    {r.code}
                    {editable && (
                      <button type="button" className="ml-2 text-primary hover:underline" onClick={() => fillRow(i)}>
                        Fill blanks
                      </button>
                    )}
                  </p>
                </td>
                {r.days.map((v, j) => {
                  const d = j + 1;
                  const on = inRange(r, d);
                  return (
                    <td key={j} className="p-0.5 text-center">
                      {on && editable ? (
                        <button
                          type="button"
                          aria-label={`${r.name}, day ${d}: ${v || "not marked"}`}
                          className={cn("h-7 w-7 rounded border border-border font-semibold", CELL[v])}
                          onClick={() => setDay(i, d, NEXT[v] ?? "")}
                        >
                          {v}
                        </button>
                      ) : (
                        <span className={cn("inline-block h-7 w-7 rounded leading-7", on ? CELL[v] : "bg-subtle")}>{on ? v : ""}</span>
                      )}
                    </td>
                  );
                })}
                <td className="px-2 py-1 text-right font-semibold tnum">{worked(r)}</td>
                <td className="px-2 py-1 text-right">
                  {editable ? (
                    <input
                      aria-label={`Overtime hours for ${r.name}`}
                      inputMode="decimal"
                      className="h-7 w-14 rounded border border-border bg-surface px-1 text-right tnum"
                      value={r.ot}
                      onChange={(e) => {
                        const ot = e.target.value;
                        setRows((rs) => rs.map((x, k) => (k === i ? { ...x, ot } : x)));
                        setDirty(true);
                      }}
                    />
                  ) : (
                    <span className="tnum">{r.ot || "—"}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-fg-muted">Tap a day to change it: P present, H half day, A absent, W weekly off. Tap a date to mark everyone present that day.</p>
          <Button
            disabled={pending || !dirty}
            onClick={() =>
              go(() => save(rows.map((r) => ({ workerId: r.id, days: r.days, otHours: Number(r.ot || 0) || 0 }))), (res) => {
                if (res.ok) setDirty(false);
              })
            }
          >
            <Save aria-hidden /> {pending ? "Saving…" : "Save muster"}
          </Button>
        </div>
      )}
    </div>
  );
}
