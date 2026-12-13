"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { fmtDays, fmtRange } from "@/lib/services/leave/engine/dates";
import { TypeDot, portionText } from "@/components/leave/bits";
import { decideLeaveAction, decideManyAction, hrDecideAction } from "../actions";

export type ApprovalItem = {
  kind: "leave" | "compoff"; id: string; approvalId: string | null; mineToDecide: boolean; name: string; photoUrl: string | null; designation: string | null;
  type: { code: string; name: string; colour: string }; from: string; to: string; fromPortion: string; toPortion: string; days: number; reason: string | null;
  isCancel: boolean; appliedOn: string; step: string | null;
};

const ago = (iso: string) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};

export function ApprovalList({ items, hrView }: { items: ApprovalItem[]; hrView: boolean }) {
  const router = useRouter();
  const [sel, setSel] = React.useState<string[]>([]);
  const [rejecting, setRejecting] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const bulkable = items.filter((i) => i.mineToDecide && i.approvalId);

  async function decide(i: ApprovalItem, decision: "APPROVE" | "REJECT", comment?: string) {
    setBusy(i.id);
    const res = i.mineToDecide && i.approvalId ? await decideLeaveAction({ approvalId: i.approvalId, decision, comment }) : await hrDecideAction(i.id, { decision, comment });
    setBusy(null);
    if (!res.ok) return toast.error(res.error);
    toast.success(res.message ?? (decision === "APPROVE" ? "Approved." : "Rejected."));
    setRejecting(null);
    setNote("");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      {bulkable.length > 1 && (
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border bg-surface shadow-card px-4 py-2.5">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={sel.length === bulkable.length} onChange={(e) => setSel(e.target.checked ? bulkable.map((b) => b.approvalId!) : [])} />
            {sel.length ? `${sel.length} selected` : "Select all"}
          </label>
          <Button
            size="sm"
            disabled={!sel.length || busy === "bulk"}
            onClick={async () => {
              setBusy("bulk");
              const res = await decideManyAction(sel);
              setBusy(null);
              if (!res.ok) return toast.error(res.error);
              toast.success(res.message ?? "Approved.");
              setSel([]);
              router.refresh();
            }}
          >
            <Check /> Approve selected
          </Button>
        </div>
      )}
      {items.map((i) => {
        const half = portionText(i.fromPortion, i.toPortion, i.from, i.to);
        const canAct = i.mineToDecide || hrView;
        return (
          <Card key={`${i.kind}-${i.id}`} className="p-4">
            <div className="flex items-start gap-3">
              {bulkable.length > 1 && i.mineToDecide && i.approvalId && (
                <input
                  type="checkbox"
                  aria-label={`Select ${i.name}`}
                  className="mt-3 size-4 accent-[var(--primary)]"
                  checked={sel.includes(i.approvalId)}
                  onChange={(e) => setSel((s) => (e.target.checked ? [...s, i.approvalId!] : s.filter((x) => x !== i.approvalId)))}
                />
              )}
              <Avatar name={i.name} src={i.photoUrl} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="font-medium">{i.name}</span>
                  {i.designation && <span className="text-xs text-fg-muted">{i.designation}</span>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm">
                  <TypeDot colour={i.type.colour} />
                  <span className="font-medium">{i.isCancel ? `Cancel ${i.type.name.toLowerCase()}` : i.type.name}</span>
                  <span className="text-fg-muted">
                    {i.kind === "compoff" ? `Worked on ${fmtRange(i.from, i.to, true)}` : fmtRange(i.from, i.to, true)}
                    {half ? ` (${half})` : ""} · {fmtDays(i.days)}
                  </span>
                </div>
                {i.reason && <p className="mt-1 line-clamp-2 text-sm text-fg-muted">“{i.reason}”</p>}
                <p className="mt-1 text-xs text-fg-muted">Asked {ago(i.appliedOn)}{i.step ? ` · ${i.step}` : ""}{!i.mineToDecide && hrView ? " · with their manager" : ""}</p>
              </div>
              {i.kind === "leave" && (
                <Link href={`/leave/requests/${i.id}`} aria-label="Open request" className="hidden rounded-[6px] p-2 text-fg-muted hover:bg-subtle sm:block"><ChevronRight className="size-5" /></Link>
              )}
            </div>
            {canAct && (
              rejecting === i.id ? (
                <div className="mt-3 flex flex-col gap-2">
                  <Textarea autoFocus rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why are you rejecting it? They'll see this." aria-label="Reason for rejecting" />
                  <div className="flex gap-2">
                    <Button size="sm" variant="danger" disabled={!note.trim() || busy === i.id} onClick={() => decide(i, "REJECT", note)}>Reject</Button>
                    <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>Back</Button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex gap-2">
                  <Button size="sm" className="flex-1 sm:flex-none" disabled={busy === i.id} onClick={() => decide(i, "APPROVE")}><Check /> Approve{!i.mineToDecide ? " as HR" : ""}</Button>
                  <Button size="sm" variant="secondary" className="flex-1 sm:flex-none" disabled={busy === i.id} onClick={() => { setRejecting(i.id); setNote(""); }}><X /> Reject</Button>
                </div>
              )
            )}
          </Card>
        );
      })}
    </div>
  );
}
