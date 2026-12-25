"use client";

// "Step in" (HR Admin / MD decide someone else's waiting request) and "Pass on"
// (hand a waiting step to someone else). Both need a reason, which is recorded
// on the request and shown in its chain.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Forward, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import type { ApprovalCard } from "@/lib/services/approvals";
import type { ApproverOption } from "@/lib/services/approval-flow";
import { passApprovalAction, searchApproversAction, stepInAction } from "../actions";

export function StepInActions({ card }: { card: ApprovalCard }) {
  const [open, setOpen] = React.useState<"step" | "pass" | null>(null);
  if (!card.canStepIn && !card.canPassOn) return null;
  const waitingFor = card.steps.filter((s) => s.order === card.currentStepOrder && s.status === "WAITING" && !s.isMe).map((s) => s.approverName);
  return (
    <>
      <div className={cn("flex flex-wrap gap-2 px-4", card.canDecide ? "pb-4" : "mt-auto pb-4 pt-3")}>
        {card.canStepIn && (
          <Button variant="secondary" size="sm" onClick={() => setOpen("step")}>
            <Check /> Decide this yourself
          </Button>
        )}
        {card.canPassOn && (
          <Button variant="ghost" size="sm" onClick={() => setOpen("pass")}>
            <Forward /> Pass on
          </Button>
        )}
      </div>
      {open === "step" && <StepInSheet card={card} waitingFor={waitingFor} onClose={() => setOpen(null)} />}
      {open === "pass" && <PassOnSheet card={card} onClose={() => setOpen(null)} />}
    </>
  );
}

function StepInSheet({ card, waitingFor, onClose }: { card: ApprovalCard; waitingFor: string[]; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | undefined>();
  const [pending, start] = React.useTransition();
  const go = (decision: "APPROVE" | "REJECT") =>
    start(async () => {
      const r = await stepInAction({ requestId: card.id, decision, reason });
      if (r.ok) {
        toast.success(r.message ?? "Saved.");
        onClose();
        router.refresh();
      } else {
        setError(r.fieldErrors?.reason?.[0]);
        toast.error(r.error);
        if (r.status === 409) router.refresh();
      }
    });
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title="Decide this request yourself?"
        description={
          waitingFor.length
            ? `It's waiting for ${waitingFor.join(" and ")}. Your decision replaces theirs, and they'll see your reason.`
            : "Your decision and reason are recorded on the request."
        }
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="danger" disabled={pending} onClick={() => go("REJECT")}>
              <X /> Reject
            </Button>
            <Button disabled={pending} onClick={() => go("APPROVE")}>
              <Check /> {pending ? "Saving…" : "Approve"}
            </Button>
          </div>
        }
      >
        <Field label="Why are you stepping in?" htmlFor={`stepin-${card.id}`} required error={error} hint="For example: manager on leave, urgent for payroll.">
          <Textarea
            id={`stepin-${card.id}`}
            value={reason}
            maxLength={500}
            aria-invalid={!!error}
            onChange={(e) => {
              setReason(e.target.value);
              setError(undefined);
            }}
          />
        </Field>
      </SheetContent>
    </Sheet>
  );
}

function PassOnSheet({ card, onClose }: { card: ApprovalCard; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = React.useState("");
  const [results, setResults] = React.useState<ApproverOption[]>([]);
  const [to, setTo] = React.useState<ApproverOption | null>(null);
  const [reason, setReason] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [pending, start] = React.useTransition();

  React.useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      const r = await searchApproversAction(q);
      if (!cancelled) setResults(r.ok ? r.data.filter((p) => p.id !== card.requester?.id) : []);
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, card.requester?.id]);

  const mine = card.steps.find((s) => s.isMe && s.status === "WAITING" && s.order === card.currentStepOrder);
  const waiting = card.steps.filter((s) => s.order === card.currentStepOrder && s.status === "WAITING");
  const stepId = mine?.id ?? (waiting.length === 1 ? waiting[0].id : undefined);
  const [chosenStep, setChosenStep] = React.useState(stepId ?? waiting[0]?.id);

  const save = () =>
    start(async () => {
      if (!to) {
        setErrors({ toEmployeeId: ["Pick who should approve it."] });
        return;
      }
      const r = await passApprovalAction({ requestId: card.id, toEmployeeId: to.id, reason, stepId: chosenStep });
      if (r.ok) {
        toast.success(r.message ?? "Passed on.");
        onClose();
        router.refresh();
      } else {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
        if (r.status === 409) router.refresh();
      }
    });

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title="Pass this request on"
        description="The person you pick gets it in their approvals and is told straight away."
        footer={
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={save}>
              <Forward /> {pending ? "Saving…" : "Pass on"}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {!mine && waiting.length > 1 && (
            <Field label="Whose step?" htmlFor={`pass-step-${card.id}`}>
              <div className="flex flex-wrap gap-2">
                {waiting.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setChosenStep(s.id)}
                    className={cn("min-h-11 rounded-full border px-3 text-sm", chosenStep === s.id ? "border-primary bg-primary-soft text-primary" : "border-border hover:bg-subtle")}
                  >
                    {s.approverName}
                  </button>
                ))}
              </div>
            </Field>
          )}
          <Field label="Pass to" htmlFor={`pass-q-${card.id}`} required error={errors.toEmployeeId}>
            {to ? (
              <div className="flex items-center justify-between rounded-[6px] border border-border px-3 py-2 text-sm">
                <span>
                  <span className="font-medium">{to.name}</span> <span className="text-fg-muted">· {to.code}{to.designation ? ` · ${to.designation}` : ""}</span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => setTo(null)}>
                  Change
                </Button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
                  <Input id={`pass-q-${card.id}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or employee code" className="pl-9" autoComplete="off" />
                </div>
                <ul className="mt-1 max-h-56 overflow-y-auto rounded-[6px] border border-border">
                  {results.length === 0 ? (
                    <li className="px-3 py-2 text-sm text-fg-muted">No one found.</li>
                  ) : (
                    results.map((p) => (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setTo(p);
                            setErrors({});
                          }}
                          className="flex min-h-11 w-full items-center justify-between px-3 text-left text-sm hover:bg-subtle"
                        >
                          <span className="font-medium">{p.name}</span>
                          <span className="text-xs text-fg-muted">{[p.code, p.designation].filter(Boolean).join(" · ")}</span>
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </>
            )}
          </Field>
          <Field label="Why?" htmlFor={`pass-r-${card.id}`} required error={errors.reason} hint="For example: I'm on leave this week.">
            <Textarea id={`pass-r-${card.id}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
      </SheetContent>
    </Sheet>
  );
}
