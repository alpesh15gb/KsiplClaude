"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Checkbox } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import {
  basicsSchema,
  jobSchema,
  statutorySchema,
  issuesToFieldErrors,
  LABELS,
  WORK_MODES,
  ACCOUNT_TYPES,
  GENDERS,
  type ActionResult,
  type CreateEmployeeInput,
} from "@/lib/services/employee-schemas";
import type { EmployeeMasters } from "@/lib/services/employees";
import { EmployeePicker, type PickerOption } from "./employee-picker";
import { LoginFields, type LoginRoleOption, type LoginValues } from "./login-fields";

import type { EmployeeLoginInput } from "@/lib/services/access";

export type NewLoginInput = EmployeeLoginInput;

type Values = {
  fullName: string; preferredName: string; mobile: string; workEmail: string; gender: string; dateOfBirth: string; dateOfJoining: string;
  legalEntityId: string; branchId: string; departmentId: string; designationId: string; gradeId: string; employmentTypeId: string;
  reportingManagerId: string; workMode: string; code: string; codeEdited: boolean; biometricCode: string;
  pan: string; aadhaarLast4: string; uan: string; esicIp: string; pfApplicable: boolean; esiApplicable: boolean; ptApplicable: boolean;
  bankHolderName: string; bankAccountNumber: string; bankAccountConfirm: string; ifsc: string; bankName: string; accountType: string;
};

const STEP_FIELDS: (keyof Values)[][] = [
  ["fullName", "preferredName", "mobile", "workEmail", "gender", "dateOfBirth", "dateOfJoining"],
  ["legalEntityId", "branchId", "departmentId", "designationId", "gradeId", "employmentTypeId", "reportingManagerId", "workMode", "code", "biometricCode"],
  ["pan", "aadhaarLast4", "uan", "esicIp", "pfApplicable", "esiApplicable", "ptApplicable", "bankHolderName", "bankAccountNumber", "bankAccountConfirm", "ifsc", "bankName", "accountType"],
];
const LOGIN_FIELDS = ["loginEmail", "loginPassword", "loginRole"];
const SCHEMAS = [basicsSchema, jobSchema, statutorySchema];

export function AddEmployeeForm({
  masters,
  managers,
  suggestedCode,
  suggestedBiometric,
  today,
  createAction,
  loginRoles,
}: {
  masters: EmployeeMasters;
  managers: PickerOption[];
  suggestedCode: string;
  suggestedBiometric: string;
  today: string;
  createAction: (
    input: CreateEmployeeInput,
    login?: NewLoginInput | null,
  ) => Promise<ActionResult<{ id: string; code: string; loginMessage?: string; loginError?: string }>>;
  /** Roles the signed-in person can give. Missing when they can't manage logins: no Login step then. */
  loginRoles?: LoginRoleOption[];
}) {
  const STEPS = loginRoles ? ["Basics", "Job", "Statutory & bank", "Login"] : ["Basics", "Job", "Statutory & bank"];
  const last = STEPS.length - 1;
  const router = useRouter();
  const defaultEntity = masters.legalEntities.find((l) => l.isDefault) ?? masters.legalEntities[0];
  const [step, setStep] = React.useState(0);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const [v, setV] = React.useState<Values>({
    fullName: "", preferredName: "", mobile: "", workEmail: "", gender: "", dateOfBirth: "", dateOfJoining: today,
    legalEntityId: defaultEntity?.id ?? "", branchId: "", departmentId: "", designationId: "", gradeId: "", employmentTypeId: "",
    reportingManagerId: "", workMode: "OFFICE", code: suggestedCode, codeEdited: false, biometricCode: suggestedBiometric,
    pan: "", aadhaarLast4: "", uan: "", esicIp: "", pfApplicable: true, esiApplicable: false, ptApplicable: true,
    bankHolderName: "", bankAccountNumber: "", bankAccountConfirm: "", ifsc: "", bankName: "", accountType: "SAVINGS",
  });
  const [giveLogin, setGiveLogin] = React.useState(true);
  const [login, setLogin] = React.useState<LoginValues>({ loginEmail: "", loginPassword: "", loginRole: "EMPLOYEE", mustChangePassword: true });
  const [loginEmailEdited, setLoginEmailEdited] = React.useState(false);
  const setLoginField = <K extends keyof LoginValues>(k: K, val: LoginValues[K]) => {
    setLogin((s) => ({ ...s, [k]: val }));
    if (k === "loginEmail") setLoginEmailEdited(true);
    if (errors[k]) setErrors((e) => ({ ...e, [k]: "" }));
  };
  const topRef = React.useRef<HTMLDivElement>(null);

  const set = <K extends keyof Values>(k: K, val: Values[K]) => {
    setV((s) => ({ ...s, [k]: val }));
    if (errors[k as string]) setErrors((e) => ({ ...e, [k as string]: "" }));
  };

  const branches = masters.branches.filter((b) => b.legalEntityId === v.legalEntityId);
  const branch = masters.branches.find((b) => b.id === v.branchId);
  const etype = masters.employmentTypes.find((t) => t.id === v.employmentTypeId);

  const text = (k: keyof Values, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => ({
    id: `f-${k}`,
    value: String(v[k] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value as never),
    "aria-invalid": errors[k] ? true : undefined,
    ...props,
  });

  const goTo = (n: number) => {
    // The login email starts as the work email until it's typed over.
    if (n === 3 && !loginEmailEdited) setLogin((s) => ({ ...s, loginEmail: v.workEmail.trim() }));
    setStep(n);
    setFormError(null);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const validateStep = (n: number) => {
    if (n >= SCHEMAS.length) return true;
    const r = SCHEMAS[n].safeParse(v);
    if (r.success) return true;
    setErrors(issuesToFieldErrors(r.error.issues));
    setFormError("Some details need fixing. Check the highlighted fields.");
    return false;
  };

  const next = () => {
    if (validateStep(step)) goTo(step + 1);
  };

  const submit = (status: "DRAFT" | "ACTIVE") => {
    if (!validateStep(2)) {
      goTo(2);
      return;
    }
    const withLogin = !!loginRoles && giveLogin;
    if (withLogin && !login.loginPassword.trim()) {
      setErrors((e) => ({ ...e, loginPassword: "Set a password for their first sign-in." }));
      setFormError("Some details need fixing. Check the highlighted fields.");
      return;
    }
    startTransition(async () => {
      const r = await createAction(
        { ...v, gender: v.gender as CreateEmployeeInput["gender"], workMode: v.workMode as "OFFICE", accountType: v.accountType as "SAVINGS", status },
        withLogin ? { email: login.loginEmail, password: login.loginPassword, role: login.loginRole as EmployeeLoginInput["role"], mustChangePassword: login.mustChangePassword } : null,
      );
      if (r.ok) {
        toast.success(status === "ACTIVE" ? `${v.fullName} added as ${r.data?.code}` : `${v.fullName} saved as a draft (${r.data?.code})`);
        if (r.data?.loginMessage) toast.success(r.data.loginMessage);
        if (r.data?.loginError) toast.error(`The login wasn't created: ${r.data.loginError} You can add it from Edit.`);
        router.push(`/people/${r.data!.id}`);
        return;
      }
      setFormError(r.error);
      const fe = r.fieldErrors ?? {};
      setErrors(fe);
      const firstStep = LOGIN_FIELDS.some((f) => fe[f]) ? 3 : STEP_FIELDS.findIndex((fields) => fields.some((f) => fe[f]));
      if (firstStep >= 0 && firstStep !== step) goTo(firstStep);
    });
  };

  return (
    <div ref={topRef} className="mx-auto max-w-3xl scroll-mt-20">
      {/* Stepper */}
      <ol className="mb-4 flex items-center gap-2" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label} className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              disabled={i > step}
              onClick={() => i < step && goTo(i)}
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
                i < step && "bg-primary text-white",
                i === step && "bg-primary-soft text-primary ring-2 ring-primary",
                i > step && "bg-subtle text-fg-muted",
              )}
              aria-current={i === step ? "step" : undefined}
              aria-label={`Step ${i + 1}: ${label}`}
            >
              {i < step ? <Check className="size-4" /> : i + 1}
            </button>
            <span className={cn("truncate text-sm", i === step ? "font-medium" : "text-fg-muted", i !== step && "hidden sm:inline")}>{label}</span>
            {i < STEPS.length - 1 && <span className="h-px flex-1 bg-border" aria-hidden />}
          </li>
        ))}
      </ol>

      <div className="rounded-[10px] border border-border bg-surface shadow-card p-4 sm:p-6">
        <h2 className="mb-1 text-base font-semibold">
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </h2>
        <p className="mb-5 text-sm text-fg-muted">
          {step === 0 && "Who is joining and when. Everything else can be filled in later by HR or by the employee."}
          {step === 1 && "Where they work and who they report to."}
          {step === 2 && "Optional now, needed before their first payroll. PAN and bank numbers are stored encrypted."}
          {step === 3 && "How they sign in to the app and on their phone. Share the password with them yourself."}
        </p>

        {formError && (
          <div role="alert" className="mb-4 rounded-[6px] bg-danger-soft px-3 py-2 text-sm text-danger">
            {formError}
          </div>
        )}

        {step === 0 && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Full name (as per PAN)" htmlFor="f-fullName" required error={errors.fullName} className="sm:col-span-2">
              <Input {...text("fullName", { autoComplete: "off", autoFocus: true })} />
            </Field>
            <Field label="Preferred name" htmlFor="f-preferredName" hint="What colleagues call them, e.g. Priya" error={errors.preferredName}>
              <Input {...text("preferredName")} />
            </Field>
            <Field label="Mobile" htmlFor="f-mobile" required hint="10 digits. Used for sign-in with OTP" error={errors.mobile}>
              <Input {...text("mobile", { inputMode: "numeric", maxLength: 10, autoComplete: "off" })} onChange={(e) => set("mobile", e.target.value.replace(/\D/g, ""))} />
            </Field>
            <Field label="Work email" htmlFor="f-workEmail" error={errors.workEmail}>
              <Input {...text("workEmail", { type: "email", inputMode: "email", autoComplete: "off" })} />
            </Field>
            <Field label="Gender" htmlFor="f-gender" error={errors.gender}>
              <Select id="f-gender" value={v.gender} onChange={(e) => set("gender", e.target.value)}>
                <option value="">Not specified</option>
                {GENDERS.map((g) => (
                  <option key={g} value={g}>
                    {LABELS.gender[g]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date of birth" htmlFor="f-dateOfBirth" error={errors.dateOfBirth}>
              <Input {...text("dateOfBirth", { type: "date", max: today })} />
            </Field>
            <Field label="Date of joining" htmlFor="f-dateOfJoining" required error={errors.dateOfJoining}>
              <Input {...text("dateOfJoining", { type: "date" })} />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {masters.legalEntities.length > 1 && (
              <Field label="Legal entity" htmlFor="f-legalEntityId" required error={errors.legalEntityId} className="sm:col-span-2">
                <Select
                  id="f-legalEntityId"
                  value={v.legalEntityId}
                  onChange={(e) => {
                    const le = e.target.value;
                    setV((s) => ({ ...s, legalEntityId: le, branchId: masters.branches.find((b) => b.id === s.branchId)?.legalEntityId === le ? s.branchId : "" }));
                  }}
                >
                  {masters.legalEntities.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.tradeName ?? l.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Branch or site" htmlFor="f-branchId" required error={errors.branchId}>
              <Select
                id="f-branchId"
                value={v.branchId}
                onChange={(e) => {
                  const b = masters.branches.find((x) => x.id === e.target.value);
                  setV((s) => ({ ...s, branchId: e.target.value, ptApplicable: b ? b.statePT : s.ptApplicable }));
                  setErrors((er) => ({ ...er, branchId: "" }));
                }}
              >
                <option value="">Choose…</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Department" htmlFor="f-departmentId" required error={errors.departmentId}>
              <Select id="f-departmentId" value={v.departmentId} onChange={(e) => set("departmentId", e.target.value)}>
                <option value="">Choose…</option>
                {masters.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Designation" htmlFor="f-designationId" required error={errors.designationId}>
              <Select
                id="f-designationId"
                value={v.designationId}
                onChange={(e) => {
                  const d = masters.designations.find((x) => x.id === e.target.value);
                  setV((s) => ({ ...s, designationId: e.target.value, gradeId: d?.defaultGradeId ?? s.gradeId }));
                  setErrors((er) => ({ ...er, designationId: "" }));
                }}
              >
                <option value="">Choose…</option>
                {masters.designations.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Grade" htmlFor="f-gradeId" hint="Filled from the designation; change if needed" error={errors.gradeId}>
              <Select id="f-gradeId" value={v.gradeId} onChange={(e) => set("gradeId", e.target.value)}>
                <option value="">No grade</option>
                {masters.grades.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Employment type"
              htmlFor="f-employmentTypeId"
              required
              error={errors.employmentTypeId}
              hint={etype ? `${etype.defaultProbationMonths ? `${etype.defaultProbationMonths} months probation · ` : ""}${etype.noticeDays} days notice` : undefined}
            >
              <Select
                id="f-employmentTypeId"
                value={v.employmentTypeId}
                onChange={(e) => {
                  const t = masters.employmentTypes.find((x) => x.id === e.target.value);
                  setV((s) => ({ ...s, employmentTypeId: e.target.value, pfApplicable: t ? t.pfDefault : s.pfApplicable, esiApplicable: t ? t.esiDefault && s.esiApplicable : s.esiApplicable }));
                  setErrors((er) => ({ ...er, employmentTypeId: "" }));
                }}
              >
                <option value="">Choose…</option>
                {masters.employmentTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Work mode" htmlFor="f-workMode" error={errors.workMode}>
              <Select id="f-workMode" value={v.workMode} onChange={(e) => set("workMode", e.target.value)}>
                {WORK_MODES.map((m) => (
                  <option key={m} value={m}>
                    {LABELS.workMode[m]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Reporting manager"
              htmlFor="f-reportingManagerId"
              hint="Leave empty only for the top person (usually the MD)"
              error={errors.reportingManagerId}
              className="sm:col-span-2"
            >
              <EmployeePicker id="f-reportingManagerId" options={managers} value={v.reportingManagerId} onChange={(x) => set("reportingManagerId", x)} invalid={!!errors.reportingManagerId} noneLabel="No manager (top of the organisation)" />
            </Field>
            <Field label="Employee ID" htmlFor="f-code" required hint={v.codeEdited ? "Typed by you. Employee IDs are never reused." : "Next number from your company prefix. You can change it."} error={errors.code}>
              <Input
                {...text("code", { autoComplete: "off" })}
                onChange={(e) => setV((s) => ({ ...s, code: e.target.value.toUpperCase(), codeEdited: e.target.value.toUpperCase() !== suggestedCode }))}
              />
            </Field>
            <Field label="Machine ID" htmlFor="f-biometricCode" hint="The user ID on the biometric machine. Can differ from the Employee ID. Must be unique." error={errors.biometricCode}>
              <Input {...text("biometricCode", { autoComplete: "off" })} />
            </Field>
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-6">
            <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <legend className="mb-3 text-sm font-semibold">Statutory IDs</legend>
              <Field label="PAN" htmlFor="f-pan" hint="Like ABCDE1234F. Stored encrypted." error={errors.pan}>
                <Input {...text("pan", { autoComplete: "off", maxLength: 10 })} onChange={(e) => set("pan", e.target.value.toUpperCase().replace(/\s/g, ""))} />
              </Field>
              <Field label="Aadhaar (last 4 digits only)" htmlFor="f-aadhaarLast4" hint="We never store the full Aadhaar number, only the last 4 digits." error={errors.aadhaarLast4}>
                <Input {...text("aadhaarLast4", { inputMode: "numeric", maxLength: 4, autoComplete: "off" })} onChange={(e) => set("aadhaarLast4", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="UAN" htmlFor="f-uan" hint="12 digits, if they had PF before" error={errors.uan}>
                <Input {...text("uan", { inputMode: "numeric", maxLength: 12, autoComplete: "off" })} onChange={(e) => set("uan", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="ESIC IP number" htmlFor="f-esicIp" hint="10 digits, if covered by ESI" error={errors.esicIp}>
                <Input {...text("esicIp", { inputMode: "numeric", maxLength: 17, autoComplete: "off" })} onChange={(e) => set("esicIp", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <div className="flex flex-col gap-1 sm:col-span-2">
                <div className="flex flex-wrap gap-x-6">
                  <Checkbox label="PF applicable" checked={v.pfApplicable} onChange={(e) => set("pfApplicable", e.target.checked)} />
                  <Checkbox label="ESI applicable" checked={v.esiApplicable} onChange={(e) => set("esiApplicable", e.target.checked)} />
                  <Checkbox label="PT applicable" checked={v.ptApplicable} onChange={(e) => set("ptApplicable", e.target.checked)} />
                </div>
                <p className="flex items-start gap-1.5 text-xs text-fg-muted">
                  <Info className="mt-px size-3.5 shrink-0" aria-hidden />
                  {branch
                    ? branch.statePT
                      ? `Professional Tax follows the branch's state: ${branch.stateName}.`
                      : `${branch.stateName} doesn't levy Professional Tax, so PT usually stays off.`
                    : "Professional Tax follows the state of the branch you chose in step 2."}
                </p>
              </div>
            </fieldset>

            <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <legend className="mb-3 text-sm font-semibold">Salary bank account</legend>
              <Field label="Account holder name" htmlFor="f-bankHolderName" error={errors.bankHolderName} className="sm:col-span-2">
                <Input {...text("bankHolderName", { autoComplete: "off" })} placeholder={v.fullName} />
              </Field>
              <Field label="Account number" htmlFor="f-bankAccountNumber" error={errors.bankAccountNumber}>
                <Input {...text("bankAccountNumber", { inputMode: "numeric", maxLength: 18, autoComplete: "off" })} onChange={(e) => set("bankAccountNumber", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="Re-enter account number" htmlFor="f-bankAccountConfirm" error={errors.bankAccountConfirm}>
                <Input
                  {...text("bankAccountConfirm", { inputMode: "numeric", maxLength: 18, autoComplete: "off" })}
                  onChange={(e) => set("bankAccountConfirm", e.target.value.replace(/\D/g, ""))}
                  onPaste={(e) => e.preventDefault()}
                />
              </Field>
              <Field label="IFSC" htmlFor="f-ifsc" hint="11 characters, printed on the cheque book" error={errors.ifsc}>
                <Input {...text("ifsc", { autoComplete: "off", maxLength: 11 })} onChange={(e) => set("ifsc", e.target.value.toUpperCase().replace(/\s/g, ""))} />
              </Field>
              <Field label="Bank name" htmlFor="f-bankName" error={errors.bankName}>
                <Input {...text("bankName")} />
              </Field>
              <Field label="Account type" htmlFor="f-accountType" error={errors.accountType}>
                <Select id="f-accountType" value={v.accountType} onChange={(e) => set("accountType", e.target.value)}>
                  {ACCOUNT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {LABELS.accountType[t]}
                    </option>
                  ))}
                </Select>
              </Field>
            </fieldset>
          </div>
        )}

        {step === 3 && loginRoles && (
          <div className="flex flex-col gap-4">
            <Checkbox label="Give them a login now" checked={giveLogin} onChange={(e) => setGiveLogin(e.target.checked)} />
            {giveLogin ? (
              <LoginFields
                idPrefix="f-login"
                values={login}
                onChange={setLoginField}
                errors={errors}
                roleOptions={loginRoles}
                passwordLabel="Password"
                passwordHint="At least 8 characters with a letter and a number."
                emailHint={v.mobile ? `Leave empty and they sign in with their mobile, ${v.mobile}.` : "They sign in with this email."}
              />
            ) : (
              <p className="text-sm text-fg-muted">You can give them a login later from Edit on their profile.</p>
            )}
          </div>
        )}
      </div>

      {/* Sticky action bar: above the phone tab bar, inline on desktop */}
      <div className="sticky bottom-16 z-20 -mx-4 mt-4 flex gap-2 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur lg:static lg:mx-0 lg:justify-end lg:border-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none">
        {step > 0 ? (
          <Button type="button" variant="secondary" onClick={() => goTo(step - 1)} disabled={pending}>
            <ChevronLeft /> Back
          </Button>
        ) : (
          <Button type="button" variant="secondary" onClick={() => router.push("/people")}>
            Cancel
          </Button>
        )}
        <div className="flex-1 lg:hidden" />
        {step < last ? (
          <Button type="button" onClick={next} className="flex-1 lg:flex-none">
            Next: {STEPS[step + 1]}
          </Button>
        ) : (
          <>
            <Button type="button" variant="secondary" onClick={() => submit("DRAFT")} disabled={pending}>
              Save as draft
            </Button>
            <Button type="button" onClick={() => submit("ACTIVE")} disabled={pending} className="flex-1 lg:flex-none">
              {pending ? "Saving…" : "Save as active"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
