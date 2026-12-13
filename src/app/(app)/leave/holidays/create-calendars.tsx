"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { createAllCalendarsAction, createCalendarAction } from "../actions";

export function CreateCalendars({ year, states, missing }: { year: number; states: { code: string; name: string }[]; missing: number }) {
  const router = useRouter();
  const [state, setState] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-border bg-surface shadow-card p-3 sm:flex-row sm:items-center">
      <Select aria-label="State" value={state} onChange={(e) => setState(e.target.value)} className="sm:max-w-64">
        <option value="">Pick a state or UT</option>
        {states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
      </Select>
      <Button
        variant="secondary"
        disabled={!state || busy}
        onClick={async () => {
          setBusy(true);
          const res = await createCalendarAction({ stateCode: state, year });
          setBusy(false);
          if (!res.ok) return toast.error(res.error);
          toast.success(res.message ?? `Draft created with ${res.data.holidays} holidays.`);
          router.push(`/leave/holidays/${res.data.id}`);
        }}
      >
        <Plus /> Create {year} draft
      </Button>
      {missing > 0 && (
        <Button
          className="sm:ml-auto"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const res = await createAllCalendarsAction(year);
            setBusy(false);
            if (!res.ok) return toast.error(res.error);
            toast.success(res.message ?? `${res.data.created.length} draft calendars created.`);
            router.refresh();
          }}
        >
          <Wand2 /> Create drafts for all {missing} missing states
        </Button>
      )}
    </div>
  );
}
