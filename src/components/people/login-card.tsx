"use client";

import * as React from "react";
import { KeyRound, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import type { ActionResult } from "@/lib/services/employee-schemas";
import type { EmployeeLoginInfo, EmployeeLoginInput } from "@/lib/services/access";
import { formatDate } from "@/lib/utils";
import { Section, Facts, Fact } from "./people-ui";
import { useSave, FormSheet } from "./form-kit";
import { LoginFields, type LoginValues } from "./login-fields";

export type SaveLoginAction = (id: string, input: EmployeeLoginInput) => Promise<ActionResult<{ message: string }>>;

function roleText(info: EmployeeLoginInfo) {
  if (info.role === "KEEP") return "Several roles";
  return info.roleOptions.find((r) => r.value === info.role)?.label ?? (info.role === "EMPLOYEE" ? "Employee" : info.role);
}

/** Login email, password and role, right on the employee's edit page. */
export function LoginCard({ info, name, action }: { info: EmployeeLoginInfo; name: string; action: SaveLoginAction }) {
  const [open, setOpen] = React.useState(false);
  const initial = (): LoginValues => ({ loginEmail: info.email, loginPassword: "", loginRole: info.role, mustChangePassword: true });
  const [v, setV] = React.useState<LoginValues>(initial);
  const [active, setActive] = React.useState(info.isActive);
  const s = useSave();
  const set = <K extends keyof LoginValues>(k: K, x: LoginValues[K]) => {
    setV((o) => ({ ...o, [k]: x }));
    s.clear(k);
  };

  const editable = info.canManage && !(info.exited && !info.hasLogin);
  // An MD/HR viewing a role they can't give (e.g. HR looking at an MD) never gets here: canManage is false.
  const roleLocked = info.isSelf;

  const trigger = info.hasLogin ? (
    <Button variant="tertiary" size="sm" aria-label="Edit login">
      <Pencil /> Edit
    </Button>
  ) : (
    <Button variant="secondary" size="sm">
      <Plus /> Give login
    </Button>
  );

  const status = !info.hasLogin ? "No login yet" : !info.isActive ? "Switched off" : info.locked ? "Locked after wrong passwords" : "Can sign in";

  return (
    <Section
      title="Login"
      description="How they sign in, and what they can see."
      action={
        editable && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(initial());
                setActive(info.isActive);
                s.reset();
              }
            }}
            trigger={trigger}
            title={info.hasLogin ? `Login for ${name}` : `Give ${name} a login`}
            description={info.hasLogin ? "Leave the password empty to keep the current one." : "Share the email and password with them yourself."}
            formId="f-login"
            pending={s.pending}
            formError={s.formError}
            saveLabel={info.hasLogin ? "Save" : "Create login"}
            onSubmit={() =>
              s.run(
                () =>
                  action(info.employeeId, {
                    email: v.loginEmail,
                    password: v.loginPassword,
                    role: v.loginRole as EmployeeLoginInput["role"],
                    mustChangePassword: v.mustChangePassword,
                    ...(info.hasLogin ? { isActive: active } : {}),
                  }),
                (r) => {
                  toast.success(r.message ?? "Saved");
                  setOpen(false);
                },
              )
            }
          >
            <LoginFields
              idPrefix="l"
              values={v}
              onChange={set}
              errors={s.errors}
              roleOptions={info.roleOptions}
              keepRoleLabel={info.role === "KEEP" ? "Keep their current roles" : undefined}
              passwordLabel={info.hasLogin ? "New password" : "Password"}
              passwordHint={info.hasLogin ? "Optional. At least 8 characters with a letter and a number. Signs them out of other devices." : "At least 8 characters with a letter and a number."}
              emailHint={
                info.phone || (!info.hasLogin && info.employeeMobile)
                  ? `They can also sign in with their mobile, ${info.phone ?? info.employeeMobile}.`
                  : "They sign in with this email."
              }
              roleDisabled={roleLocked}
              roleDisabledHint="You can't change your own role. Ask another MD."
              showMustChange={!info.isSelf && (!info.hasLogin || !!v.loginPassword)}
            />
            {info.roleNote && v.loginRole === "KEEP" && <p className="text-xs text-fg-muted">{info.roleNote}</p>}
            {info.hasLogin && !info.isSelf && (
              <Checkbox label="Allow sign-in" checked={active} onChange={(e) => setActive(e.target.checked)} />
            )}
          </FormSheet>
        )
      }
    >
      <Facts>
        <Fact label="Status">
          <span className="inline-flex items-center gap-1.5">
            <KeyRound className="size-3.5 text-fg-muted" aria-hidden />
            {status}
          </span>
        </Fact>
        <Fact label="Role">{info.hasLogin ? roleText(info) : null}</Fact>
        <Fact label="Login email">{info.hasLogin ? info.email || null : null}</Fact>
        <Fact label="Mobile sign-in">{info.hasLogin && info.phone ? <span className="tnum">{info.phone}</span> : null}</Fact>
        <Fact label="Last sign-in">{info.lastLoginAt ? formatDate(info.lastLoginAt) : null}</Fact>
        {info.hasLogin && info.mustChangePassword && <Fact label="Password">They&apos;ll choose a new one at next sign-in</Fact>}
      </Facts>
      {!info.canManage && <p className="px-4 pb-4 text-xs text-fg-muted">Only the MD can change the login of an MD or HR Admin.</p>}
    </Section>
  );
}
