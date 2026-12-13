"use client";

import * as React from "react";
import type { RoleKey } from "@prisma/client";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { ROLE_DESCRIPTION, ROLE_LABEL } from "@/lib/rbac";
import type { AccessOptions } from "@/lib/services/access";
import { grantRoleAction } from "@/app/(app)/access/actions";
import { ScopePicker, type ScopeValue } from "./scope-picker";
import { LabeledSwitch } from "./switch";

export type GrantRoleTarget = {
  userId: string;
  name: string;
  existing: RoleKey[];
};

type Props = {
  onOpenChange: (o: boolean) => void;
  allowedRoles: RoleKey[];
  options: AccessOptions;
};

export function GrantRoleSheet({
  target,
  ...rest
}: Props & { target: GrantRoleTarget | null }) {
  return (
    <Sheet open={!!target} onOpenChange={rest.onOpenChange}>
      {target && (
        <GrantRoleForm key={target.userId} target={target} {...rest} />
      )}
    </Sheet>
  );
}

/** Mounted fresh for each person, so the form always starts clean. */
function GrantRoleForm({
  target,
  onOpenChange,
  allowedRoles,
  options,
}: Props & { target: GrantRoleTarget }) {
  const [role, setRole] = React.useState<RoleKey | undefined>(
    allowedRoles.find((r) => !target.existing.includes(r)) ?? allowedRoles[0],
  );
  const [scope, setScope] = React.useState<ScopeValue>({
    scopeType: "COMPANY",
    scopeIds: [],
  });
  const [canSeeSalary, setCanSeeSalary] = React.useState(true);
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const companyOnly = role === "MD" || role === "AUDITOR";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!role) return;
    setError(null);
    startTransition(async () => {
      const res = await grantRoleAction({
        userId: target.userId,
        role,
        scopeType: companyOnly ? "COMPANY" : scope.scopeType,
        scopeIds: companyOnly ? [] : scope.scopeIds,
        canSeeSalary,
      });
      if (res.ok) {
        toast.success(`${ROLE_LABEL[role]} given to ${target.name}.`);
        onOpenChange(false);
      } else setError(res.error);
    });
  }

  return (
    <SheetContent
      title={`Give a role to ${target.name}`}
      description="Roles add to what they can already do as an employee."
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="grant-role-form"
            disabled={pending || !role}
          >
            {pending ? "Saving…" : "Save role"}
          </Button>
        </div>
      }
    >
      <form
        id="grant-role-form"
        onSubmit={submit}
        className="flex flex-col gap-5"
      >
        {allowedRoles.length === 0 ? (
          <p className="text-sm text-fg-muted">
            You can&apos;t give any roles. Ask the MD.
          </p>
        ) : (
          <Field
            label="Role"
            htmlFor="role"
            hint={role ? ROLE_DESCRIPTION[role] : undefined}
            required
          >
            <Select
              id="role"
              value={role}
              onChange={(e) => setRole(e.target.value as RoleKey)}
            >
              {allowedRoles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                  {target.existing.includes(r)
                    ? " (already has it — change scope)"
                    : ""}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!allowedRoles.includes("HR_ADMIN") && (
          <p className="rounded-[6px] bg-subtle p-3 text-xs text-fg-muted">
            Only the MD can give the MD or HR Admin role.
          </p>
        )}

        {companyOnly ? (
          <p className="text-sm text-fg-muted">
            {role === "MD"
              ? "The MD role always covers the whole company."
              : "The Auditor role always covers the whole company, read-only."}
          </p>
        ) : (
          <ScopePicker
            value={scope}
            onChange={setScope}
            options={options}
            hint="Limit the role to some branches, departments or people if needed."
          />
        )}

        {role === "HR_ADMIN" && (
          <LabeledSwitch
            id="can-see-salary"
            label="Can see salary"
            hint="Turn off for an HR assistant who runs people and attendance work without seeing salary and bank details."
            checked={canSeeSalary}
            onCheckedChange={setCanSeeSalary}
          />
        )}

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
