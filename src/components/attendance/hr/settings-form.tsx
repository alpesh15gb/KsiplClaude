"use client";
// Attendance settings (one form, grouped cards, one Save). Field errors come back from the service's zod check.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Clock, Hourglass, Lock, Save, Smartphone, Sun, Wrench, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import type { AttendanceSettingsView } from "@/lib/services/attendance/settings-read";
import { saveAttendanceSettingsAction } from "@/app/(app)/attendance/settings/actions";
import { cn } from "@/lib/utils";

type Errors = Record<string, string[] | undefined>;
const RANGES = { regularisationWindowDays: [1, 60], regularisationMonthlyLimit: [0, 31], lateEveryN: [0, 31], offlinePunchDays: [1, 7] } as const;

export function AttendanceSettingsForm({ initial }: { initial: Omit<AttendanceSettingsView, "updatedAt"> }) {
  const router = useRouter();
  const [v, setV] = React.useState(initial);
  const [errors, setErrors] = React.useState<Errors>({});
  const [pending, start] = React.useTransition();
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => {
    setV((p) => ({ ...p, [k]: val }));
    if (errors[k as string]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const bad: Errors = {};
    for (const [k, [lo, hi]] of Object.entries(RANGES)) {
      const x = v[k as keyof typeof RANGES];
      if (!Number.isInteger(x) || x < lo || x > hi) bad[k] = [`Enter a whole number from ${lo} to ${hi}.`];
    }
    if (Object.keys(bad).length) {
      setErrors(bad);
      toast.error("Check the highlighted fields.");
      return;
    }
    start(async () => {
      try {
        const r = await saveAttendanceSettingsAction({ ...v });
        if (r.ok) {
          setErrors({});
          toast.success(r.message ?? "Saved.");
          router.refresh();
        } else {
          setErrors(r.fieldErrors ?? {});
          toast.error(r.fieldErrors && Object.keys(r.fieldErrors).length ? "Check the highlighted fields." : r.error);
        }
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });
  };

  const n = v.lateEveryN;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Group icon={Smartphone} title="Phone punches" description="When someone's phone reports a faked location (a location-changing app or an emulator)." className="lg:col-span-2">
          <RadioCards
            name="mockLocationAction"
            value={v.mockLocationAction}
            onChange={(x) => set("mockLocationAction", x as typeof v.mockLocationAction)}
            error={errors.mockLocationAction}
            options={[
              { value: "REFUSE_AND_ALERT", label: "Refuse the punch and alert HR", badge: "Default", help: "The punch isn't recorded. The person is told to switch off the app and try again, and an alert shows here for HR." },
              { value: "RECORD_FOR_APPROVAL", label: "Record it and send for approval", help: "The punch is saved but doesn't count until the manager and HR approve it, even if the faked point is inside the site." },
            ]}
          />
          <div className="mt-5 border-t border-border pt-4">
            <p className="font-medium">Punches that look wrong</p>
            <p className="mb-3 text-[13px] text-fg-muted">The phone clock was changed, the person is too far from their other punch to have got there, or the location is exactly the same as another day.</p>
            <RadioCards
              name="suspectPunchAction"
              value={v.suspectPunchAction}
              onChange={(x) => set("suspectPunchAction", x as typeof v.suspectPunchAction)}
              error={errors.suspectPunchAction}
              options={[
                { value: "RECORD_FOR_APPROVAL", label: "Record it and send for approval", badge: "Default", help: "The punch is saved but doesn't count until the manager and HR approve it. HR also gets an alert." },
                { value: "FLAG_ONLY", label: "Record it and alert HR", help: "The punch counts straight away. It's marked on the Phone punch checks page and HR gets an alert." },
              ]}
            />
          </div>
          <div className="mt-5 max-w-sm border-t border-border pt-4">
            <NumberField id="offlinePunchDays" label="Punches saved with no network can wait" suffix="days" min={1} max={7} value={v.offlinePunchDays} onChange={(x) => set("offlinePunchDays", x)} error={errors.offlinePunchDays} hint="At sites with no network the app saves the punch and sends it later. Older than this, it's refused and the person raises a fix. 1 to 7." />
          </div>
        </Group>

        <Group icon={Wrench} title="Fixes (regularisation)" description="How far back people can ask to fix a missed or wrong punch, and how many fixes their manager approves alone.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <NumberField id="regularisationWindowDays" label="Fix within" suffix="days" min={1} max={60} value={v.regularisationWindowDays} onChange={(x) => set("regularisationWindowDays", x)} error={errors.regularisationWindowDays} hint="After this many days a day can't be fixed. 1 to 60." />
            <NumberField id="regularisationMonthlyLimit" label="Fixes a month before HR steps in" suffix="per person" min={0} max={31} value={v.regularisationMonthlyLimit} onChange={(x) => set("regularisationMonthlyLimit", x)} error={errors.regularisationMonthlyLimit} hint="Past this, a fix also goes to HR to approve. 0 sends every fix to HR." />
          </div>
        </Group>

        <Group icon={Clock} title="Late marks" description="Coming in late a few times costs half a day's pay.">
          <NumberField id="lateEveryN" label="Every Nth late mark costs half a day" prefix="Every" suffix="late marks" min={0} max={31} value={n} onChange={(x) => set("lateEveryN", x)} error={errors.lateEveryN} hint="0 turns this off." />
          <p className="mt-3 rounded-[6px] bg-subtle px-3 py-2 text-[13px] text-fg-muted">
            {n > 0
              ? <>With {n}: the {ordinals(n)} late marks in a month each take off half a day. Someone late {n * 2 + 1} times loses <span className="font-medium text-fg">1 day</span>.</>
              : "Late marks are shown on the muster but never cut pay."}
          </p>
        </Group>

        <Group icon={Hourglass} title="Working hours" description="Which hours count towards a full day and overtime.">
          <RadioCards
            name="hoursMode"
            value={v.hoursMode}
            onChange={(x) => set("hoursMode", x as typeof v.hoursMode)}
            error={errors.hoursMode}
            options={[
              { value: "GROSS", label: "First in to last out", help: "9:30 AM in and 6:30 PM out is 9 hours, breaks included. Simple, and what most sites use." },
              { value: "EFFECTIVE", label: "Only time inside", help: "Adds up each in-to-out pair, so time out between punches (lunch, errands) doesn't count." },
            ]}
          />
        </Group>

        <Group icon={Clock} title="Overtime" description="Time worked past the end of the shift.">
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-[10px] border border-border px-3 py-2">
            <span>
              <span className="block font-medium">Count overtime</span>
              <span className="block text-[13px] text-fg-muted">{v.otEnabled ? "Overtime shows on the muster and in the payroll summary." : "Extra time is ignored."}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              name="otEnabled"
              checked={v.otEnabled}
              onChange={(e) => set("otEnabled", e.target.checked)}
              className="peer sr-only"
            />
            <span aria-hidden className="relative inline-flex h-6 w-11 shrink-0 rounded-full bg-border transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
          </label>
          <div className={cn("mt-4 flex flex-col gap-1.5", !v.otEnabled && "opacity-60")}>
            <Label htmlFor="otRoundingMin">Round overtime down to</Label>
            <Select id="otRoundingMin" value={String(v.otRoundingMin)} onChange={(e) => set("otRoundingMin", Number(e.target.value))} aria-invalid={errors.otRoundingMin ? true : undefined}>
              <option value="0">Exact minutes</option>
              {[5, 10, 15, 30, 60].map((m) => <option key={m} value={m}>{m === 60 ? "Whole hours" : `${m} minutes`}</option>)}
            </Select>
            <FieldNote error={errors.otRoundingMin} hint={v.otRoundingMin ? `With ${v.otRoundingMin} minutes, 47 minutes extra counts as ${Math.floor(47 / v.otRoundingMin) * v.otRoundingMin} minutes.` : "Every extra minute counts."} />
          </div>
        </Group>

        <Group icon={Sun} title="Work on a week off or holiday" description="What someone earns when they come in on a day off.">
          <RadioCards
            name="offDayWorkEarns"
            value={v.offDayWorkEarns}
            onChange={(x) => set("offDayWorkEarns", x as typeof v.offDayWorkEarns)}
            error={errors.offDayWorkEarns}
            options={[
              { value: "COMP_OFF", label: "Comp-off", help: "A full day earns a day off to take later; half a day earns half." },
              { value: "OT", label: "Overtime", help: "All hours worked that day count as overtime." },
              { value: "NONE", label: "Nothing extra", help: "The day is recorded as worked, with no comp-off or overtime." },
            ]}
          />
        </Group>

        <Group icon={Lock} title="Month close" description="A missed punch nobody fixed by the time you lock the month for payroll." className="lg:col-span-2">
          <RadioCards
            name="unresolvedMpAtLock"
            value={v.unresolvedMpAtLock}
            onChange={(x) => set("unresolvedMpAtLock", x as typeof v.unresolvedMpAtLock)}
            error={errors.unresolvedMpAtLock}
            columns={3}
            options={[
              { value: "A", label: "Absent", help: "No pay for the day. Pushes people to fix punches on time." },
              { value: "HD", label: "Half day", help: "Half a day's pay: they came in, but the day is unproven." },
              { value: "P", label: "Present", help: "Full pay. Use when machines often miss punches." },
            ]}
          />
        </Group>
      </div>

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 -mx-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur lg:static lg:z-auto lg:mx-0 lg:flex lg:items-center lg:justify-end lg:gap-3 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
        <p className="mb-2 text-center text-xs text-fg-muted lg:mb-0 lg:text-right">
          {dirty ? "You have unsaved changes." : "Changes apply to days worked out from now on. Locked months don't change."}
        </p>
        <Button type="submit" disabled={pending || !dirty} className="w-full lg:w-auto">
          <Save aria-hidden /> {pending ? "Saving…" : "Save settings"}
        </Button>
      </div>
    </form>
  );
}

function ordinals(n: number) {
  const o = (k: number) => { const s = ["th", "st", "nd", "rd"], v = k % 100; return `${k}${s[(v - 20) % 10] || s[v] || s[0]}`; };
  return `${o(n)}, ${o(n * 2)}, ${o(n * 3)}`;
}

function Group({ icon: Icon, title, description, className, children }: { icon: LucideIcon; title: string; description: string; className?: string; children: React.ReactNode }) {
  return (
    <Card className={cn("p-4", className)}>
      <fieldset>
        <legend className="mb-4 flex items-start gap-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary">
            <Icon className="size-[18px]" aria-hidden />
          </span>
          <span>
            <span className="block text-[15px] leading-6 font-semibold">{title}</span>
            <span className="block text-[13px] text-fg-muted">{description}</span>
          </span>
        </legend>
        {children}
      </fieldset>
    </Card>
  );
}

function FieldNote({ error, hint }: { error?: string[]; hint?: string }) {
  return error?.[0] ? <p className="text-xs text-danger" role="alert">{error[0]}</p> : hint ? <p className="text-xs text-fg-muted">{hint}</p> : null;
}

function RadioCards({ name, value, onChange, options, error, columns = 1 }: {
  name: string; value: string; onChange: (v: string) => void; error?: string[]; columns?: 1 | 3;
  options: { value: string; label: string; help: string; badge?: string }[];
}) {
  return (
    <div>
      <div role="radiogroup" className={cn("grid gap-2", columns === 3 ? "sm:grid-cols-3" : options.length === 2 && name === "mockLocationAction" ? "md:grid-cols-2" : "")}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <label
              key={o.value}
              className={cn(
                "flex cursor-pointer items-start gap-3 rounded-[10px] border px-3 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/40",
                on ? "border-primary bg-primary-soft" : "border-border hover:bg-subtle",
              )}
            >
              <input type="radio" name={name} value={o.value} checked={on} onChange={() => onChange(o.value)} className="mt-1 size-4 shrink-0 accent-[var(--primary-600)]" />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {o.label}
                  {o.badge ? <span className="rounded-full bg-[color-mix(in_srgb,var(--accent-500)_18%,transparent)] px-2 py-px text-[11px] font-semibold text-[color-mix(in_srgb,var(--accent-500)_70%,black)] dark:text-accent">{o.badge}</span> : null}
                </span>
                <span className="mt-0.5 block text-[13px] text-fg-muted">{o.help}</span>
              </span>
            </label>
          );
        })}
      </div>
      {error?.[0] ? <p className="mt-1.5 text-xs text-danger" role="alert">{error[0]}</p> : null}
    </div>
  );
}

function NumberField({ id, label, value, onChange, min, max, prefix, suffix, hint, error }: {
  id: string; label: string; value: number; onChange: (v: number) => void; min: number; max: number; prefix?: string; suffix?: string; hint?: string; error?: string[];
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        {prefix ? <span className="text-sm text-fg-muted">{prefix}</span> : null}
        <Input
          id={id}
          name={id}
          inputMode="numeric"
          type="number"
          min={min}
          max={max}
          step={1}
          value={Number.isNaN(value) ? "" : String(value)}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            onChange(e.target.value.trim() === "" ? Number.NaN : Number(e.target.value));
          }}
          className="tnum w-24 text-right"
        />
        {suffix ? <span className="text-sm text-fg-muted">{suffix}</span> : null}
      </div>
      <FieldNote error={error ? [`Enter a whole number from ${min} to ${max}.`] : undefined} hint={hint} />
    </div>
  );
}
