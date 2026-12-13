"use client";

// Shared list plumbing for the settings tabs: an edit sheet driven by a
// server action that returns Result, and a row with archive/restore.
import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/toaster";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Result } from "@/lib/services/org-common";

export function useAction() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const run = (fn: () => Promise<Result<unknown>>, after?: () => void) =>
    start(async () => {
      try {
        const r = await fn();
        if (r.ok) {
          toast.success(r.message ?? "Saved.");
          setErrors({});
          after?.();
          router.refresh();
        } else {
          setErrors(Object.fromEntries(Object.entries(r.fieldErrors ?? {}).map(([k, v]) => [k, v[0]])));
          toast.error(r.error);
        }
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });
  return { pending, errors, setErrors, run };
}

export function EditSheet({
  open,
  onOpenChange,
  title,
  description,
  pending,
  onSave,
  saveLabel = "Save",
  children,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  pending: boolean;
  onSave: () => void;
  saveLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title={title}
        description={description}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={onSave} disabled={pending}>
              {pending ? "Saving…" : saveLabel}
            </Button>
          </div>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSave();
          }}
        >
          {children}
          <button type="submit" hidden />
        </form>
      </SheetContent>
    </Sheet>
  );
}

export function ListCard({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-surface shadow-card", className)}>{children}</div>;
}

export function ArchivedPill({ active }: { active: boolean }) {
  return active ? null : <StatusPill tone="neutral">Archived</StatusPill>;
}

export function ListToolbar({ count, noun, onAdd, addLabel }: { count: number; noun: string; onAdd?: () => void; addLabel?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm text-fg-muted">
        <span className="tnum font-medium text-fg">{count}</span> {noun}
      </p>
      {onAdd ? <Button onClick={onAdd}>{addLabel ?? "Add"}</Button> : null}
    </div>
  );
}
