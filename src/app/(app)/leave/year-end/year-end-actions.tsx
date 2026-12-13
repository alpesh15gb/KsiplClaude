"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Calculator, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { closeYearEndAction, expireCompOffsAction, prepareYearEndAction } from "../actions";

export function YearEndActions({ year, runId, closed, closable }: { year: number; runId: string | null; closed: boolean; closable: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const go = async (p: Promise<{ ok: boolean; error?: string; message?: string }>) => {
    setBusy(true);
    const res = await p;
    setBusy(false);
    if (!res.ok) { toast.error(res.error ?? "That didn't work."); return; }
    toast.success(res.message ?? "Done.");
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface shadow-card p-4 sm:flex-row sm:items-center">
      <p className="flex-1 text-sm text-fg-muted">
        {closed ? `${year} is closed. Next year's openings are posted.` : closable ? "The leave year has ended. Prepare a fresh preview, check it, then close." : `You can prepare and check the preview any time. Closing opens on 31 Dec ${year}.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => go(expireCompOffsAction())}>Expire old comp-off</Button>
        {!closed && <Button variant={runId ? "secondary" : "primary"} disabled={busy} onClick={() => go(prepareYearEndAction(year))}><Calculator /> {runId ? "Prepare again" : "Prepare preview"}</Button>}
        {runId && !closed && (
          <ConfirmDialog
            trigger={<Button disabled={busy || !closable} title={closable ? undefined : `Opens on 31 Dec ${year}`}><Lock /> Close {year}</Button>}
            title={`Close the ${year} leave year?`}
            description="Carry-forward, lapse and encashment are posted to everyone's ledger as shown in the preview. Encashed days go to payroll."
            confirmLabel={`Close ${year}`}
            onConfirm={async () => { await go(closeYearEndAction(runId)); }}
          />
        )}
      </div>
    </div>
  );
}
