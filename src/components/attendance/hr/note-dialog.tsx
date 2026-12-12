"use client";
// Small dialog with one text box (reopen reason, "handled" note). Validates a minimum length on the client;
// the server action decides in the end and its error shows under the box.
import * as React from "react";
import { AlertDialog as A } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/input";

export function NoteDialog({
  trigger, title, description, label, placeholder, confirmLabel, danger, minLength = 0, maxLength = 300, onConfirm,
}: {
  trigger: React.ReactNode;
  title: string;
  description: React.ReactNode;
  label: string;
  placeholder?: string;
  confirmLabel: string;
  danger?: boolean;
  minLength?: number;
  maxLength?: number;
  /** Return an error message to keep the dialog open, or null when done. */
  onConfirm: (note: string) => Promise<string | null>;
}) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const tooShort = note.trim().length < minLength;

  return (
    <A.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) { setNote(""); setError(null); }
      }}
    >
      <A.Trigger asChild>{trigger}</A.Trigger>
      <A.Portal>
        <A.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <A.Content className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[12px] bg-surface p-6 shadow-xl">
          <A.Title className="text-lg font-semibold">{title}</A.Title>
          <A.Description asChild>
            <div className="mt-2 text-sm text-fg-muted">{description}</div>
          </A.Description>
          <form
            className="mt-4 flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (tooShort) { setError(`Write at least ${minLength} characters.`); return; }
              start(async () => {
                const err = await onConfirm(note.trim());
                if (err) setError(err);
                else setOpen(false);
              });
            }}
          >
            <Label htmlFor={id}>{label}{minLength ? <span className="text-danger"> *</span> : null}</Label>
            <Textarea
              id={id}
              value={note}
              maxLength={maxLength}
              placeholder={placeholder}
              aria-invalid={error ? true : undefined}
              onChange={(e) => { setNote(e.target.value); if (error) setError(null); }}
              autoFocus
            />
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-danger" role="alert">{error}</span>
              <span className="tnum shrink-0 text-fg-muted">{note.length}/{maxLength}</span>
            </div>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <A.Cancel asChild>
                <Button type="button" variant="secondary">Cancel</Button>
              </A.Cancel>
              <Button type="submit" variant={danger ? "danger" : "primary"} disabled={pending || (minLength > 0 && tooShort)}>
                {pending ? "Working…" : confirmLabel}
              </Button>
            </div>
          </form>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
