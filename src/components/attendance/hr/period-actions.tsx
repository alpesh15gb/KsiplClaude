"use client";
// Month close buttons: Recalculate (secondary), Lock for payroll (primary, confirm), Reopen (reason).
import * as React from "react";
import { useRouter } from "next/navigation";
import { Lock, LockOpen, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { fmtMonth } from "@/components/attendance/status";
import { lockPeriodAction, recalculateMonthAction, reopenPeriodAction } from "@/app/(app)/attendance/payroll/actions";
import { NoteDialog } from "./note-dialog";

type Props = {
  month: string;
  status: "OPEN" | "LOCKED" | "REOPENED";
  canLock: boolean;
  /** Why Lock is disabled, shown under the buttons. */
  lockNote: string | null;
  employees: number;
  missedPunches: number;
  mpBecomes: string;
};

const FAILED = "Couldn't reach the server. Check your connection and try again.";

export function PeriodActions({ month, status, canLock, lockNote, employees, missedPunches, mpBecomes }: Props) {
  const router = useRouter();
  const [recalc, startRecalc] = React.useTransition();
  const [lockOpen, setLockOpen] = React.useState(false);

  if (status === "LOCKED") {
    return (
      <NoteDialog
        trigger={<Button variant="secondary"><LockOpen aria-hidden /> Reopen month</Button>}
        title={`Reopen ${fmtMonth(month)}?`}
        description={
          <div className="space-y-2">
            <p>Attendance for {fmtMonth(month)} becomes editable again, and missed punches that were turned into {mpBecomes} go back to what the punches say.</p>
            <p>Payroll keeps the last locked numbers until you lock the month again.</p>
          </div>
        }
        label="Reason for reopening"
        placeholder="For example: late regularisations approved for the Pune site"
        confirmLabel="Reopen month"
        danger
        minLength={5}
        maxLength={500}
        onConfirm={async (reason) => {
          try {
            const r = await reopenPeriodAction(month, reason);
            if (!r.ok) return r.fieldErrors?.reason?.[0] ?? r.error;
            toast.success(r.message ?? "Reopened.");
            router.refresh();
            return null;
          } catch {
            return FAILED;
          }
        }}
      />
    );
  }

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button
          variant="secondary"
          disabled={recalc}
          onClick={() =>
            startRecalc(async () => {
              try {
                const r = await recalculateMonthAction(month);
                if (r.ok) { toast.success(r.message ?? "Recalculated."); router.refresh(); }
                else toast.error(r.error);
              } catch {
                toast.error(FAILED);
              }
            })
          }
        >
          <RefreshCw className={recalc ? "animate-spin" : undefined} aria-hidden />
          {recalc ? "Recalculating…" : "Recalculate month"}
        </Button>
        <ConfirmDialog
          open={lockOpen}
          onOpenChange={setLockOpen}
          trigger={<Button disabled={!canLock}><Lock aria-hidden /> Lock for payroll</Button>}
          title={`Lock ${fmtMonth(month)} for payroll?`}
          confirmLabel="Lock month"
          description={
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                {missedPunches > 0
                  ? <><span className="tnum font-medium text-fg">{missedPunches.toLocaleString("en-IN")}</span> missed {missedPunches === 1 ? "punch that isn't fixed becomes" : "punches that aren't fixed become"} <span className="font-medium text-fg">{mpBecomes}</span>.</>
                  : <>Any missed punch still open becomes <span className="font-medium text-fg">{mpBecomes}</span>.</>}
              </li>
              <li>Payable days, LOP, late marks and overtime for {employees.toLocaleString("en-IN")} {employees === 1 ? "person" : "people"} are frozen, and payroll uses these numbers.</li>
              <li>Nobody can change these days afterwards unless you reopen the month.</li>
            </ul>
          }
          onConfirm={async () => {
            try {
              const r = await lockPeriodAction(month);
              if (r.ok) { toast.success(r.message ?? "Locked."); setLockOpen(false); router.refresh(); }
              else toast.error(r.error);
            } catch {
              toast.error(FAILED);
            }
          }}
        />
      </div>
      {lockNote ? <p className="text-xs text-fg-muted sm:text-right">{lockNote}</p> : null}
    </div>
  );
}
