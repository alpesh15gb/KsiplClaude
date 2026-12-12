"use client";

import * as React from "react";
import { Dialog as D } from "radix-ui";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/services/employee-schemas";

const SHOW_SECONDS = 60;

/**
 * Masked value with an audited "Reveal" (spec §3.5): asks for a short reason,
 * shows the value for 60 seconds, then masks it again.
 */
export function RevealValue({
  masked,
  label,
  field,
  employeeId,
  isSelf,
  revealAction,
}: {
  masked: string;
  label: string;
  field: "pan" | "bank";
  employeeId: string;
  isSelf: boolean;
  revealAction: (employeeId: string, input: { field: "pan" | "bank"; reason?: string }) => Promise<ActionResult<{ value: string }>>;
}) {
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [value, setValue] = React.useState<string | null>(null);
  const [left, setLeft] = React.useState(0);
  const [pending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (!value) return;
    const t = setInterval(() => {
      setLeft((s) => {
        if (s <= 1) {
          setValue(null);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [value]);

  const reveal = (why?: string) =>
    startTransition(async () => {
      setError(null);
      const r = await revealAction(employeeId, { field, reason: why });
      if (r.ok && r.data) {
        setValue(r.data.value);
        setLeft(SHOW_SECONDS);
        setOpen(false);
        setReason("");
      } else if (!r.ok) {
        setError(r.fieldErrors?.reason ?? r.error);
        if (isSelf) setOpen(true);
      }
    });

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="tnum font-mono tracking-wide">{value ?? masked}</span>
      {value ? (
        <button type="button" onClick={() => setValue(null)} className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-medium text-fg-muted hover:bg-subtle">
          <EyeOff className="size-3.5" /> Hide ({left}s)
        </button>
      ) : (
        <button
          type="button"
          onClick={() => (isSelf ? reveal() : setOpen(true))}
          disabled={pending}
          className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-xs font-medium text-primary hover:bg-primary-soft"
          aria-label={`Reveal ${label}`}
        >
          <Eye className="size-3.5" /> {pending ? "Checking…" : "Reveal"}
        </button>
      )}
      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-50 bg-black/40" />
          <D.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[12px] bg-surface p-6 shadow-xl">
            <D.Title className="text-lg font-semibold">Reveal {label}?</D.Title>
            <D.Description className="mt-2 text-sm text-fg-muted">
              The full value shows for {SHOW_SECONDS} seconds. Your name, the time and your reason are saved in the audit log.
            </D.Description>
            <form
              className="mt-4 flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                reveal(reason);
              }}
            >
              <Field label="Why do you need it?" htmlFor={`reveal-${field}`} error={error ?? undefined} required>
                <Input
                  id={`reveal-${field}`}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Verifying for Form 16"
                  maxLength={200}
                  autoFocus
                  aria-invalid={error ? true : undefined}
                />
              </Field>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <D.Close asChild>
                  <Button type="button" variant="secondary">
                    Cancel
                  </Button>
                </D.Close>
                <Button type="submit" disabled={pending || reason.trim().length < 3}>
                  {pending ? "Checking…" : "Reveal"}
                </Button>
              </div>
            </form>
          </D.Content>
        </D.Portal>
      </D.Root>
    </span>
  );
}
