"use client";

import * as React from "react";
import { useActionState } from "react";
import { Eye, EyeOff, Smartphone, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Field } from "@/components/ui/input";
import { loginAction, requestOtpAction, type AuthFormState } from "../actions";

export function LoginForm({ next, otp = false }: { next?: string; otp?: boolean }) {
  const [mode, setMode] = React.useState<"password" | "otp">("password");
  return (
    <div className="mt-6">
      {mode === "password" || !otp ? <PasswordForm next={next} /> : <OtpForm next={next} />}
      {otp && (
        <div className="my-6 flex items-center gap-3 text-xs text-fg-muted">
          <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
        </div>
      )}
      {!otp ? null : mode === "password" ? (
        <Button variant="secondary" className="w-full" onClick={() => setMode("otp")}>
          <Smartphone /> Sign in with mobile OTP
        </Button>
      ) : (
        <Button variant="secondary" className="w-full" onClick={() => setMode("password")}>
          <KeyRound /> Sign in with password
        </Button>
      )}
      <p className="mt-6 text-center text-xs text-fg-muted">Forgot your password? Ask HR/Admin to reset it.</p>
    </div>
  );
}

function PasswordForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(loginAction, undefined);
  const [show, setShow] = React.useState(false);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="Email or mobile number" htmlFor="identifier">
        <Input id="identifier" name="identifier" autoComplete="username" inputMode="email" placeholder="name@company.in or 98765 43210" required />
      </Field>
      <Field label="Password" htmlFor="password">
        <div className="relative">
          <Input id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required className="pr-12" />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute top-1/2 right-1 -translate-y-1/2 rounded-md p-2 text-fg-muted"
            aria-label={show ? "Hide password" : "Show password"}
          >
            {show ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
          </button>
        </div>
      </Field>
      {state?.error && (
        <p role="alert" className="rounded-[6px] bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

function OtpForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(requestOtpAction, undefined);
  const step = state?.step ?? "phone";
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <input type="hidden" name="step" value={step} />
      <Field label="Mobile number" htmlFor="phone">
        <div className="flex">
          <span className="flex h-12 items-center rounded-l-[6px] border border-r-0 border-border bg-subtle px-3 text-sm text-fg-muted lg:h-[38px]">+91</span>
          <Input id="phone" name="phone" inputMode="numeric" autoComplete="tel-national" defaultValue={state?.phone} readOnly={step === "code"} className="rounded-l-none" placeholder="98765 43210" required />
        </div>
      </Field>
      {step === "code" && (
        <Field label="6-digit code" htmlFor="code" hint={state?.info}>
          <Input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="tnum tracking-[0.4em]" required autoFocus />
        </Field>
      )}
      {state?.devCode && (
        <p className="rounded-[6px] bg-warning-soft px-3 py-2 text-xs text-warning">
          SMS isn&apos;t connected yet (development mode). Your code is <b className="tnum">{state.devCode}</b>.
        </p>
      )}
      {state?.error && (
        <p role="alert" className="rounded-[6px] bg-danger-soft px-3 py-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "Please wait…" : step === "code" ? "Verify and sign in" : "Send code"}
      </Button>
    </form>
  );
}
