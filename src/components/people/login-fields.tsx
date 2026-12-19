"use client";

import * as React from "react";
import { Eye, EyeOff, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Checkbox } from "@/components/ui/input";

export type LoginRoleOption = { value: string; label: string };

export type LoginValues = {
  loginEmail: string;
  loginPassword: string;
  loginRole: string;
  mustChangePassword: boolean;
};

const LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ";
const DIGITS = "23456789";

/** Easy-to-read password like "Rkmt-48Qa-pz": letters and digits, no 0/O/1/l. */
export function makePassword(): string {
  const buf = new Uint32Array(12);
  crypto.getRandomValues(buf);
  let i = 0;
  const l = () => LETTERS[buf[i++] % LETTERS.length];
  const d = () => DIGITS[buf[i++] % DIGITS.length];
  return `${l().toUpperCase()}${l()}${l()}${l()}-${d()}${d()}${l()}${l()}-${d()}${l()}`;
}

export const ROLE_HINT: Record<string, string> = {
  EMPLOYEE: "Their own attendance, leave, tasks and payslips. Supervisors get team access on their own when people report to them.",
  MD: "Everything, including giving the MD and HR Admin roles.",
  HR_ADMIN: "People, attendance, leave, settings and logins for the whole company.",
  PAYROLL_ADMIN: "Payroll runs, salary and bank files.",
  AUDITOR: "Read-only view of records and reports.",
  KEEP: "",
};

/** Email, password, role and the first-sign-in switch. Shared by the add and edit forms. */
export function LoginFields({
  idPrefix,
  values,
  onChange,
  errors,
  roleOptions,
  keepRoleLabel,
  passwordLabel,
  passwordHint,
  emailHint,
  roleDisabled,
  roleDisabledHint,
  showMustChange = true,
}: {
  idPrefix: string;
  values: LoginValues;
  onChange: <K extends keyof LoginValues>(k: K, v: LoginValues[K]) => void;
  errors: Record<string, string | undefined>;
  roleOptions: LoginRoleOption[];
  keepRoleLabel?: string;
  passwordLabel: string;
  passwordHint: string;
  emailHint?: string;
  roleDisabled?: boolean;
  roleDisabledHint?: string;
  showMustChange?: boolean;
}) {
  const [show, setShow] = React.useState(false);
  const id = (k: string) => `${idPrefix}-${k}`;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Login email" htmlFor={id("email")} hint={emailHint} error={errors.loginEmail} className="sm:col-span-2">
        <Input
          id={id("email")}
          type="email"
          inputMode="email"
          autoComplete="off"
          value={values.loginEmail}
          aria-invalid={errors.loginEmail ? true : undefined}
          onChange={(e) => onChange("loginEmail", e.target.value)}
        />
      </Field>
      <Field label={passwordLabel} htmlFor={id("password")} hint={passwordHint} error={errors.loginPassword} className="sm:col-span-2">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Input
              id={id("password")}
              type={show ? "text" : "password"}
              autoComplete="new-password"
              value={values.loginPassword}
              aria-invalid={errors.loginPassword ? true : undefined}
              onChange={(e) => onChange("loginPassword", e.target.value)}
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-fg-muted hover:text-fg"
              aria-label={show ? "Hide password" : "Show password"}
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onChange("loginPassword", makePassword());
              setShow(true);
            }}
          >
            <Wand2 /> Make one
          </Button>
        </div>
      </Field>
      <Field
        label="Role"
        htmlFor={id("role")}
        hint={roleDisabled ? roleDisabledHint : ROLE_HINT[values.loginRole] || undefined}
        error={errors.loginRole}
        className="sm:col-span-2"
      >
        <Select id={id("role")} value={values.loginRole} disabled={roleDisabled} onChange={(e) => onChange("loginRole", e.target.value)}>
          {keepRoleLabel && <option value="KEEP">{keepRoleLabel}</option>}
          {roleOptions.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </Select>
      </Field>
      {showMustChange && (
        <div className="sm:col-span-2">
          <Checkbox
            label="Ask them to choose their own password when they first sign in"
            checked={values.mustChangePassword}
            onChange={(e) => onChange("mustChangePassword", e.target.checked)}
          />
        </div>
      )}
    </div>
  );
}
