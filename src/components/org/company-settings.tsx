"use client";

import * as React from "react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { saveCompanySettingsAction } from "@/app/(app)/organization/actions";
import { FormProvider, FormField, SelectField, TextField, useActionForm, useFormState } from "./action-form";

type Settings = {
  name: string;
  employeeCodePrefix: string;
  nextEmployeeSeq: number;
  leaveYearStartMonth: number;
  payDayOfMonth: number;
  workingWeek: { weekOff: number[]; alternateSaturdaysOff: number[] };
  retirementAge: number;
  managerScopeAllLevels: boolean;
  timezone: string;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const PRESETS = [
  { key: "mon-sat", label: "Mon–Sat, Sunday off", weekOff: [0], alt: [] as number[] },
  { key: "mon-sat-alt", label: "Mon–Sat, 2nd and 4th Saturday off", weekOff: [0], alt: [2, 4] },
  { key: "mon-fri", label: "Mon–Fri, Saturday and Sunday off", weekOff: [0, 6], alt: [] as number[] },
];

const same = (a: number[], b: number[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

export function CompanySettingsForm({
  settings,
  timezones,
  financialYear,
  canManage,
}: {
  settings: Settings;
  timezones: { value: string; label: string }[];
  financialYear: string;
  canManage: boolean;
}) {
  const { errors, pending, onSubmit } = useActionForm(saveCompanySettingsAction);
  const [weekOff, setWeekOff] = React.useState<number[]>(settings.workingWeek.weekOff);
  const [alt, setAlt] = React.useState<number[]>(settings.workingWeek.alternateSaturdaysOff);
  const [prefix, setPrefix] = React.useState(settings.employeeCodePrefix);
  const preset = PRESETS.find((p) => same(p.weekOff, weekOff) && same(p.alt, weekOff.includes(6) ? [] : alt))?.key ?? "custom";
  const toggle = (list: number[], n: number) => (list.includes(n) ? list.filter((x) => x !== n) : [...list, n]);

  return (
    <Card>
      <CardHeader title="Company settings" description={canManage ? "Applies to everyone in the company." : "Only HR Admin can change these."} />
      <CardBody>
        <FormProvider value={{ errors, pending, readOnly: !canManage }}>
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField name="name" label="Company name" required defaultValue={settings.name} hint="Shown in the app and on payslips." maxLength={120} />
              <TextField
                name="employeeCodePrefix"
                label="Employee code prefix"
                required
                value={prefix}
                onChange={(e) => setPrefix(e.target.value.toUpperCase())}
                maxLength={6}
                hint={`Next new employee gets ${prefix || "EMP"}${String(settings.nextEmployeeSeq).padStart(4, "0")}. Existing codes don't change.`}
              />
              <SelectField
                name="leaveYearStartMonth"
                label="Leave year"
                defaultValue={String(settings.leaveYearStartMonth)}
                options={[
                  { value: "1", label: "January to December" },
                  { value: "4", label: "April to March" },
                ]}
                hint={`Financial year is always April to March (${financialYear}).`}
              />
              <TextField
                name="payDayOfMonth"
                label="Pay day"
                type="number"
                inputMode="numeric"
                min={1}
                max={28}
                required
                defaultValue={settings.payDayOfMonth}
                hint="Day of the month salaries are paid (1 to 28)."
              />
              <TextField
                name="retirementAge"
                label="Retirement age"
                type="number"
                inputMode="numeric"
                min={50}
                max={75}
                required
                defaultValue={settings.retirementAge}
                hint="Used for retirement reminders. Usually 58 or 60."
              />
              <SelectField name="timezone" label="Time zone" defaultValue={settings.timezone} options={timezones} hint="Punch times and reminders use this." />
            </div>

            <WorkingWeekField
              weekOff={weekOff}
              alt={alt}
              preset={preset}
              onPreset={(k) => {
                const p = PRESETS.find((x) => x.key === k);
                if (p) {
                  setWeekOff(p.weekOff);
                  setAlt(p.alt);
                }
              }}
              onToggleDay={(d) => setWeekOff((w) => toggle(w, d))}
              onToggleAlt={(n) => setAlt((a) => toggle(a, n))}
            />

            <ManagerScopeField defaultAll={settings.managerScopeAllLevels} />

            {canManage && (
              <div className="flex justify-end border-t border-border pt-4">
                <Button type="submit" disabled={pending} className="w-full sm:w-auto">
                  {pending ? "Saving…" : "Save settings"}
                </Button>
              </div>
            )}
          </form>
        </FormProvider>
      </CardBody>
    </Card>
  );
}

function WorkingWeekField({
  weekOff,
  alt,
  preset,
  onPreset,
  onToggleDay,
  onToggleAlt,
}: {
  weekOff: number[];
  alt: number[];
  preset: string;
  onPreset: (k: string) => void;
  onToggleDay: (d: number) => void;
  onToggleAlt: (n: number) => void;
}) {
  const { readOnly, errors } = useFormState();
  const satWorking = !weekOff.includes(6);
  return (
    <FormField name="weekOff" label="Working week" hint="Default for everyone. Shifts and rosters can override it later.">
      <div className="flex flex-col gap-3">
        <Select
          aria-label="Working week preset"
          className="lg:max-w-sm"
          value={preset}
          disabled={readOnly}
          onChange={(e) => onPreset(e.target.value)}
        >
          {PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          <option value="custom" disabled>
            Custom
          </option>
        </Select>
        <div>
          <p className="mb-1.5 text-xs text-fg-muted">Weekly off days</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Weekly off days">
            {DAY_ORDER.map((d) => {
              const on = weekOff.includes(d);
              return (
                <label
                  key={d}
                  className={cn(
                    "flex h-11 min-w-12 cursor-pointer items-center justify-center rounded-[6px] border px-3 text-sm font-medium select-none",
                    on ? "border-primary bg-primary-soft text-primary" : "border-border text-fg-muted",
                    readOnly && "cursor-default opacity-70",
                  )}
                >
                  <input type="checkbox" className="sr-only" name="weekOff[]" value={d} checked={on} disabled={readOnly} onChange={() => onToggleDay(d)} />
                  {DAYS[d]}
                </label>
              );
            })}
          </div>
        </div>
        {satWorking && (
          <div>
            <p className="mb-1.5 text-xs text-fg-muted">Saturdays off in each month (leave empty if every Saturday is working)</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Alternate Saturdays off">
              {[1, 2, 3, 4, 5].map((n) => {
                const on = alt.includes(n);
                return (
                  <label
                    key={n}
                    className={cn(
                      "flex h-11 cursor-pointer items-center justify-center rounded-[6px] border px-3 text-sm font-medium select-none",
                      on ? "border-primary bg-primary-soft text-primary" : "border-border text-fg-muted",
                      readOnly && "cursor-default opacity-70",
                    )}
                  >
                    <input type="checkbox" className="sr-only" name="alternateSaturdaysOff[]" value={n} checked={on} disabled={readOnly} onChange={() => onToggleAlt(n)} />
                    {["1st", "2nd", "3rd", "4th", "5th"][n - 1]} Sat
                  </label>
                );
              })}
            </div>
          </div>
        )}
        {errors.alternateSaturdaysOff && <p className="text-xs text-danger">{errors.alternateSaturdaysOff[0]}</p>}
      </div>
    </FormField>
  );
}

function ManagerScopeField({ defaultAll }: { defaultAll: boolean }) {
  const { readOnly } = useFormState();
  const [all, setAll] = React.useState(defaultAll);
  const opts = [
    { value: "direct", on: !all, title: "Supervisors see only direct reports", body: "A supervisor sees and approves for the people who report to them directly." },
    { value: "all", on: all, title: "Supervisors see all levels below them", body: "A department head also sees their supervisors' teams, and so on down the line." },
  ];
  return (
    <FormField name="managerScopeAllLevels" label="Manager scope">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Manager scope">
        {opts.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex cursor-pointer gap-3 rounded-[10px] border p-4",
              o.on ? "border-primary bg-primary-soft" : "border-border hover:bg-subtle/60",
              readOnly && "cursor-default",
            )}
          >
            <input
              type="radio"
              name="managerScopeAllLevels"
              value={o.value}
              checked={o.on}
              disabled={readOnly}
              onChange={() => setAll(o.value === "all")}
              className="mt-0.5 size-5 shrink-0 accent-[var(--primary-600)]"
            />
            <span>
              <span className="block text-sm font-medium">{o.title}</span>
              <span className="mt-0.5 block text-xs text-fg-muted">{o.body}</span>
            </span>
          </label>
        ))}
      </div>
    </FormField>
  );
}
