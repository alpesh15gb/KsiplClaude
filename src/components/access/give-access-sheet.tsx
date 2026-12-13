"use client";

import * as React from "react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import type { NoLoginEmployee } from "@/lib/services/access";
import { giveAppAccessAction } from "@/app/(app)/access/actions";

export type IssuedSecret = {
  title: string;
  firstName: string;
  password: string;
  signInWith?: string | null;
};

/** Creates a login for an employee and hands back the one-time temporary password. */
type Props = {
  onOpenChange: (o: boolean) => void;
  onIssued: (s: IssuedSecret) => void;
};

export function GiveAccessSheet({
  employee,
  ...rest
}: Props & { employee: NoLoginEmployee | null }) {
  return (
    <Sheet open={!!employee} onOpenChange={rest.onOpenChange}>
      {employee && (
        <GiveAccessForm key={employee.id} employee={employee} {...rest} />
      )}
    </Sheet>
  );
}

function GiveAccessForm({
  employee,
  onOpenChange,
  onIssued,
}: Props & { employee: NoLoginEmployee }) {
  const [email, setEmail] = React.useState(employee.workEmail ?? "");
  const [phone, setPhone] = React.useState(employee.mobile ?? "");
  const [mode, setMode] = React.useState<"generate" | "own">("generate");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await giveAppAccessAction({
        employeeId: employee.id,
        email,
        phone,
        password: mode === "own" ? password : undefined,
      });
      if (res.ok && res.data) {
        const d = res.data;
        onOpenChange(false);
        onIssued({
          title: `App access ready for ${d.name}`,
          firstName: d.firstName,
          password: d.tempPassword,
          signInWith: [d.email, d.phone].filter(Boolean).join(" or "),
        });
      } else if (!res.ok) setError(res.error);
    });
  }

  return (
    <SheetContent
      title={`Give app access to ${employee.fullName}`}
      description="They can sign in with either the email or the mobile number."
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit" form="give-access-form" disabled={pending}>
            {pending ? "Creating…" : "Create login"}
          </Button>
        </div>
      }
    >
      <form
        id="give-access-form"
        onSubmit={submit}
        className="flex flex-col gap-5"
      >
        <Field
          label="Email"
          htmlFor="ga-email"
          hint="Taken from their work email. Leave blank to use only the mobile number."
        >
          <Input
            id="ga-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field
          label="Mobile number"
          htmlFor="ga-phone"
          hint="10 digits. Used for sign-in with a code by SMS."
        >
          <Input
            id="ga-phone"
            type="tel"
            inputMode="numeric"
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-[13px] font-medium">
            Temporary password
          </legend>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <input
              type="radio"
              name="pw-mode"
              className="size-5 accent-[var(--primary-600)]"
              checked={mode === "generate"}
              onChange={() => setMode("generate")}
            />
            Make one for me
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
            <input
              type="radio"
              name="pw-mode"
              className="size-5 accent-[var(--primary-600)]"
              checked={mode === "own"}
              onChange={() => setMode("own")}
            />
            I&apos;ll set it
          </label>
          {mode === "own" && (
            <Field
              label="Password"
              htmlFor="ga-password"
              hint="At least 8 characters with a letter and a number."
            >
              <Input
                id="ga-password"
                type="text"
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          )}
          <p className="text-xs text-fg-muted">
            We&apos;ll show it once, then ask them to change it after signing
            in.
          </p>
        </fieldset>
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
