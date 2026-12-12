"use client";

import * as React from "react";
import Link from "next/link";
import type { RoleKey } from "@prisma/client";
import {
  KeyRound,
  LogOut,
  MoreVertical,
  Power,
  ShieldPlus,
  Unlock,
  UserPlus,
  Users,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/dialog";
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownSeparator,
  DropdownTrigger,
} from "@/components/ui/dropdown";
import { EmptyState } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { toast } from "@/components/ui/toaster";
import { formatDateTimeIst } from "@/lib/services/access-shared";
import type {
  AccessOptions,
  AccessUserRow,
  NoLoginEmployee,
} from "@/lib/services/access";
import {
  resetPasswordAction,
  setUserActiveAction,
  signOutEverywhereAction,
  unlockUserAction,
} from "@/app/(app)/access/actions";
import { GrantRoleSheet, type GrantRoleTarget } from "./grant-role-sheet";
import { GiveAccessSheet, type IssuedSecret } from "./give-access-sheet";
import { RolePills } from "./role-pills";
import { SecretDialog } from "./secret-dialog";

const STATUS: Record<
  AccessUserRow["status"],
  { tone: "success" | "warning" | "neutral"; label: string }
> = {
  active: { tone: "success", label: "Active" },
  locked: { tone: "warning", label: "Locked" },
  disabled: { tone: "neutral", label: "Switched off" },
};

type Confirm = {
  kind: "reset" | "disable" | "enable" | "signout";
  user: AccessUserRow;
} | null;

function lastSeen(d: Date | null) {
  return d ? formatDateTimeIst(d) : "Never signed in";
}

function UserActions({
  user,
  onGrant,
  onConfirm,
  onUnlock,
  canGrantAny,
}: {
  user: AccessUserRow;
  onGrant: () => void;
  onConfirm: (c: NonNullable<Confirm>) => void;
  onUnlock: () => void;
  canGrantAny: boolean;
}) {
  const manage = user.canManageAccount;
  if (!manage && !canGrantAny) return null;
  // Non-modal so the dialogs and drawers opened from here get focus cleanly.
  return (
    <Dropdown modal={false}>
      <DropdownTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Actions for ${user.name}`}
        >
          <MoreVertical />
        </Button>
      </DropdownTrigger>
      <DropdownContent>
        {canGrantAny && user.status !== "disabled" && (
          <DropdownItem onSelect={onGrant}>
            <ShieldPlus /> Give a role
          </DropdownItem>
        )}
        {manage && (
          <>
            {canGrantAny && <DropdownSeparator />}
            {user.status === "locked" && (
              <DropdownItem onSelect={onUnlock}>
                <Unlock /> Unlock
              </DropdownItem>
            )}
            <DropdownItem onSelect={() => onConfirm({ kind: "reset", user })}>
              <KeyRound /> Reset password
            </DropdownItem>
            <DropdownItem onSelect={() => onConfirm({ kind: "signout", user })}>
              <LogOut /> Sign out of all devices
            </DropdownItem>
            {!user.isSelf && (
              <DropdownItem
                onSelect={() =>
                  onConfirm({
                    kind: user.status === "disabled" ? "enable" : "disable",
                    user,
                  })
                }
                className={
                  user.status === "disabled" ? undefined : "text-danger"
                }
              >
                <Power />{" "}
                {user.status === "disabled"
                  ? "Switch login on"
                  : "Switch login off"}
              </DropdownItem>
            )}
          </>
        )}
      </DropdownContent>
    </Dropdown>
  );
}

function Who({ u }: { u: AccessUserRow }) {
  const name = (
    <>
      <span className="font-medium">{u.name}</span>
      {u.isSelf && <span className="ml-1 text-xs text-fg-muted">(you)</span>}
    </>
  );
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar name={u.name} size={36} />
      <div className="min-w-0">
        <div className="truncate">
          {u.employee ? (
            <Link
              href={`/people/${u.employee.id}`}
              className="hover:text-primary hover:underline"
            >
              {name}
            </Link>
          ) : (
            name
          )}
        </div>
        <div className="truncate text-xs text-fg-muted">
          {u.employee
            ? [u.employee.designation, u.employee.code]
                .filter(Boolean)
                .join(" · ")
            : "No employee record"}
        </div>
      </div>
    </div>
  );
}

function Contact({ u }: { u: AccessUserRow }) {
  return (
    <div className="min-w-0 text-sm">
      <div className="truncate">{u.email ?? "—"}</div>
      {u.phone && <div className="tnum text-xs text-fg-muted">{u.phone}</div>}
    </div>
  );
}

export function UsersPanel({
  users,
  noLogin,
  options,
  allowedRoles,
  canChangeSalarySwitch,
  filtered,
}: {
  users: AccessUserRow[];
  noLogin: NoLoginEmployee[];
  options: AccessOptions;
  allowedRoles: RoleKey[];
  canChangeSalarySwitch: boolean;
  filtered: boolean;
}) {
  const [grantTarget, setGrantTarget] = React.useState<GrantRoleTarget | null>(
    null,
  );
  const [giveTarget, setGiveTarget] = React.useState<NoLoginEmployee | null>(
    null,
  );
  const [secret, setSecret] = React.useState<IssuedSecret | null>(null);
  const [confirm, setConfirm] = React.useState<Confirm>(null);
  const canGrantAny = allowedRoles.length > 0;

  const openGrant = (u: AccessUserRow) =>
    setGrantTarget({
      userId: u.id,
      name: u.name,
      existing: u.roles.map((r) => r.role),
    });
  const unlock = async (u: AccessUserRow) => {
    const res = await unlockUserAction(u.id);
    if (res.ok) toast.success(res.message ?? "Unlocked.");
    else toast.error(res.error);
  };

  async function runConfirm() {
    if (!confirm) return;
    const { kind, user } = confirm;
    if (kind === "reset") {
      const res = await resetPasswordAction(user.id);
      if (res.ok && res.data) {
        setConfirm(null);
        setSecret({
          title: `New password for ${user.name}`,
          firstName: res.data.firstName,
          password: res.data.tempPassword,
          signInWith: user.email ?? user.phone,
        });
      } else if (!res.ok) toast.error(res.error);
      return;
    }
    const res =
      kind === "signout"
        ? await signOutEverywhereAction(user.id)
        : await setUserActiveAction(user.id, kind === "enable");
    if (res.ok) {
      toast.success(
        kind === "signout"
          ? `${user.name} is signed out of all devices.`
          : (res.message ?? "Saved."),
      );
      setConfirm(null);
    } else toast.error(res.error);
  }

  const confirmCopy =
    confirm &&
    {
      reset: {
        title: `Reset ${confirm.user.name}'s password?`,
        description:
          "We'll make a new temporary password and sign them out everywhere. Their old password stops working straight away.",
        label: "Reset password",
        danger: false,
      },
      signout: {
        title: `Sign ${confirm.user.name} out of all devices?`,
        description:
          "Every phone and browser they're signed in on will need to sign in again.",
        label: "Sign out everywhere",
        danger: false,
      },
      disable: {
        title: `Switch off ${confirm.user.name}'s login?`,
        description:
          "They'll be signed out and can't sign in until you switch it back on. Their employee record and history stay.",
        label: "Switch off",
        danger: true,
      },
      enable: {
        title: `Switch on ${confirm.user.name}'s login?`,
        description:
          "They'll be able to sign in again with their current password.",
        label: "Switch on",
        danger: false,
      },
    }[confirm.kind];

  return (
    <div className="flex flex-col gap-6">
      <Card>
        {users.length === 0 ? (
          <EmptyState
            icon={Users}
            title={
              filtered
                ? "No one matches these filters."
                : "No one has a login yet."
            }
            action={
              filtered ? (
                <Button asChild variant="secondary">
                  <Link href="/access">Clear filters</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Web: table */}
            <div className="hidden lg:block">
              <Table>
                <THead>
                  <TR className="hover:bg-transparent">
                    <TH>Name</TH>
                    <TH>Email / mobile</TH>
                    <TH>Roles</TH>
                    <TH>Last sign-in</TH>
                    <TH>Status</TH>
                    <TH className="w-12">
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {users.map((u) => (
                    <TR key={u.id}>
                      <TD className="max-w-64">
                        <Who u={u} />
                      </TD>
                      <TD className="max-w-56">
                        <Contact u={u} />
                      </TD>
                      <TD className="max-w-72 py-2">
                        <RolePills
                          user={u}
                          canChangeSalarySwitch={canChangeSalarySwitch}
                        />
                      </TD>
                      <TD className="text-sm whitespace-nowrap text-fg-muted">
                        {lastSeen(u.lastSignIn)}
                      </TD>
                      <TD>
                        <StatusPill tone={STATUS[u.status].tone}>
                          {STATUS[u.status].label}
                        </StatusPill>
                      </TD>
                      <TD className="px-2">
                        <UserActions
                          user={u}
                          canGrantAny={canGrantAny}
                          onGrant={() => openGrant(u)}
                          onConfirm={setConfirm}
                          onUnlock={() => unlock(u)}
                        />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
            {/* Phone and tablet: cards */}
            <ul className="divide-y divide-border lg:hidden">
              {users.map((u) => (
                <li key={u.id} className="flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <Who u={u} />
                    <UserActions
                      user={u}
                      canGrantAny={canGrantAny}
                      onGrant={() => openGrant(u)}
                      onConfirm={setConfirm}
                      onUnlock={() => unlock(u)}
                    />
                  </div>
                  <Contact u={u} />
                  <RolePills
                    user={u}
                    canChangeSalarySwitch={canChangeSalarySwitch}
                  />
                  <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                    <StatusPill tone={STATUS[u.status].tone}>
                      {STATUS[u.status].label}
                    </StatusPill>
                    <span>Last sign-in: {lastSeen(u.lastSignIn)}</span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      {!filtered && (
        <section
          id="no-login"
          aria-labelledby="no-login-title"
          className="scroll-mt-20"
        >
          <div className="mb-3 flex items-end justify-between gap-2">
            <div>
              <h2 id="no-login-title" className="text-[16px] font-semibold">
                Employees without app access
              </h2>
              <p className="text-sm text-fg-muted">
                They can&apos;t sign in yet. Give access to let them punch,
                apply leave and see payslips.
              </p>
            </div>
          </div>
          <Card>
            {noLogin.length === 0 ? (
              <EmptyState
                icon={UserPlus}
                title="Everyone on the rolls has a login."
              />
            ) : (
              <ul className="divide-y divide-border">
                {noLogin.map((e) => (
                  <li
                    key={e.id}
                    className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-3"
                  >
                    <Avatar name={e.fullName} size={36} />
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/people/${e.id}`}
                        className="block truncate font-medium hover:text-primary hover:underline"
                      >
                        {e.fullName}
                      </Link>
                      <div className="truncate text-xs text-fg-muted">
                        {[
                          e.designation,
                          e.code,
                          e.workEmail ?? e.mobile ?? "No email or mobile",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    {e.status === "DRAFT" && (
                      <StatusPill tone="info">Draft</StatusPill>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-11 lg:h-9"
                      onClick={() => setGiveTarget(e)}
                    >
                      <UserPlus aria-hidden /> Give app access
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      )}

      <GrantRoleSheet
        target={grantTarget}
        onOpenChange={(o) => !o && setGrantTarget(null)}
        allowedRoles={allowedRoles}
        options={options}
      />
      <GiveAccessSheet
        employee={giveTarget}
        onOpenChange={(o) => !o && setGiveTarget(null)}
        onIssued={setSecret}
      />
      <SecretDialog
        open={!!secret}
        onOpenChange={(o) => !o && setSecret(null)}
        title={secret?.title ?? ""}
        firstName={secret?.firstName ?? ""}
        password={secret?.password ?? ""}
        signInWith={secret?.signInWith}
      />
      {confirm && confirmCopy && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setConfirm(null)}
          title={confirmCopy.title}
          description={confirmCopy.description}
          confirmLabel={confirmCopy.label}
          danger={confirmCopy.danger}
          onConfirm={runConfirm}
        />
      )}
    </div>
  );
}
