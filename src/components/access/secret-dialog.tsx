"use client";

import * as React from "react";
import { Dialog as D } from "radix-ui";
import { Copy, Check, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Shows a temporary password exactly once. It is never stored in plain text,
 * so closing this dialog is the last chance to copy it.
 */
export function SecretDialog({
  open,
  onOpenChange,
  title,
  firstName,
  password,
  signInWith,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  firstName: string;
  password: string;
  signInWith?: string | null;
}) {
  const [copied, setCopied] = React.useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <D.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) setCopied(false);
        onOpenChange(o);
      }}
    >
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <D.Content
          onInteractOutside={(e) => e.preventDefault()}
          className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-[12px] bg-surface p-6 shadow-xl"
        >
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
              <KeyRound className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <D.Title className="text-lg font-semibold">{title}</D.Title>
              <D.Description className="mt-1 text-sm text-fg-muted">
                Share this with {firstName}; they should change it after signing
                in. You won&apos;t see it again.
              </D.Description>
            </div>
          </div>
          <div className="mt-5 flex items-center gap-2 rounded-[10px] border border-border bg-subtle p-3">
            <code className="tnum min-w-0 flex-1 truncate font-mono text-lg tracking-wide select-all">
              {password}
            </code>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={copy}
              aria-label="Copy password"
            >
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          {signInWith && (
            <p className="mt-3 text-sm text-fg-muted">
              They sign in with {signInWith}.
            </p>
          )}
          <div className="mt-6 flex justify-end">
            <D.Close asChild>
              <Button>Done</Button>
            </D.Close>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
