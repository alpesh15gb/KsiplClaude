"use client";

import * as React from "react";
import { Popover as P } from "radix-ui";
import { Info, X } from "lucide-react";
import { pillVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { cn, formatDate } from "@/lib/utils";
import type { AccessUserRow } from "@/lib/services/access";
import {
  revokeRoleAction,
  setCanSeeSalaryAction,
} from "@/app/(app)/access/actions";
import { LabeledSwitch } from "./switch";

const DERIVED_TEXT = {
  MANAGER: {
    label: "Supervisor",
    why: "Comes from having direct reports. It goes away by itself when the last report moves to someone else.",
  },
  EMPLOYEE: {
    label: "Employee",
    why: "Comes from having an employee record. Everyone gets self-service: punches, leave, payslips.",
  },
} as const;

function PopoverBody({ children }: { children: React.ReactNode }) {
  return (
    <P.Portal>
      <P.Content
        sideOffset={6}
        align="start"
        className="z-50 w-72 rounded-[10px] border border-border bg-surface p-4 text-sm shadow-lg"
      >
        {children}
        <P.Arrow className="fill-surface" />
      </P.Content>
    </P.Portal>
  );
}

function StoredRolePill({
  user,
  role,
  canChangeSalarySwitch,
}: {
  user: AccessUserRow;
  role: AccessUserRow["roles"][number];
  canChangeSalarySwitch: boolean;
}) {
  const [confirm, setConfirm] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const limited = role.scopeType !== "COMPANY";
  return (
    <>
      <P.Root>
        <P.Trigger
          className={cn(
            pillVariants({ tone: "primary" }),
            "min-h-7 cursor-pointer hover:ring-2 hover:ring-primary/20",
          )}
          aria-label={`${role.label}: details`}
        >
          {role.label}
          {limited && <span className="font-normal opacity-80">· limited</span>}
          {role.role === "HR_ADMIN" && !role.canSeeSalary && (
            <span className="font-normal opacity-80">· no salary</span>
          )}
        </P.Trigger>
        <PopoverBody>
          <p className="font-semibold">{role.label}</p>
          <p className="mt-1 text-fg-muted">Covers {role.scopeText}.</p>
          <p className="mt-1 text-xs text-fg-muted">
            Given on {formatDate(role.grantedAt)}
          </p>
          {role.role === "HR_ADMIN" && (
            <div className="mt-3 border-t border-border pt-3">
              <LabeledSwitch
                id={`salary-${role.id}`}
                label="Can see salary"
                hint={
                  canChangeSalarySwitch
                    ? "Salary and bank details"
                    : "Only the MD can change this."
                }
                checked={role.canSeeSalary}
                disabled={!canChangeSalarySwitch || pending}
                onCheckedChange={(v) =>
                  startTransition(async () => {
                    const res = await setCanSeeSalaryAction(role.id, v);
                    if (res.ok) toast.success(res.message ?? "Saved.");
                    else toast.error(res.error);
                  })
                }
              />
            </div>
          )}
          {role.canRevoke ? (
            <P.Close asChild>
              <Button
                variant="tertiary"
                size="sm"
                className="mt-3 -ml-3 text-danger hover:bg-danger-soft"
                onClick={() => setConfirm(true)}
              >
                <X aria-hidden /> Remove role
              </Button>
            </P.Close>
          ) : (
            <p className="mt-3 text-xs text-fg-muted">
              {role.role === "MD"
                ? "Only the MD can remove this, and never from the last MD."
                : "Only the MD can remove this role."}
            </p>
          )}
        </PopoverBody>
      </P.Root>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Remove ${role.label} from ${user.name}?`}
        description={`${user.name} will lose everything the ${role.label} role gives them as soon as you confirm. Their employee self-service stays.`}
        confirmLabel="Remove role"
        danger
        onConfirm={async () => {
          const res = await revokeRoleAction(role.id);
          if (res.ok) {
            toast.success(`${role.label} removed from ${user.name}.`);
            setConfirm(false);
          } else toast.error(res.error);
        }}
      />
    </>
  );
}

function DerivedPill({ kind }: { kind: keyof typeof DERIVED_TEXT }) {
  const t = DERIVED_TEXT[kind];
  return (
    <P.Root>
      <P.Trigger
        className={cn(
          pillVariants({ tone: "neutral" }),
          "min-h-7 cursor-help border border-dashed border-border opacity-80",
        )}
        title={
          kind === "MANAGER"
            ? "Comes from having direct reports"
            : "Comes from having an employee record"
        }
        aria-label={`${t.label}: why`}
      >
        {t.label}
        <Info className="size-3" aria-hidden />
      </P.Trigger>
      <PopoverBody>
        <p className="font-semibold">{t.label} (automatic)</p>
        <p className="mt-1 text-fg-muted">{t.why}</p>
      </PopoverBody>
    </P.Root>
  );
}

export function RolePills({
  user,
  canChangeSalarySwitch,
}: {
  user: AccessUserRow;
  canChangeSalarySwitch: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {user.roles.map((r) => (
        <StoredRolePill
          key={r.id}
          user={user}
          role={r}
          canChangeSalarySwitch={canChangeSalarySwitch}
        />
      ))}
      {user.derived.map((d) => (
        <DerivedPill key={d} kind={d} />
      ))}
      {user.roles.length === 0 && user.derived.length === 0 && (
        <span className="text-xs text-fg-muted">No roles</span>
      )}
    </div>
  );
}
