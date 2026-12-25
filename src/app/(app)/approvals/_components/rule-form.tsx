"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { Field, Input } from "@/components/ui/input";
import { saveApprovalTimingAction, saveOutsidePunchRuleAction } from "../actions";

const OPTIONS = [
  { value: "ANY_ONE", label: "Either the manager or HR can approve", hint: "The first decision counts. Faster for field staff." },
  { value: "BOTH", label: "Both must approve", hint: "The manager and HR both approve. Any one rejection rejects it." },
] as const;

/** Company rule for phone punches made outside the assigned locations. */
export function OutsidePunchRuleForm({ value, canManage }: { value: "ANY_ONE" | "BOTH"; canManage: boolean }) {
  const router = useRouter();
  const [choice, setChoice] = React.useState(value);
  const [pending, start] = React.useTransition();
  const dirty = choice !== value;

  const save = () =>
    start(async () => {
      const r = await saveOutsidePunchRuleAction({ outsidePunchApproval: choice });
      if (r.ok) {
        toast.success(r.message ?? "Saved.");
        router.refresh();
      } else toast.error(r.error);
    });

  return (
    <Card className="p-4">
      <h2 className="font-semibold">Phone punches outside assigned locations</h2>
      <p className="mt-0.5 text-sm text-fg-muted">
        These go to the person&apos;s reporting manager and HR.{" "}
        {canManage ? "Choose who must approve." : "Only HR Admin can change who must approve."}
      </p>
      <fieldset className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2" disabled={!canManage || pending}>
        <legend className="sr-only">Who must approve</legend>
        {OPTIONS.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex min-h-14 cursor-pointer items-start gap-3 rounded-[10px] border px-3 py-2.5",
              choice === o.value ? "border-primary bg-primary-soft/50" : "border-border hover:bg-subtle",
              !canManage && "cursor-default",
            )}
          >
            <input
              type="radio"
              name="outsidePunchApproval"
              value={o.value}
              checked={choice === o.value}
              onChange={() => setChoice(o.value)}
              className="mt-1 size-4 accent-[var(--primary-600)]"
            />
            <span>
              <span className="block text-sm font-medium">{o.label}</span>
              <span className="block text-xs text-fg-muted">{o.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {canManage && dirty && (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setChoice(value)} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending ? "Saving…" : "Save rule"}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** Company rule: when approvers are reminded and when a request passes on. */
export function ApprovalTimingForm({ reminder, escalate, canManage }: { reminder: number; escalate: number; canManage: boolean }) {
  const router = useRouter();
  const [r, setR] = React.useState(String(reminder));
  const [e, setE] = React.useState(String(escalate));
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [pending, start] = React.useTransition();
  const dirty = r !== String(reminder) || e !== String(escalate);
  const save = () =>
    start(async () => {
      const res = await saveApprovalTimingAction({ approvalReminderHours: r, approvalEscalateHours: e });
      if (res.ok) {
        setErrors({});
        toast.success(res.message ?? "Saved.");
        router.refresh();
      } else {
        setErrors(res.fieldErrors ?? {});
        toast.error(res.error);
      }
    });
  return (
    <Card className="p-4">
      <h2 className="font-semibold">Requests nobody has decided</h2>
      <p className="mt-0.5 text-sm text-fg-muted">
        Approvers are told as soon as a request reaches them. If they don&apos;t decide, they get one reminder, and later the request passes to their own manager (or HR
        Admin when they have none). It passes on at once when the approver has left or is on approved leave that day. Use 0 to turn either off.
      </p>
      <fieldset className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" disabled={!canManage || pending}>
        <Field label="Remind the approver after (hours)" htmlFor="approvalReminderHours" error={errors.approvalReminderHours}>
          <Input id="approvalReminderHours" inputMode="numeric" value={r} onChange={(ev) => setR(ev.target.value)} />
        </Field>
        <Field label="Pass it on after (hours)" htmlFor="approvalEscalateHours" error={errors.approvalEscalateHours}>
          <Input id="approvalEscalateHours" inputMode="numeric" value={e} onChange={(ev) => setE(ev.target.value)} />
        </Field>
      </fieldset>
      {canManage && dirty && (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => { setR(String(reminder)); setE(String(escalate)); setErrors({}); }} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      )}
    </Card>
  );
}
