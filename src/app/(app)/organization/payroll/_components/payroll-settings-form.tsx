"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { cn, formatDate } from "@/lib/utils";
import type { PayrollSettingsView } from "@/lib/services/payroll-settings";
import { clearCaConfirmationAction, confirmByCaAction, savePayrollSettingsAction } from "../actions";

type Values = Omit<PayrollSettingsView, "confirmedByCaAt" | "confirmedByName" | "updatedAt" | "updatedByName" | "isDefault">;
type Key = keyof Values;

type ChoicePoint = {
  key: Key;
  title: string;
  explain: string;
  options: { value: string; label: string; hint?: string }[];
};
type NumberPoint = { key: Key; title: string; explain: string; number: { min: number; max: number; suffix: string; hint: (v: number) => string } };
type Point = ChoicePoint | NumberPoint;

const yesNo = (yes: string, no: string, yesHint?: string, noHint?: string) => [
  { value: "true", label: yes, hint: yesHint },
  { value: "false", label: no, hint: noHint },
];

const CA_POINTS: Point[] = [
  {
    key: "unnamedAllowancesAs",
    title: "Special allowance and other unnamed allowances",
    explain:
      "Under the Labour Codes, wages must be at least half of total pay. Special, medical, meal and similar allowances are not named in the law. Counting them as wages is the cautious reading; it raises PF, ESI and gratuity a little.",
    options: [
      { value: "WAGE", label: "Count them as wages", hint: "Recommended until your CA says otherwise" },
      { value: "EXCLUSION", label: "Treat them as exclusions", hint: "They count against the 50% limit instead" },
    ],
  },
  {
    key: "includeGratuityInTotalFor50PctTest",
    title: "Gratuity in the 50% wage test",
    explain: "In a month when gratuity or retrenchment pay is paid, should it count in total pay when checking that wages are at least half of total pay?",
    options: yesNo("Include gratuity", "Leave gratuity out", undefined, "Usual reading"),
  },
  {
    key: "esiWageBasis",
    title: "What ESI is worked out on",
    explain: "ESI contributions, and the ₹21,000 limit for who is covered, can be worked out on Labour Code wages or on gross earnings.",
    options: [
      { value: "LABOUR_CODE_WAGES", label: "Labour Code wages", hint: "Usual reading" },
      { value: "GROSS", label: "Gross earnings" },
    ],
  },
  {
    key: "dailyRateDivisor",
    title: "Daily rate for leave encashment, notice pay and overtime",
    explain: "Daily rate = monthly pay divided by this number of days. 26 is the common figure.",
    number: { min: 20, max: 31, suffix: "days", hint: (v) => `₹26,000 a month becomes ₹${Math.round(26000 / (v || 26)).toLocaleString("en-IN")} a day.` },
  },
  {
    key: "noticeRecoveryWithin50PctCap",
    title: "Notice-pay recovery and the 50% deduction cap",
    explain:
      "All deductions in a month together can't exceed half of wages. If notice-pay recovery stays inside this cap, any balance is set off against other dues such as gratuity (with the employee's consent) or shown as still recoverable.",
    options: yesNo("Keep it within the cap", "Recover from the whole settlement", "Usual reading"),
  },
];

const OTHER_POINTS: Point[] = [
  {
    key: "pfWageBasis",
    title: "PF wages",
    explain: "PF is usually worked out on wages up to the PF ceiling. You can choose full wages for everyone; each employee's PF option can still override this.",
    options: [
      { value: "CAPPED", label: "Up to the PF ceiling", hint: "Statutory minimum" },
      { value: "FULL", label: "Full wages for everyone" },
    ],
  },
  {
    key: "pfEmployerOnFullWagesToo",
    title: "Company share when an employee pays PF on full wages",
    explain: "When an employee contributes on full wages, does the company also contribute on full wages, or only up to the ceiling?",
    options: yesNo("Company matches on full wages", "Company pays only up to the ceiling"),
  },
  {
    key: "transferStateRule",
    title: "Professional tax and LWF when someone moves state mid-month",
    explain: "Which state's professional tax and labour welfare fund apply in the month of a transfer.",
    options: [
      { value: "MONTH_END", label: "The state they're in at month end" },
      { value: "MOST_DAYS", label: "The state where they worked most days" },
    ],
  },
  {
    key: "esiCoverageFromPeriodStart",
    title: "When ESI coverage is decided",
    explain: "ESI rules fix coverage for a contribution period (1 Apr to 30 Sep, 1 Oct to 31 Mar) or from joining. Choose 'every month' only if your CA advises it.",
    options: yesNo("At the start of each period or at joining", "Test every month's wages", "As per ESI rules"),
  },
  {
    key: "parallelRunMonths",
    title: "Parallel run before going live",
    explain: "Run payroll here alongside your current system and compare the results before paying from this app.",
    number: {
      min: 0,
      max: 6,
      suffix: "months",
      hint: (v) =>
        v === 0 ? "No parallel run: the first payroll here is the real one." : `Run payroll alongside your current system for ${v} month${v === 1 ? "" : "s"} before going live.`,
    },
  },
];

const toStr = (v: unknown) => (typeof v === "boolean" ? String(v) : String(v));

export function PayrollSettingsForm({ settings, canManage }: { settings: PayrollSettingsView; canManage: boolean }) {
  const router = useRouter();
  const initial = React.useMemo(() => {
    const o: Record<string, string> = {};
    for (const p of [...CA_POINTS, ...OTHER_POINTS]) o[p.key] = toStr(settings[p.key]);
    return o;
  }, [settings]);
  const [values, setValues] = React.useState(initial);
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [pending, start] = React.useTransition();
  const dirty = Object.keys(values).some((k) => values[k] !== initial[k]);
  const caDirty = CA_POINTS.some((p) => values[p.key] !== initial[p.key]);
  const confirmed = !!settings.confirmedByCaAt;

  // Server values changed (after a save): start from them again.
  const [seen, setSeen] = React.useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setValues(initial);
  }

  const set = (k: string, v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    setErrors((e) => ({ ...e, [k]: [] }));
  };

  const save = () =>
    start(async () => {
      const r = await savePayrollSettingsAction(values);
      if (r.ok) {
        setErrors({});
        toast.success(r.message ?? "Saved.");
        router.refresh();
      } else {
        setErrors(r.fieldErrors ?? {});
        toast.error(r.error);
      }
    });

  const markConfirmed = async () => {
    const r = await confirmByCaAction();
    if (r.ok) toast.success(r.message ?? "Recorded.");
    else toast.error(r.error);
    router.refresh();
  };
  const unmark = () =>
    start(async () => {
      const r = await clearCaConfirmationAction();
      if (r.ok) toast.success(r.message ?? "Done.");
      else toast.error(r.error);
      router.refresh();
    });

  const renderPoint = (p: Point, ca: boolean) => {
    const err = errors[p.key]?.[0];
    return (
      <div key={p.key} className="flex flex-col gap-3 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h3 className="font-medium">{p.title}</h3>
            <p className="mt-0.5 text-sm text-fg-muted">{p.explain}</p>
          </div>
          {ca &&
            (confirmed && values[p.key] === initial[p.key] ? (
              <StatusPill tone="success" className="self-start">
                Confirmed by CA
              </StatusPill>
            ) : (
              <StatusPill tone="warning" className="self-start">
                Pending CA confirmation
              </StatusPill>
            ))}
        </div>
        {"options" in p ? (
          <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2" disabled={!canManage || pending}>
            <legend className="sr-only">{p.title}</legend>
            {p.options.map((o) => (
              <label
                key={o.value}
                className={cn(
                  "flex min-h-12 items-start gap-3 rounded-[10px] border px-3 py-2.5",
                  canManage && "cursor-pointer",
                  values[p.key] === o.value ? "border-primary bg-primary-soft/50" : "border-border hover:bg-subtle",
                )}
              >
                <input
                  type="radio"
                  name={p.key}
                  value={o.value}
                  checked={values[p.key] === o.value}
                  onChange={() => set(p.key, o.value)}
                  className="mt-1 size-4 accent-[var(--primary-600)]"
                />
                <span>
                  <span className="block text-sm font-medium">{o.label}</span>
                  {o.hint && <span className="block text-xs text-fg-muted">{o.hint}</span>}
                </span>
              </label>
            ))}
          </fieldset>
        ) : (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Input
                type="number"
                inputMode="numeric"
                min={p.number.min}
                max={p.number.max}
                value={values[p.key]}
                onChange={(e) => set(p.key, e.target.value)}
                disabled={!canManage || pending}
                aria-label={p.title}
                aria-invalid={!!err}
                className="w-24"
              />
              <span className="text-sm text-fg-muted">{p.number.suffix}</span>
            </div>
            {err ? <p className="text-xs text-danger">{err}</p> : <p className="text-xs text-fg-muted">{p.number.hint(Number(values[p.key]))}</p>}
          </div>
        )}
        {"options" in p && err && <p className="text-xs text-danger">{err}</p>}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4 pb-24 lg:gap-6">
      <Card>
        <CardHeader
          title="Points to confirm with your CA"
          description="The Labour Codes leave these open to interpretation. We've set the usual reading; ask your CA to confirm before the first live payroll."
        />
        <div className="mx-4 mt-3 flex flex-col gap-3 rounded-[10px] border border-border bg-app/60 p-3 sm:mx-5 sm:flex-row sm:items-center sm:justify-between">
          {confirmed ? (
            <p className="flex items-start gap-2 text-sm">
              <BadgeCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
              <span>
                Confirmed by your CA, recorded on {formatDate(new Date(new Date(settings.confirmedByCaAt!).getTime() + 5.5 * 3600_000))}
                {settings.confirmedByName ? ` by ${settings.confirmedByName}` : ""}.
              </span>
            </p>
          ) : (
            <p className="text-sm text-fg-muted">Not yet confirmed by your CA. Payroll can still run with these settings.</p>
          )}
          {canManage &&
            (confirmed ? (
              <Button variant="ghost" size="sm" onClick={unmark} disabled={pending} className="min-h-11 self-start lg:min-h-9">
                Mark as pending again
              </Button>
            ) : (
              <ConfirmDialog
                trigger={
                  <Button variant="secondary" disabled={dirty} title={dirty ? "Save your changes first" : undefined} className="self-start">
                    Mark as confirmed by our CA
                  </Button>
                }
                title="Mark these five points as confirmed?"
                description="Do this after your CA has reviewed the answers shown on this page. We record who marked it and when. Changing any of the five later asks for confirmation again."
                confirmLabel="Mark as confirmed"
                onConfirm={markConfirmed}
              />
            ))}
        </div>
        <div className="mt-2 divide-y divide-border">{CA_POINTS.map((p) => renderPoint(p, true))}</div>
      </Card>

      <Card>
        <CardHeader title="Other payroll choices" description="Company-wide. Some can be changed for one employee on their profile." />
        <CardBody className="p-0">
          <div className="divide-y divide-border">{OTHER_POINTS.map((p) => renderPoint(p, false))}</div>
        </CardBody>
      </Card>

      {settings.updatedByName && settings.updatedAt && (
        <p className="text-xs text-fg-muted">
          Last changed by {settings.updatedByName} on {formatDate(new Date(new Date(settings.updatedAt).getTime() + 5.5 * 3600_000))}.
        </p>
      )}

      {canManage && dirty && (
        <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t border-border bg-surface/95 px-4 py-3 shadow-lg backdrop-blur lg:bottom-0 lg:left-auto lg:w-[calc(100%-16rem)] lg:shadow-none">
          <div className="mx-auto flex max-w-5xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-fg-muted">{caDirty && confirmed ? "Changing a CA point will need your CA to confirm again." : "You have unsaved changes."}</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setValues(initial)} disabled={pending} className="flex-1 sm:flex-none">
                Discard
              </Button>
              <Button onClick={save} disabled={pending} className="flex-1 sm:flex-none">
                {pending ? "Saving…" : "Save settings"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
