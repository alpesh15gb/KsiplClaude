"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Field } from "@/components/ui/input";
import { firstRunSetupAction, type SetupState } from "./actions";

export function SetupForm() {
  const [state, action, pending] = useActionState<SetupState, FormData>(firstRunSetupAction, undefined);
  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
      <Field label="Setup code" htmlFor="setupCode" hint="The one-time code you were given for this installation.">
        <Input id="setupCode" name="setupCode" autoComplete="off" required />
      </Field>
      <Field label="Company name" htmlFor="companyName">
        <Input id="companyName" name="companyName" autoComplete="organization" required />
      </Field>
      <Field label="Your name" htmlFor="name">
        <Input id="name" name="name" autoComplete="name" required />
      </Field>
      <Field label="Work email" htmlFor="email" hint="You'll sign in with this.">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label="Password" htmlFor="password" hint="At least 8 characters, with a letter and a number.">
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      </Field>
      <Field label="Confirm password" htmlFor="confirm">
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
      </Field>
      {state?.error && (
        <p role="alert" className="rounded-[6px] bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Setting up…" : "Create company and sign in"}
      </Button>
    </form>
  );
}
