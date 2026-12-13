"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { addDays } from "@/lib/services/leave/engine/dates";
import { cn } from "@/lib/utils";
import { claimCompOffAction } from "../actions";

export function ClaimForm({ today }: { today: string }) {
  const router = useRouter();
  const [date, setDate] = React.useState("");
  const [portion, setPortion] = React.useState<"FULL" | "HALF">("FULL");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <Card className="p-4">
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const res = await claimCompOffAction({ workedDate: date, portion, note: note || undefined });
          setBusy(false);
          if (!res.ok) return toast.error(res.error);
          toast.success(res.message ?? (res.data.status === "PENDING" ? "Sent to your manager." : "Comp-off added."));
          setDate("");
          setNote("");
          router.refresh();
        }}
      >
        <Field label="Day you worked" htmlFor="wd" hint="A weekly off or holiday in the last 30 days.">
          <Input id="wd" type="date" value={date} max={today} min={addDays(today, -30)} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">How long</span>
          <div className="inline-flex rounded-[10px] border border-border bg-subtle p-1" role="radiogroup" aria-label="How long">
            {(["FULL", "HALF"] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={portion === p} onClick={() => setPortion(p)} className={cn("min-h-10 flex-1 rounded-[6px] px-3 text-sm font-medium", portion === p ? "bg-surface shadow-sm" : "text-fg-muted")}>
                {p === "FULL" ? "Full day" : "Half day"}
              </button>
            ))}
          </div>
        </div>
        <Field label="What you worked on" htmlFor="cn" className="sm:col-span-2">
          <Textarea id="cn" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: slab casting at Thane site" />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={!date || busy}>Claim comp-off</Button>
        </div>
      </form>
    </Card>
  );
}
