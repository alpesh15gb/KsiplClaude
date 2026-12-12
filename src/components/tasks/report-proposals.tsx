"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { PriorityTag } from "./shared";
import { decideProposalAction } from "@/app/(app)/tasks/report/actions";

export type ProposalView = {
  id: string;
  title: string;
  personName: string;
  personPhoto: string | null;
  personSub: string | null;
  managerNote: string | null;
  proposedAgo: string;
  priority: "LOW" | "NORMAL" | "HIGH";
  dueDate: string;
  dueTime: string;
  proposedDue: string | null;
  project: string | null;
  checklist: number;
  attachments: number;
};

const QUICK_REASONS = ["Not a priority right now", "Someone else is doing this", "Already covered by another task", "Please discuss with me first"];

export function ProposalCard({ p, today }: { p: ProposalView; today: string }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [date, setDate] = React.useState(p.dueDate);
  const [time, setTime] = React.useState(p.dueTime);
  const [priority, setPriority] = React.useState(p.priority);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [gone, setGone] = React.useState(false);

  const decide = (input: Parameters<typeof decideProposalAction>[0]) =>
    start(async () => {
      try {
        const r = await decideProposalAction(input);
        if (r.ok) {
          toast.success(r.message ?? "Saved.");
          setRejectOpen(false);
          setGone(true);
          router.refresh();
        } else {
          setError(r.error);
          toast.error(r.error);
          if (r.status === 409) router.refresh();
        }
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });

  if (gone) return null;

  return (
    <Card className="flex flex-col">
      <div className="flex items-start gap-3 p-4 pb-3">
        <Avatar name={p.personName} src={p.personPhoto} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-semibold">{p.personName}</span>
            <span className="text-xs text-fg-muted">proposed {p.proposedAgo}</span>
          </div>
          {p.personSub && <div className="truncate text-xs text-fg-muted">{p.personSub}</div>}
          <p className="mt-2 text-[15px] leading-6 font-medium break-words">{p.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
            {p.proposedDue && <span>They suggested: {p.proposedDue}</span>}
            {p.project && <span>{p.project}</span>}
            {p.checklist > 0 && <span className="tnum">{p.checklist} checklist items</span>}
            {p.attachments > 0 && <span className="tnum">{p.attachments} files</span>}
            <PriorityTag priority={p.priority} />
          </div>
          {p.managerNote && <p className="mt-2 text-xs text-fg-muted">{p.managerNote}</p>}
        </div>
      </div>

      <div className="mx-4 grid grid-cols-2 gap-2 rounded-[10px] border border-border bg-app/60 p-3 sm:grid-cols-[1fr_auto_auto]">
        <Field label="Due date" htmlFor={`d-${p.id}`} className="col-span-2 sm:col-span-1">
          <Input id={`d-${p.id}`} type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} className="h-11 lg:h-9 lg:text-sm" />
        </Field>
        <Field label="Time" htmlFor={`t-${p.id}`}>
          <Input id={`t-${p.id}`} type="time" value={time} onChange={(e) => setTime(e.target.value)} className="h-11 lg:h-9 lg:text-sm" />
        </Field>
        <Field label="Priority" htmlFor={`p-${p.id}`}>
          <Select id={`p-${p.id}`} value={priority} onChange={(e) => setPriority(e.target.value as ProposalView["priority"])} className="h-11 lg:h-9 lg:text-sm">
            <option value="LOW">Low</option>
            <option value="NORMAL">Normal</option>
            <option value="HIGH">High</option>
          </Select>
        </Field>
      </div>
      {error && !rejectOpen && <p className="mx-4 mt-2 text-xs text-danger">{error}</p>}

      <div className="mt-auto grid grid-cols-2 gap-2 p-4">
        <Button variant="secondary" disabled={pending} onClick={() => { setError(null); setRejectOpen(true); }}>
          <X /> Reject
        </Button>
        <Button disabled={pending || !date || !time} onClick={() => { setError(null); decide({ id: p.id, decision: "approve", date, time, priority }); }}>
          <Check /> Approve
        </Button>
      </div>

      <Sheet open={rejectOpen} onOpenChange={setRejectOpen}>
        <SheetContent
          title="Reject this proposal?"
          description={`${p.personName} will see your reason.`}
          footer={
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => setRejectOpen(false)}>
                Keep it
              </Button>
              <Button variant="danger" disabled={pending || reason.trim().length < 3} onClick={() => decide({ id: p.id, decision: "reject", reason })}>
                {pending ? "Rejecting…" : "Reject"}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-4">
            <p className="rounded-[10px] bg-app px-3 py-2 text-sm font-medium">{p.title}</p>
            <div className="flex flex-wrap gap-2">
              {QUICK_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setReason(r)}
                  className={cn("min-h-9 rounded-full border px-3 text-sm", reason === r ? "border-primary bg-primary-soft text-primary" : "border-border text-fg-muted hover:text-fg")}
                >
                  {r}
                </button>
              ))}
            </div>
            <Field label="Reason" htmlFor={`r-${p.id}`} required error={error ?? undefined}>
              <Textarea id={`r-${p.id}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Tell them why, in a line" />
            </Field>
          </div>
        </SheetContent>
      </Sheet>
    </Card>
  );
}
