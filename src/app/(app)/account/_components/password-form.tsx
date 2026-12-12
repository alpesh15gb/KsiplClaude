"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import type { Result } from "@/lib/services/org-common";
import type { ChangePasswordInput } from "@/lib/services/account";

type Action = (input: ChangePasswordInput) => Promise<Result<{ otherSessionsSignedOut: number }> | undefined>;

/** Current + new + confirm. Same rules as the server: 8+ characters with a letter and a number. */
export function PasswordForm({ action, submitLabel = "Change password", onDone }: { action: Action; submitLabel?: string; onDone?: () => void }) {
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [show, setShow] = React.useState(false);
  const [pending, start] = React.useTransition();
  const formRef = React.useRef<HTMLFormElement>(null);

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      currentPassword: String(fd.get("currentPassword") ?? ""),
      newPassword: String(fd.get("newPassword") ?? ""),
      confirmPassword: String(fd.get("confirmPassword") ?? ""),
    };
    start(async () => {
      try {
        const r = await action(input);
        if (!r) return; // redirected
        if (r.ok) {
          setErrors({});
          formRef.current?.reset();
          toast.success(r.message ?? "Password changed.");
          onDone?.();
        } else {
          setErrors(r.fieldErrors ?? {});
          toast.error(r.error);
        }
      } catch (err) {
        // A redirect after success surfaces here in some setups; let Next handle it.
        if (err && typeof err === "object" && "digest" in err) throw err;
        toast.error("Couldn't change your password. Check your connection and try again.");
      }
    });
  };

  const type = show ? "text" : "password";
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <Field label="Current password" htmlFor="pw-current" required error={errors.currentPassword}>
        <Input id="pw-current" name="currentPassword" type={type} autoComplete="current-password" required aria-invalid={!!errors.currentPassword} />
      </Field>
      <Field label="New password" htmlFor="pw-new" required error={errors.newPassword} hint="At least 8 characters, with a letter and a number.">
        <Input id="pw-new" name="newPassword" type={type} autoComplete="new-password" required minLength={8} aria-invalid={!!errors.newPassword} />
      </Field>
      <Field label="Type the new password again" htmlFor="pw-confirm" required error={errors.confirmPassword}>
        <Input id="pw-confirm" name="confirmPassword" type={type} autoComplete="new-password" required aria-invalid={!!errors.confirmPassword} />
      </Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <button type="button" onClick={() => setShow((s) => !s)} className="inline-flex min-h-11 items-center gap-2 self-start text-sm text-fg-muted hover:text-fg">
          {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          {show ? "Hide passwords" : "Show passwords"}
        </button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
      </div>
      <p className="text-xs text-fg-muted">Changing your password signs you out on every other phone and browser.</p>
    </form>
  );
}
