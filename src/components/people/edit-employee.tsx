"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Pencil, Plus, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Checkbox, Textarea } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import type { EmployeeEditData } from "@/lib/services/employees";
import type { AttendanceInfo, EsiCoverageRow } from "@/lib/services/employee-attendance";
import { MACHINE_ID_HINT } from "@/lib/attendance/labels";
import { AttendanceCard, EsiCoveragePanel } from "./attendance-card";
import {
  LABELS,
  GENDERS,
  MARITAL,
  WORK_MODES,
  ACCOUNT_TYPES,
  PAYMENT_MODES,
  PROBATION,
  JOB_CHANGE_TYPES,
  PF_OPTIONS,
  PF_OPTION_LABELS,
  type ActionResult,
} from "@/lib/services/employee-schemas";
import { BLOOD_GROUPS, stateName } from "@/lib/constants/india";
import { formatDate } from "@/lib/utils";
import { Section, Facts, Fact, formatAddress, YesNo, EmployeeStatusPill } from "./people-ui";
import { useSave, FormSheet, AddressFields, EmergencyContactsFields, type ContactRow } from "./form-kit";
import { EmployeePicker } from "./employee-picker";
import { LoginCard, type SaveLoginAction } from "./login-card";
import type { EmployeeLoginInfo } from "@/lib/services/access";

type Act = (id: string, input: unknown) => Promise<ActionResult<unknown>>;
export type EditActions = {
  updatePersonal: Act;
  updateContact: Act;
  updateStatutory: Act;
  addBankAccount: Act;
  updateEmergency: Act;
  updateEmployment: Act;
  changeJob: Act;
  activate: (id: string) => Promise<ActionResult<unknown>>;
  notice: Act;
  exit: Act;
  updateAttendance: Act;
  recordEsi: Act;
};

const editBtn = (label: string) => (
  <Button variant="tertiary" size="sm" aria-label={label}>
    <Pencil /> Edit
  </Button>
);

const d = (s: string) => (s ? formatDate(s) : null);

export function EditEmployee({
  data,
  actions,
  attendance,
  esi,
  login,
  saveLogin,
}: {
  data: EmployeeEditData;
  actions: EditActions;
  /** Present only for people who can manage logins (MD, HR Admin). */
  login?: EmployeeLoginInfo | null;
  saveLogin?: SaveLoginAction;
  attendance: AttendanceInfo | null;
  esi: { rows: EsiCoverageRow[]; currentPeriod: string; nextPeriod: string };
}) {
  const exited = data.status === "EXITED";
  return (
    <div className="flex flex-col gap-4">
      {exited && (
        <div className="flex items-start gap-2 rounded-[10px] border border-border bg-subtle p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span>
            {data.fullName} exited on {d(data.dateOfExit ?? "") ?? "—"}. Their record is read-only.
          </span>
        </div>
      )}
      <StatusCard data={data} actions={actions} />
      {login && saveLogin && <LoginCard info={login} name={data.fullName} action={saveLogin} />}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <JobCard data={data} actions={actions} disabled={exited} />
        <EmploymentCard data={data} actions={actions} disabled={exited} />
        <PersonalCard data={data} actions={actions} disabled={exited} />
        <ContactCard data={data} actions={actions} disabled={exited} />
        {attendance && <AttendanceCard employeeId={data.id} a={attendance} action={actions.updateAttendance} disabled={exited} />}
        <StatutoryCard data={data} actions={actions} disabled={exited} />
        <EsiCoveragePanel employeeId={data.id} esi={esi} action={actions.recordEsi} disabled={exited} />
        <BankCard data={data} actions={actions} disabled={exited} />
        <EmergencyCard data={data} actions={actions} disabled={exited} />
      </div>
    </div>
  );
}

type CardProps = { data: EmployeeEditData; actions: EditActions; disabled?: boolean };

// ─── Personal ──────────────────────────────────────────────────────────────

function PersonalCard({ data, actions, disabled }: CardProps) {
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(data.personal);
  const s = useSave();
  const set = (k: keyof typeof v, x: string) => {
    setV((o) => ({ ...o, [k]: x }));
    s.clear(k);
  };
  const p = data.personal;
  return (
    <Section
      title="Personal"
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(data.personal);
                s.reset();
              }
            }}
            trigger={editBtn("Edit personal details")}
            title="Edit personal details"
            formId="f-personal"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() => s.run(() => actions.updatePersonal(data.id, v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
          >
            <Field label="Full name (as per PAN)" htmlFor="p-fullName" required error={s.errors.fullName}>
              <Input id="p-fullName" value={v.fullName} onChange={(e) => set("fullName", e.target.value)} />
            </Field>
            <Field label="Preferred name" htmlFor="p-pref" error={s.errors.preferredName}>
              <Input id="p-pref" value={v.preferredName} onChange={(e) => set("preferredName", e.target.value)} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Date of birth" htmlFor="p-dob" error={s.errors.dateOfBirth}>
                <Input id="p-dob" type="date" value={v.dateOfBirth} onChange={(e) => set("dateOfBirth", e.target.value)} />
              </Field>
              <Field label="Gender" htmlFor="p-gender" error={s.errors.gender}>
                <Select id="p-gender" value={v.gender} onChange={(e) => set("gender", e.target.value)}>
                  <option value="">Not specified</option>
                  {GENDERS.map((g) => (
                    <option key={g} value={g}>
                      {LABELS.gender[g]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Marital status" htmlFor="p-marital" error={s.errors.maritalStatus}>
                <Select id="p-marital" value={v.maritalStatus} onChange={(e) => set("maritalStatus", e.target.value)}>
                  <option value="">Not specified</option>
                  {MARITAL.map((g) => (
                    <option key={g} value={g}>
                      {LABELS.marital[g]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Blood group" htmlFor="p-blood" error={s.errors.bloodGroup}>
                <Select id="p-blood" value={v.bloodGroup} onChange={(e) => set("bloodGroup", e.target.value)}>
                  <option value="">Not specified</option>
                  {BLOOD_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Nationality" htmlFor="p-nat" error={s.errors.nationality}>
                <Input id="p-nat" value={v.nationality} onChange={(e) => set("nationality", e.target.value)} />
              </Field>
              <Field label="Disability category" htmlFor="p-dis" hint="Leave empty if not applicable" error={s.errors.disabilityCategory}>
                <Input id="p-dis" value={v.disabilityCategory} onChange={(e) => set("disabilityCategory", e.target.value)} />
              </Field>
            </div>
            <Field label="Father's or spouse's name" htmlFor="p-fs" hint="Needed for PF registration" error={s.errors.fatherOrSpouseName}>
              <Input id="p-fs" value={v.fatherOrSpouseName} onChange={(e) => set("fatherOrSpouseName", e.target.value)} />
            </Field>
          </FormSheet>
        )
      }
    >
      <Facts>
        <Fact label="Full name">{p.fullName}</Fact>
        <Fact label="Preferred name">{p.preferredName}</Fact>
        <Fact label="Date of birth">{d(p.dateOfBirth)}</Fact>
        <Fact label="Gender">{p.gender && LABELS.gender[p.gender]}</Fact>
        <Fact label="Marital status">{p.maritalStatus && LABELS.marital[p.maritalStatus]}</Fact>
        <Fact label="Blood group">{p.bloodGroup}</Fact>
        <Fact label="Father's or spouse's name">{p.fatherOrSpouseName}</Fact>
      </Facts>
    </Section>
  );
}

// ─── Contact & address ─────────────────────────────────────────────────────

function ContactCard({ data, actions, disabled }: CardProps) {
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(data.contact);
  const [same, setSame] = React.useState(false);
  const s = useSave();
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => {
    setV((o) => ({ ...o, [k]: x }));
    s.clear(k as string);
  };
  const c = data.contact;
  return (
    <Section
      title="Contact and address"
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(data.contact);
                setSame(false);
                s.reset();
              }
            }}
            trigger={editBtn("Edit contact details")}
            title="Edit contact and address"
            formId="f-contact"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() =>
              s.run(() => actions.updateContact(data.id, same ? { ...v, permanentAddress: v.currentAddress } : v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))
            }
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Mobile" htmlFor="c-mobile" required hint="Used for sign-in with OTP" error={s.errors.mobile}>
                <Input id="c-mobile" inputMode="numeric" maxLength={10} value={v.mobile} onChange={(e) => set("mobile", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="Alternate mobile" htmlFor="c-alt" error={s.errors.altMobile}>
                <Input id="c-alt" inputMode="numeric" maxLength={10} value={v.altMobile} onChange={(e) => set("altMobile", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="Work email" htmlFor="c-work" error={s.errors.workEmail}>
                <Input id="c-work" type="email" value={v.workEmail} onChange={(e) => set("workEmail", e.target.value)} />
              </Field>
              <Field label="Personal email" htmlFor="c-personal" error={s.errors.personalEmail}>
                <Input id="c-personal" type="email" value={v.personalEmail} onChange={(e) => set("personalEmail", e.target.value)} />
              </Field>
            </div>
            <Checkbox label="Send updates on WhatsApp" checked={v.whatsappOptIn} onChange={(e) => set("whatsappOptIn", e.target.checked)} />
            <h3 className="pt-2 text-sm font-semibold">Current address</h3>
            <AddressFields prefix="currentAddress" value={v.currentAddress} onChange={(a) => set("currentAddress", a)} errors={s.errors} />
            <h3 className="pt-2 text-sm font-semibold">Permanent address</h3>
            <Checkbox label="Same as current address" checked={same} onChange={(e) => setSame(e.target.checked)} />
            {!same && <AddressFields prefix="permanentAddress" value={v.permanentAddress} onChange={(a) => set("permanentAddress", a)} errors={s.errors} />}
          </FormSheet>
        )
      }
    >
      <Facts>
        <Fact label="Mobile"><span className="tnum">{c.mobile}</span></Fact>
        <Fact label="Alternate mobile"><span className="tnum">{c.altMobile}</span></Fact>
        <Fact label="Work email">{c.workEmail}</Fact>
        <Fact label="Personal email">{c.personalEmail}</Fact>
        <Fact label="Current address" className="sm:col-span-2">{formatAddress(c.currentAddress as never)}</Fact>
        <Fact label="Permanent address" className="sm:col-span-2">{formatAddress(c.permanentAddress as never)}</Fact>
      </Facts>
    </Section>
  );
}

// ─── Job (effective-dated) ─────────────────────────────────────────────────

function JobCard({ data, actions, disabled }: CardProps) {
  const m = data.masters;
  const [open, setOpen] = React.useState(false);
  const init = { ...data.job, changeType: "TRANSFER" as string, effectiveFrom: data.today, reason: "" };
  const [v, setV] = React.useState(init);
  const s = useSave();
  const set = (k: keyof typeof v, x: string) => {
    setV((o) => ({ ...o, [k]: x }));
    s.clear(k);
  };
  const name = <T extends { id: string; name: string }>(list: T[], id: string) => list.find((x) => x.id === id)?.name ?? null;
  const mgr = (id: string) => data.managers.find((x) => x.id === id)?.name ?? null;
  const branches = m.branches.filter((b) => b.legalEntityId === v.legalEntityId);
  const oldBranch = m.branches.find((b) => b.id === data.job.branchId);
  const newBranch = m.branches.find((b) => b.id === v.branchId);
  const changed = (Object.keys(data.job) as (keyof typeof data.job)[]).filter((k) => data.job[k] !== v[k]);

  return (
    <Section
      title="Job"
      description="Changes are effective-dated and kept in job history."
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(init);
                s.reset();
              }
            }}
            trigger={
              <Button variant="tertiary" size="sm">
                <Repeat /> Change job
              </Button>
            }
            title="Change job"
            description="Transfer, promotion, manager change and more. Only today or past dates for now."
            formId="f-job"
            pending={s.pending}
            formError={s.formError}
            saveLabel="Record change"
            onSubmit={() => s.run(() => actions.changeJob(data.id, v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Type of change" htmlFor="j-type" required error={s.errors.changeType}>
                <Select id="j-type" value={v.changeType} onChange={(e) => set("changeType", e.target.value)}>
                  {JOB_CHANGE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {LABELS.changeType[t]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Effective from" htmlFor="j-eff" required hint={`After ${d(data.lastJobDate ?? "") ?? "the last change"}`} error={s.errors.effectiveFrom}>
                <Input id="j-eff" type="date" max={data.today} value={v.effectiveFrom} onChange={(e) => set("effectiveFrom", e.target.value)} />
              </Field>
            </div>
            {m.legalEntities.length > 1 && (
              <Field label="Legal entity" htmlFor="j-le" required error={s.errors.legalEntityId}>
                <Select
                  id="j-le"
                  value={v.legalEntityId}
                  onChange={(e) => {
                    const le = e.target.value;
                    setV((o) => ({ ...o, legalEntityId: le, branchId: m.branches.find((b) => b.id === o.branchId)?.legalEntityId === le ? o.branchId : "" }));
                  }}
                >
                  {m.legalEntities.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.tradeName ?? l.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Branch or site" htmlFor="j-branch" required error={s.errors.branchId}>
                <Select id="j-branch" value={v.branchId} onChange={(e) => set("branchId", e.target.value)}>
                  <option value="">Choose…</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Department" htmlFor="j-dept" required error={s.errors.departmentId}>
                <Select id="j-dept" value={v.departmentId} onChange={(e) => set("departmentId", e.target.value)}>
                  <option value="">Choose…</option>
                  {m.departments.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Designation" htmlFor="j-des" required error={s.errors.designationId}>
                <Select
                  id="j-des"
                  value={v.designationId}
                  onChange={(e) => {
                    const des = m.designations.find((x) => x.id === e.target.value);
                    setV((o) => ({ ...o, designationId: e.target.value, gradeId: des?.defaultGradeId ?? o.gradeId }));
                  }}
                >
                  <option value="">Choose…</option>
                  {m.designations.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Grade" htmlFor="j-grade" error={s.errors.gradeId}>
                <Select id="j-grade" value={v.gradeId} onChange={(e) => set("gradeId", e.target.value)}>
                  <option value="">No grade</option>
                  {m.grades.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Employment type" htmlFor="j-type2" required error={s.errors.employmentTypeId}>
                <Select id="j-type2" value={v.employmentTypeId} onChange={(e) => set("employmentTypeId", e.target.value)}>
                  <option value="">Choose…</option>
                  {m.employmentTypes.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Work mode" htmlFor="j-mode" error={s.errors.workMode}>
                <Select id="j-mode" value={v.workMode} onChange={(e) => set("workMode", e.target.value)}>
                  {WORK_MODES.map((x) => (
                    <option key={x} value={x}>
                      {LABELS.workMode[x]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Cost centre" htmlFor="j-cc" error={s.errors.costCentreId}>
                <Select id="j-cc" value={v.costCentreId} onChange={(e) => set("costCentreId", e.target.value)}>
                  <option value="">None</option>
                  {m.costCentres
                    .filter((c) => c.legalEntityId === v.legalEntityId)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.code} · {x.name}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
            <Field label="Reporting manager" htmlFor="j-mgr" error={s.errors.reportingManagerId}>
              <EmployeePicker id="j-mgr" options={data.managers} value={v.reportingManagerId} onChange={(x) => set("reportingManagerId", x)} invalid={!!s.errors.reportingManagerId} />
            </Field>
            <Field label="Dotted-line manager" htmlFor="j-dot" hint="Optional. Sees attendance, leave and tasks; no approvals unless a rule says so" error={s.errors.dottedLineManagerId}>
              <EmployeePicker id="j-dot" options={data.managers} value={v.dottedLineManagerId} onChange={(x) => set("dottedLineManagerId", x)} noneLabel="No dotted-line manager" />
            </Field>
            <Field label="Reason or note" htmlFor="j-reason" error={s.errors.reason}>
              <Textarea id="j-reason" value={v.reason} onChange={(e) => set("reason", e.target.value)} placeholder="e.g. Moving to the Thane site from January" maxLength={300} />
            </Field>
            {changed.length > 0 && (
              <div className="rounded-[6px] bg-primary-soft px-3 py-2 text-sm">
                <p className="font-medium text-primary">What changes from {d(v.effectiveFrom) ?? "the effective date"}</p>
                <ul className="mt-1 list-disc pl-5 text-fg">
                  {changed.includes("branchId") && <li>Branch: {oldBranch?.name ?? "—"} → {newBranch?.name ?? "—"}</li>}
                  {changed.includes("branchId") && oldBranch && newBranch && oldBranch.stateCode !== newBranch.stateCode && (
                    <li>PT, LWF and holidays follow {stateName(newBranch.stateCode)} instead of {stateName(oldBranch.stateCode)}</li>
                  )}
                  {changed.includes("departmentId") && <li>Department: {name(m.departments, data.job.departmentId) ?? "—"} → {name(m.departments, v.departmentId) ?? "—"}</li>}
                  {changed.includes("designationId") && <li>Designation: {name(m.designations, data.job.designationId) ?? "—"} → {name(m.designations, v.designationId) ?? "—"}</li>}
                  {changed.includes("gradeId") && <li>Grade: {name(m.grades, data.job.gradeId) ?? "—"} → {name(m.grades, v.gradeId) ?? "—"}</li>}
                  {changed.includes("employmentTypeId") && <li>Employment type: {name(m.employmentTypes, data.job.employmentTypeId) ?? "—"} → {name(m.employmentTypes, v.employmentTypeId) ?? "—"}</li>}
                  {changed.includes("reportingManagerId") && <li>Reports to: {mgr(data.job.reportingManagerId) ?? "No one"} → {mgr(v.reportingManagerId) ?? "No one"}</li>}
                  {changed.includes("dottedLineManagerId") && <li>Dotted line: {mgr(data.job.dottedLineManagerId) ?? "No one"} → {mgr(v.dottedLineManagerId) ?? "No one"}</li>}
                  {changed.includes("workMode") && <li>Work mode: {LABELS.workMode[data.job.workMode]} → {LABELS.workMode[v.workMode]}</li>}
                  {changed.includes("costCentreId") && <li>Cost centre changes</li>}
                  {changed.includes("legalEntityId") && <li>Legal entity changes (payroll moves to the new entity)</li>}
                </ul>
              </div>
            )}
          </FormSheet>
        )
      }
    >
      <Facts>
        <Fact label="Designation">{data.designation}</Fact>
        <Fact label="Department">{data.department}</Fact>
        <Fact label="Branch or site">{data.branch}</Fact>
        <Fact label="Employment type">{name(m.employmentTypes, data.job.employmentTypeId)}</Fact>
        <Fact label="Grade">{name(m.grades, data.job.gradeId)}</Fact>
        <Fact label="Work mode">{LABELS.workMode[data.job.workMode]}</Fact>
        <Fact label="Reporting manager">{mgr(data.job.reportingManagerId)}</Fact>
        <Fact label="Dotted-line manager">{mgr(data.job.dottedLineManagerId)}</Fact>
      </Facts>
    </Section>
  );
}

// ─── Employment details (not effective-dated) ──────────────────────────────

function EmploymentCard({ data, actions, disabled }: CardProps) {
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(data.employment);
  const s = useSave();
  const set = (k: keyof typeof v, x: string) => {
    setV((o) => ({ ...o, [k]: x }));
    s.clear(k);
  };
  const e = data.employment;
  return (
    <Section
      title="Employment details"
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(data.employment);
                s.reset();
              }
            }}
            trigger={editBtn("Edit employment details")}
            title="Edit employment details"
            formId="f-employment"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() => s.run(() => actions.updateEmployment(data.id, v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
          >
            <Field label="Employee ID" htmlFor="e-code" hint="Employee IDs never change or get reused">
              <Input id="e-code" value={data.code} disabled />
            </Field>
            <Field label="Machine ID" htmlFor="e-bio" hint={MACHINE_ID_HINT} error={s.errors.biometricCode}>
              <Input id="e-bio" value={v.biometricCode} onChange={(x) => set("biometricCode", x.target.value.replace(/\s/g, ""))} autoComplete="off" />
            </Field>
            {v.biometricCode.trim() !== e.biometricCode && (
              <Field
                label="New Machine ID applies from"
                htmlFor="e-bio-from"
                hint={e.biometricCode ? `Punches before this date stay with ${e.biometricCode}.` : "Punches from this date match this Machine ID."}
                error={s.errors.machineIdFrom}
              >
                <Input id="e-bio-from" type="date" max={data.today} value={v.machineIdFrom} onChange={(x) => set("machineIdFrom", x.target.value)} />
              </Field>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Date of joining" htmlFor="e-doj" required error={s.errors.dateOfJoining}>
                <Input id="e-doj" type="date" value={v.dateOfJoining} onChange={(x) => set("dateOfJoining", x.target.value)} />
              </Field>
              <Field label="Notice period (days)" htmlFor="e-notice" error={s.errors.noticeDays}>
                <Input id="e-notice" inputMode="numeric" maxLength={3} value={v.noticeDays} onChange={(x) => set("noticeDays", x.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="Probation" htmlFor="e-prob" error={s.errors.probationStatus}>
                <Select id="e-prob" value={v.probationStatus} onChange={(x) => set("probationStatus", x.target.value)}>
                  {PROBATION.map((p) => (
                    <option key={p} value={p}>
                      {LABELS.probation[p]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Confirmation due" htmlFor="e-due" error={s.errors.confirmationDueDate}>
                <Input id="e-due" type="date" value={v.confirmationDueDate} onChange={(x) => set("confirmationDueDate", x.target.value)} />
              </Field>
              <Field label="Confirmed on" htmlFor="e-conf" error={s.errors.confirmationDate}>
                <Input id="e-conf" type="date" value={v.confirmationDate} onChange={(x) => set("confirmationDate", x.target.value)} />
              </Field>
              <Field label="Contractor (if on contract)" htmlFor="e-contractor" error={s.errors.contractorName}>
                <Input id="e-contractor" value={v.contractorName} onChange={(x) => set("contractorName", x.target.value)} />
              </Field>
            </div>
          </FormSheet>
        )
      }
    >
      <Facts>
        <Fact label="Employee ID"><span className="tnum">{data.code}</span></Fact>
        <Fact label="Machine ID"><span className="tnum">{e.biometricCode}</span></Fact>
        <Fact label="Date of joining">{d(e.dateOfJoining)}</Fact>
        <Fact label="Probation">{LABELS.probation[e.probationStatus]}</Fact>
        <Fact label="Confirmation due">{d(e.confirmationDueDate)}</Fact>
        <Fact label="Confirmed on">{d(e.confirmationDate)}</Fact>
        <Fact label="Notice period">{e.noticeDays ? `${e.noticeDays} days` : null}</Fact>
        <Fact label="Contractor">{e.contractorName}</Fact>
      </Facts>
    </Section>
  );
}

// ─── Statutory ─────────────────────────────────────────────────────────────

function StatutoryCard({ data, actions, disabled }: CardProps) {
  const [open, setOpen] = React.useState(false);
  const init = { ...data.statutory, pan: "", clearPan: false };
  const [v, setV] = React.useState(init);
  const s = useSave();
  const set = <K extends keyof typeof v>(k: K, x: (typeof v)[K]) => {
    setV((o) => ({ ...o, [k]: x }));
    s.clear(k as string);
  };
  const st = data.statutory;
  return (
    <Section
      title="Statutory"
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(init);
                s.reset();
              }
            }}
            trigger={editBtn("Edit statutory details")}
            title="Edit statutory details"
            description="PAN is stored encrypted. Only the last 4 digits of Aadhaar are kept."
            formId="f-statutory"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() =>
              s.run(
                () =>
                  actions.updateStatutory(data.id, {
                    pan: v.pan,
                    clearPan: v.clearPan,
                    aadhaarLast4: v.aadhaarLast4,
                    uan: v.uan,
                    prevPfMemberId: v.prevPfMemberId,
                    pfMemberId: v.pfMemberId,
                    paymentMode: v.paymentMode,
                    esicIp: v.esicIp,
                    pfApplicable: v.pfApplicable,
                    esiApplicable: v.esiApplicable,
                    ptApplicable: v.ptApplicable,
                    vpfPercent: v.vpfMode === "PERCENT" ? v.vpfPercent : "",
                    vpfMode: v.vpfMode,
                    vpfAmount: v.vpfMode === "AMOUNT" ? v.vpfAmount : "",
                    pfOption: v.pfOption,
                    internationalWorker: v.internationalWorker,
                    epsMember: v.epsMember,
                    higherPension: v.epsMember && v.higherPension,
                  }),
                (r) => (toast.success(r.message ?? "Saved"), setOpen(false)),
              )
            }
          >
            <Field label="PAN" htmlFor="s-pan" hint={st.hasPan ? `Saved: ${st.panMasked}. Type a new PAN only to replace it.` : "Like ABCDE1234F"} error={s.errors.pan}>
              <Input id="s-pan" maxLength={10} autoComplete="off" value={v.pan} onChange={(e) => set("pan", e.target.value.toUpperCase().replace(/\s/g, ""))} placeholder={st.hasPan ? "Leave empty to keep the saved PAN" : ""} />
            </Field>
            {st.hasPan && !v.pan && <Checkbox label="Remove the saved PAN" checked={v.clearPan} onChange={(e) => set("clearPan", e.target.checked)} />}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Aadhaar (last 4 digits only)" htmlFor="s-aad" hint="We never store the full Aadhaar number" error={s.errors.aadhaarLast4}>
                <Input id="s-aad" inputMode="numeric" maxLength={4} value={v.aadhaarLast4} onChange={(e) => set("aadhaarLast4", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="UAN" htmlFor="s-uan" error={s.errors.uan}>
                <Input id="s-uan" inputMode="numeric" maxLength={12} value={v.uan} onChange={(e) => set("uan", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="ESIC IP number" htmlFor="s-esic" error={s.errors.esicIp}>
                <Input id="s-esic" inputMode="numeric" maxLength={17} value={v.esicIp} onChange={(e) => set("esicIp", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="PF member ID" htmlFor="s-pfm" hint="With this company, like TNMAS0012345000001234" error={s.errors.pfMemberId}>
                <Input id="s-pfm" value={v.pfMemberId} onChange={(e) => set("pfMemberId", e.target.value.toUpperCase())} />
              </Field>
              <Field label="Previous PF member ID" htmlFor="s-prev" error={s.errors.prevPfMemberId}>
                <Input id="s-prev" value={v.prevPfMemberId} onChange={(e) => set("prevPfMemberId", e.target.value)} />
              </Field>
              <Field label="Salary paid by" htmlFor="s-pay" hint="Cash and cheque people don't need a bank account for payroll" error={s.errors.paymentMode}>
                <Select id="s-pay" value={v.paymentMode} onChange={(e) => set("paymentMode", e.target.value as typeof v.paymentMode)}>
                  <option value="BANK_TRANSFER">Bank transfer</option>
                  <option value="CHEQUE">Cheque</option>
                  <option value="CASH">Cash</option>
                </Select>
              </Field>
            </div>
            <Field label="PF option" htmlFor="s-pfopt" error={s.errors.pfOption} hint="How PF is worked out for this person.">
              <Select id="s-pfopt" value={v.pfOption} onChange={(e) => set("pfOption", e.target.value as typeof v.pfOption)}>
                {PF_OPTIONS.map((o) => (
                  <option key={o} value={o}>
                    {PF_OPTION_LABELS[o]}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Voluntary PF (VPF)" htmlFor="s-vpfmode" error={s.errors.vpfMode}>
                <Select id="s-vpfmode" value={v.vpfMode} onChange={(e) => set("vpfMode", e.target.value as typeof v.vpfMode)}>
                  <option value="NONE">None</option>
                  <option value="PERCENT">Percent of PF wages</option>
                  <option value="AMOUNT">Fixed amount each month</option>
                </Select>
              </Field>
              {v.vpfMode === "PERCENT" && (
                <Field label="VPF (%)" htmlFor="s-vpf" required error={s.errors.vpfPercent}>
                  <Input id="s-vpf" inputMode="numeric" maxLength={3} value={v.vpfPercent} onChange={(e) => set("vpfPercent", e.target.value.replace(/\D/g, ""))} />
                </Field>
              )}
              {v.vpfMode === "AMOUNT" && (
                <Field label="VPF amount (₹ a month)" htmlFor="s-vpfamt" required error={s.errors.vpfAmount}>
                  <Input id="s-vpfamt" inputMode="decimal" value={v.vpfAmount} onChange={(e) => set("vpfAmount", e.target.value.replace(/[^\d.]/g, ""))} />
                </Field>
              )}
            </div>
            <div className="flex flex-col">
              <Checkbox label="International worker" checked={v.internationalWorker} onChange={(e) => set("internationalWorker", e.target.checked)} />
              <Checkbox label="EPS member (pension)" checked={v.epsMember} onChange={(e) => set("epsMember", e.target.checked)} />
              {v.epsMember && <Checkbox label="Opted for higher pension" checked={v.higherPension} onChange={(e) => set("higherPension", e.target.checked)} />}
              {s.errors.higherPension && <p className="text-xs text-danger">{s.errors.higherPension}</p>}
            </div>
            <div className="flex flex-wrap gap-x-6">
              <Checkbox label="PF applicable" checked={v.pfApplicable} onChange={(e) => set("pfApplicable", e.target.checked)} />
              <Checkbox label="ESI applicable" checked={v.esiApplicable} onChange={(e) => set("esiApplicable", e.target.checked)} />
              <Checkbox label="PT applicable" checked={v.ptApplicable} onChange={(e) => set("ptApplicable", e.target.checked)} />
            </div>
            {st.ptState && (
              <p className="text-xs text-fg-muted">
                {st.ptState.levies ? `Professional Tax follows the branch's state: ${st.ptState.name}.` : `${st.ptState.name} doesn't levy Professional Tax.`}
              </p>
            )}
          </FormSheet>
        )
      }
    >
      <Facts>
        <Fact label="PAN"><span className="tnum font-mono">{st.hasPan ? st.panMasked : null}</span></Fact>
        <Fact label="Aadhaar"><span className="tnum font-mono">{st.aadhaarLast4 ? `XXXX XXXX ${st.aadhaarLast4}` : null}</span></Fact>
        <Fact label="UAN"><span className="tnum">{st.uan}</span></Fact>
        <Fact label="ESIC IP number"><span className="tnum">{st.esicIp}</span></Fact>
        <Fact label="PF"><YesNo value={st.pfApplicable} /></Fact>
        <Fact label="PF option">{PF_OPTION_LABELS[st.pfOption]}</Fact>
        <Fact label="VPF">{st.vpfMode === "PERCENT" ? `${st.vpfPercent}% of PF wages` : st.vpfMode === "AMOUNT" ? `₹${Number(st.vpfAmount).toLocaleString("en-IN")} a month` : null}</Fact>
        <Fact label="Pension (EPS)">{st.epsMember ? (st.higherPension ? "Member, higher pension" : "Member") : "Not a member"}</Fact>
        {st.internationalWorker && <Fact label="International worker">Yes</Fact>}
        <Fact label="ESI"><YesNo value={st.esiApplicable} /></Fact>
        <Fact label={`PT${st.ptState ? ` (${st.ptState.name})` : ""}`}><YesNo value={st.ptApplicable} /></Fact>
      </Facts>
    </Section>
  );
}

// ─── Bank ──────────────────────────────────────────────────────────────────

function BankCard({ data, actions, disabled }: CardProps) {
  const [open, setOpen] = React.useState(false);
  const init = { holderName: data.fullName, accountNumber: "", accountConfirm: "", ifsc: "", bankName: "", branchName: "", accountType: "SAVINGS", paymentMode: "BANK_TRANSFER", effectiveFrom: data.today };
  const [v, setV] = React.useState(init);
  const s = useSave();
  const set = (k: keyof typeof v, x: string) => {
    setV((o) => ({ ...o, [k]: x }));
    s.clear(k);
  };
  if (!data.bank.canEdit) {
    return (
      <Section title="Bank">
        <p className="text-sm text-fg-muted">Your HR role doesn&apos;t include salary and bank details. An HR Admin with that access or Payroll can update them.</p>
      </Section>
    );
  }
  const b = data.bank.current;
  return (
    <Section
      title="Bank"
      description="A new account replaces the current one; the old account stays in history."
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(init);
                s.reset();
              }
            }}
            trigger={
              <Button variant="tertiary" size="sm">
                <Plus /> New account
              </Button>
            }
            title="Add salary bank account"
            description="Stored encrypted. Ask for a cancelled cheque or passbook page as proof."
            formId="f-bank"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() => s.run(() => actions.addBankAccount(data.id, v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
          >
            <Field label="Account holder name" htmlFor="b-holder" required error={s.errors.holderName}>
              <Input id="b-holder" value={v.holderName} onChange={(e) => set("holderName", e.target.value)} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Account number" htmlFor="b-acct" required error={s.errors.accountNumber}>
                <Input id="b-acct" inputMode="numeric" maxLength={18} autoComplete="off" value={v.accountNumber} onChange={(e) => set("accountNumber", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="Re-enter account number" htmlFor="b-acct2" required error={s.errors.accountConfirm}>
                <Input id="b-acct2" inputMode="numeric" maxLength={18} autoComplete="off" value={v.accountConfirm} onPaste={(e) => e.preventDefault()} onChange={(e) => set("accountConfirm", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="IFSC" htmlFor="b-ifsc" required error={s.errors.ifsc}>
                <Input id="b-ifsc" maxLength={11} autoComplete="off" value={v.ifsc} onChange={(e) => set("ifsc", e.target.value.toUpperCase().replace(/\s/g, ""))} />
              </Field>
              <Field label="Bank name" htmlFor="b-bank" error={s.errors.bankName}>
                <Input id="b-bank" value={v.bankName} onChange={(e) => set("bankName", e.target.value)} />
              </Field>
              <Field label="Bank branch" htmlFor="b-branch" error={s.errors.branchName}>
                <Input id="b-branch" value={v.branchName} onChange={(e) => set("branchName", e.target.value)} />
              </Field>
              <Field label="Account type" htmlFor="b-type" error={s.errors.accountType}>
                <Select id="b-type" value={v.accountType} onChange={(e) => set("accountType", e.target.value)}>
                  {ACCOUNT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {LABELS.accountType[t]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Paid by" htmlFor="b-mode" error={s.errors.paymentMode}>
                <Select id="b-mode" value={v.paymentMode} onChange={(e) => set("paymentMode", e.target.value)}>
                  {PAYMENT_MODES.map((t) => (
                    <option key={t} value={t}>
                      {LABELS.paymentMode[t]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Use from" htmlFor="b-eff" required error={s.errors.effectiveFrom}>
                <Input id="b-eff" type="date" value={v.effectiveFrom} onChange={(e) => set("effectiveFrom", e.target.value)} />
              </Field>
            </div>
          </FormSheet>
        )
      }
    >
      {b ? (
        <Facts>
          <Fact label="Account holder">{b.holderName}</Fact>
          <Fact label="Account number"><span className="tnum font-mono">{b.account}</span></Fact>
          <Fact label="IFSC"><span className="font-mono">{b.ifsc}</span></Fact>
          <Fact label="Bank">{b.bankName}</Fact>
          <Fact label="Account type">{LABELS.accountType[b.accountType]}</Fact>
          <Fact label="Paid by">{LABELS.paymentMode[b.paymentMode]}</Fact>
        </Facts>
      ) : (
        <p className="text-sm text-fg-muted">No bank account yet. Add one before the first payroll.</p>
      )}
    </Section>
  );
}

// ─── Emergency contacts ────────────────────────────────────────────────────

function EmergencyCard({ data, actions, disabled }: CardProps) {
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState<ContactRow[]>(data.emergencyContacts);
  const s = useSave();
  return (
    <Section
      title="Emergency contacts"
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(data.emergencyContacts);
                s.reset();
              }
            }}
            trigger={editBtn("Edit emergency contacts")}
            title="Emergency contacts"
            description="Up to 3 people."
            formId="f-emergency"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() => s.run(() => actions.updateEmergency(data.id, { contacts: v }), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
          >
            <EmergencyContactsFields value={v} onChange={setV} errors={s.errors} />
          </FormSheet>
        )
      }
    >
      {data.emergencyContacts.length === 0 ? (
        <p className="text-sm text-fg-muted">No emergency contact added yet.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {data.emergencyContacts.map((c, i) => (
            <li key={i} className="flex min-h-12 items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <span>
                <span className="font-medium">{c.name}</span> <span className="text-fg-muted">· {c.relationship}</span>
              </span>
              <span className="tnum">{c.mobile}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ─── Status ────────────────────────────────────────────────────────────────

function StatusCard({ data, actions }: CardProps) {
  const [noticeOpen, setNoticeOpen] = React.useState(false);
  const [exitOpen, setExitOpen] = React.useState(false);
  const notice = useSave();
  const exit = useSave();
  const [activateOpen, setActivateOpen] = React.useState(false);
  const [n, setN] = React.useState({ lastWorkingDay: data.today, exitReasonId: "", note: "" });
  const [x, setX] = React.useState({ dateOfExit: data.dateOfExit ?? data.today, exitReasonId: "", rehireEligible: true, note: "" });
  const st = data.status;
  const hasReports = data.directReports.length > 0;

  return (
    <Section
      title="Status"
      description={
        st === "DRAFT"
          ? "Drafts don't appear in the directory, attendance or payroll until activated."
          : st === "ON_NOTICE"
            ? `On notice. Last working day ${d(data.dateOfExit ?? "") ?? "not set"}.`
            : st === "EXITED"
              ? "Exited people drop off the directory, org chart and approvals."
              : undefined
      }
      action={<EmployeeStatusPill status={st} />}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {(st === "DRAFT" || st === "INVITED") && (
          <ConfirmDialog
            open={activateOpen}
            onOpenChange={setActivateOpen}
            trigger={<Button>Activate</Button>}
            title={`Activate ${data.fullName}?`}
            description="They'll appear in the directory, attendance and payroll from now on."
            confirmLabel="Activate"
            onConfirm={async () => {
              const r = await actions.activate(data.id);
              if (r.ok) {
                toast.success(r.message ?? "Activated");
                setActivateOpen(false);
              } else toast.error(r.error);
            }}
          />
        )}

        {st === "ACTIVE" && (
          <FormSheet
            open={noticeOpen}
            onOpenChange={(o) => {
              setNoticeOpen(o);
              if (o) notice.reset();
            }}
            trigger={<Button variant="secondary">Mark on notice</Button>}
            title={`Put ${data.fullName} on notice`}
            description="Use this once a resignation is accepted or a notice is served."
            formId="f-notice"
            pending={notice.pending}
            formError={notice.formError}
            saveLabel="Mark on notice"
            onSubmit={() => notice.run(() => actions.notice(data.id, n), (r) => (toast.success(r.message ?? "Saved"), setNoticeOpen(false)))}
          >
            <Field label="Last working day" htmlFor="n-lwd" required error={notice.errors.lastWorkingDay}>
              <Input id="n-lwd" type="date" value={n.lastWorkingDay} onChange={(e) => setN({ ...n, lastWorkingDay: e.target.value })} />
            </Field>
            <Field label="Reason" htmlFor="n-reason" error={notice.errors.exitReasonId}>
              <Select id="n-reason" value={n.exitReasonId} onChange={(e) => setN({ ...n, exitReasonId: e.target.value })}>
                <option value="">Choose (optional)…</option>
                {data.masters.exitReasons.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Note" htmlFor="n-note" error={notice.errors.note}>
              <Textarea id="n-note" value={n.note} onChange={(e) => setN({ ...n, note: e.target.value })} maxLength={300} />
            </Field>
          </FormSheet>
        )}

        {(st === "ACTIVE" || st === "ON_NOTICE") && (
          <FormSheet
            open={exitOpen}
            onOpenChange={(o) => {
              setExitOpen(o);
              if (o) exit.reset();
            }}
            trigger={<Button variant="danger">Record exit</Button>}
            title={`Record exit for ${data.fullName}`}
            description="Their status becomes Exited and they drop off the directory and org chart."
            formId="f-exit"
            pending={exit.pending}
            formError={exit.formError}
            saveLabel="Record exit"
            danger
            onSubmit={() => exit.run(() => actions.exit(data.id, x), (r) => (toast.success(r.message ?? "Saved"), setExitOpen(false)))}
          >
            {hasReports && (
              <div role="alert" className="rounded-[10px] border border-warning/35 bg-warning-soft px-4 py-3 text-sm">
                <p className="font-medium">
                  {data.fullName} still manages {data.directReports.length} {data.directReports.length === 1 ? "person" : "people"}.
                </p>
                <p className="mt-1 text-fg-muted">
                  {data.directReports.slice(0, 6).map((r) => r.fullName).join(", ")}
                  {data.directReports.length > 6 ? ` and ${data.directReports.length - 6} more` : ""}. Move them to another manager first.
                </p>
                <Link href="/hierarchy" className="mt-2 inline-flex min-h-9 items-center text-sm font-medium text-primary hover:underline">
                  Reassign in Hierarchy
                </Link>
              </div>
            )}
            <Field label="Last working day" htmlFor="x-doe" required error={exit.errors.dateOfExit}>
              <Input id="x-doe" type="date" value={x.dateOfExit} onChange={(e) => setX({ ...x, dateOfExit: e.target.value })} />
            </Field>
            <Field label="Exit reason" htmlFor="x-reason" required error={exit.errors.exitReasonId}>
              <Select id="x-reason" value={x.exitReasonId} onChange={(e) => setX({ ...x, exitReasonId: e.target.value })}>
                <option value="">Choose…</option>
                {data.masters.exitReasons.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Checkbox label="Eligible for rehire" checked={x.rehireEligible} onChange={(e) => setX({ ...x, rehireEligible: e.target.checked })} />
            <Field label="Note" htmlFor="x-note" error={exit.errors.note}>
              <Textarea id="x-note" value={x.note} onChange={(e) => setX({ ...x, note: e.target.value })} maxLength={300} />
            </Field>
          </FormSheet>
        )}
        {st === "EXITED" && <p className="text-sm text-fg-muted">Exited on {d(data.dateOfExit ?? "") ?? "—"}. Rehire will be added with the onboarding flow.</p>}
      </div>
    </Section>
  );
}
