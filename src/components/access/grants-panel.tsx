"use client";

import * as React from "react";
import type { GrantAction } from "@prisma/client";
import { KeySquare, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/misc";
import { Field, Input, Select } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { formatDate } from "@/lib/utils";
import {
  GRANT_ACTION_LABEL,
  GRANT_ACTIONS,
  sentenceCase,
} from "@/lib/services/access-shared";
import type { AccessOptions, GrantRow } from "@/lib/services/access";
import {
  createGrantAction,
  revokeGrantAction,
} from "@/app/(app)/access/actions";
import { ScopePicker, type ScopeValue } from "./scope-picker";

type AddProps = {
  onOpenChange: (o: boolean) => void;
  options: AccessOptions;
  today: string;
};

function AddGrantSheet({ open, ...rest }: AddProps & { open: boolean }) {
  return (
    <Sheet open={open} onOpenChange={rest.onOpenChange}>
      {open && <AddGrantForm {...rest} />}
    </Sheet>
  );
}

function AddGrantForm({ onOpenChange, options, today }: AddProps) {
  const [grantee, setGrantee] = React.useState("");
  const [action, setAction] = React.useState<GrantAction>("APPROVE_LEAVE");
  const [scope, setScope] = React.useState<ScopeValue>({
    scopeType: "DEPARTMENT",
    scopeIds: [],
  });
  const [validTo, setValidTo] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  const granteeName = options.users.find((u) => u.id === grantee)?.name;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!grantee) return setError("Pick who gets this access.");
    setError(null);
    startTransition(async () => {
      const res = await createGrantAction({
        granteeUserId: grantee,
        action,
        scopeType: scope.scopeType,
        scopeIds: scope.scopeIds,
        validTo,
      });
      if (res.ok) {
        toast.success(`Access added for ${granteeName ?? "them"}.`);
        onOpenChange(false);
      } else setError(res.error);
    });
  }

  return (
    <SheetContent
      title="Add access"
      description="Give one person a little extra, written as a sentence. Never includes salary, bank, PAN or Aadhaar."
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit" form="add-grant-form" disabled={pending}>
            {pending ? "Saving…" : "Add access"}
          </Button>
        </div>
      }
    >
      <form
        id="add-grant-form"
        onSubmit={submit}
        className="flex flex-col gap-5"
      >
        <Field label="Person" htmlFor="grantee" required>
          <Select
            id="grantee"
            value={grantee}
            onChange={(e) => setGrantee(e.target.value)}
          >
            <option value="">Pick a person with a login</option>
            {options.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Can" htmlFor="grant-action" required>
          <Select
            id="grant-action"
            value={action}
            onChange={(e) => setAction(e.target.value as GrantAction)}
          >
            {GRANT_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {sentenceCase(GRANT_ACTION_LABEL[a])}
              </option>
            ))}
          </Select>
        </Field>
        <ScopePicker
          label="For"
          value={scope}
          onChange={setScope}
          options={options}
        />
        <Field
          label="Until (optional)"
          htmlFor="grant-until"
          hint="Switches off by itself at the end of this day. Leave blank to keep it until removed."
        >
          <Input
            id="grant-until"
            type="date"
            min={today}
            value={validTo}
            onChange={(e) => setValidTo(e.target.value)}
          />
        </Field>
        {error && (
          <p
            role="alert"
            className="rounded-[6px] bg-danger-soft p-3 text-sm text-danger"
          >
            {error}
          </p>
        )}
      </form>
    </SheetContent>
  );
}

export function GrantsPanel({
  grants,
  options,
  today,
}: {
  grants: GrantRow[];
  options: AccessOptions;
  today: string;
}) {
  const [adding, setAdding] = React.useState(false);
  const [removing, setRemoving] = React.useState<GrantRow | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-fg-muted">
          For small exceptions, e.g. “Ravi can approve leave for the QS team”.
          Approval access adds an extra approver; it never replaces the
          reporting manager.
        </p>
        <Button onClick={() => setAdding(true)} className="shrink-0">
          <Plus aria-hidden /> Add access
        </Button>
      </div>
      <Card>
        {grants.length === 0 ? (
          <EmptyState
            icon={KeySquare}
            title="No extra access given yet."
            action={
              <Button variant="secondary" onClick={() => setAdding(true)}>
                Add access
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {grants.map((g) => (
              <li
                key={g.id}
                className="flex min-h-16 items-center gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <span className="font-medium">{g.granteeName}</span> can{" "}
                    {g.actionText} for {g.scopeText}
                    {g.validTo && <> until {formatDate(g.validTo)}</>}
                  </p>
                  <p className="mt-0.5 text-xs text-fg-muted">
                    Added {formatDate(g.createdAt)}
                  </p>
                </div>
                {g.expired ? (
                  <StatusPill tone="neutral">Ended</StatusPill>
                ) : (
                  <StatusPill tone="success">Active</StatusPill>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove: ${g.sentence}`}
                  onClick={() => setRemoving(g)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <AddGrantSheet
        open={adding}
        onOpenChange={setAdding}
        options={options}
        today={today}
      />
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          title="Remove this access?"
          description={`“${removing.sentence}” stops straight away. Anything already approved stays as it is.`}
          confirmLabel="Remove access"
          danger
          onConfirm={async () => {
            const res = await revokeGrantAction(removing.id);
            if (res.ok) {
              toast.success("Access removed.");
              setRemoving(null);
            } else toast.error(res.error);
          }}
        />
      )}
    </div>
  );
}
