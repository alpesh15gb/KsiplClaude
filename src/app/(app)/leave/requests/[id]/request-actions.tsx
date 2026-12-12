"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, X, Undo2, CalendarX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea, Checkbox } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { fmtDayMonth, fmtWeekday } from "@/lib/services/leave/engine/dates";
import { cancelLeaveAction, decideLeaveAction, hrDecideAction, withdrawLeaveAction } from "../../actions";

export function RequestActions(p: {
  id: string; approvalId: string | null; canWithdraw: boolean; canCancel: boolean; canDecide: boolean; isApprover: boolean; hrOverride: boolean;
  cancellableDates: string[]; name: string | null; days: number;
}) {
  const router = useRouter();
  const [comment, setComment] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [picked, setPicked] = React.useState<string[]>(p.cancellableDates);
  const [cancelOpen, setCancelOpen] = React.useState(false);

  const done = (res: { ok: boolean; error?: string; message?: string }, fallback: string) => {
    setBusy(null);
    if (!res.ok) return toast.error(res.error ?? "That didn't work.");
    toast.success(res.message ?? fallback);
    router.refresh();
  };

  async function decide(decision: "APPROVE" | "REJECT") {
    if (decision === "REJECT" && !comment.trim()) return toast.error("Add a short note so they know why.");
    setBusy(decision);
    if (p.isApprover && p.approvalId) done(await decideLeaveAction({ approvalId: p.approvalId, decision, comment: comment || undefined }), decision === "APPROVE" ? "Approved." : "Rejected.");
    else done(await hrDecideAction(p.id, { decision, comment: comment || undefined }), decision === "APPROVE" ? "Approved as HR." : "Rejected as HR.");
  }

  if (!p.canDecide && !p.canWithdraw && !p.canCancel) return null;

  return (
    <Card className="p-4">
      {p.canDecide && (
        <div className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold">{p.isApprover ? `Your decision${p.name ? ` on ${p.name}'s leave` : ""}` : `Decide as HR${p.name ? ` for ${p.name}` : ""}`}</h2>
          {!p.isApprover && p.hrOverride && <p className="text-xs text-fg-muted">The manager hasn&apos;t decided yet. Deciding here closes the request for everyone in the route.</p>}
          <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Note (needed if you reject)" aria-label="Note" maxLength={500} />
          <div className="flex gap-2">
            <Button className="flex-1 sm:flex-none" onClick={() => decide("APPROVE")} disabled={!!busy}><Check /> Approve</Button>
            <Button className="flex-1 sm:flex-none" variant="secondary" onClick={() => decide("REJECT")} disabled={!!busy}><X /> Reject</Button>
          </div>
        </div>
      )}
      {(p.canWithdraw || p.canCancel) && (
        <div className={p.canDecide ? "mt-4 border-t border-border pt-4" : ""}>
          <div className="flex flex-wrap gap-2">
            {p.canWithdraw && (
              <ConfirmDialog
                trigger={<Button variant="secondary"><Undo2 /> Withdraw request</Button>}
                title="Withdraw this request?"
                description="Your approver won't need to act on it any more. You can apply again later."
                confirmLabel="Withdraw"
                danger
                onConfirm={async () => {
                  setBusy("w");
                  done(await withdrawLeaveAction(p.id), "Withdrawn.");
                }}
              />
            )}
            {p.canCancel && (
              <Button variant="secondary" onClick={() => setCancelOpen((o) => !o)}><CalendarX /> Cancel days</Button>
            )}
          </div>
          {cancelOpen && p.canCancel && (
            <div className="mt-3 flex flex-col gap-3 rounded-[10px] border border-border p-3">
              <p className="text-sm text-fg-muted">Pick the days to cancel. Future days are cancelled straight away and go back to your balance. Days already passed need your manager&apos;s approval.</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {p.cancellableDates.map((d) => (
                  <Checkbox
                    key={d}
                    label={`${fmtWeekday(d).slice(0, 3)} ${fmtDayMonth(d)}`}
                    checked={picked.includes(d)}
                    onChange={(e) => setPicked((x) => (e.target.checked ? [...x, d] : x.filter((y) => y !== d)))}
                  />
                ))}
              </div>
              <div>
                <Button
                  variant="danger"
                  disabled={!picked.length || !!busy}
                  onClick={async () => {
                    setBusy("c");
                    const res = await cancelLeaveAction(p.id, { dates: picked });
                    setCancelOpen(false);
                    done(res, "Cancelled.");
                  }}
                >
                  Cancel {picked.length} {picked.length === 1 ? "day" : "days"}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
