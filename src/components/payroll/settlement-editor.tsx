"use client";
// Final settlement: the choices payroll makes (leave days, notice, payables, recoveries).
import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetClose } from "@/components/ui/sheet";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { useRun, type ActionResult } from "./client";

type Line = { label: string; amount: number; source?: "LOAN" | "ADVANCE" | "MANUAL" };
export type EditorInputs = {
  employeeId: string;
  reason: string;
  leaveDays: number;
  noticeShortfallDays: number;
  waiveNoticeRecovery: boolean;
  noticePayDaysToEmployee: number;
  releaseHeld: boolean;
  payables: Line[];
  recoveries: Line[];
  note?: string | null;
};

export function SettlementEditor({
  initial,
  reasons,
  hasHeld,
  label,
  action,
}: {
  initial: EditorInputs;
  reasons: { value: string; label: string }[];
  hasHeld: boolean;
  label: string;
  action: (v: EditorInputs) => Promise<ActionResult>;
}) {
  const formId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState<EditorInputs>(initial);
  const [errs, setErrs] = React.useState<Record<string, string[] | undefined>>({});
  const { pending, go } = useRun();
  const set = <K extends keyof EditorInputs>(k: K, x: EditorInputs[K]) => setV((s) => ({ ...s, [k]: x }));
  const num = (s: string) => (s === "" ? 0 : Number(s));

  const lines = (key: "payables" | "recoveries", title: string, hint: string) => (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium">{title}</legend>
      <p className="text-xs text-fg-muted">{hint}</p>
      {v[key].map((l, i) => (
        <div key={i} className="flex items-end gap-2">
          <Field label="Description" htmlFor={`${formId}-${key}-${i}-l`} className="flex-1">
            <Input id={`${formId}-${key}-${i}-l`} value={l.label} maxLength={80} onChange={(e) => set(key, v[key].map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
          </Field>
          <Field label="₹" htmlFor={`${formId}-${key}-${i}-a`} className="w-32">
            <Input id={`${formId}-${key}-${i}-a`} type="number" inputMode="decimal" min={0} step="0.01" value={String(l.amount)} onChange={(e) => set(key, v[key].map((x, j) => (j === i ? { ...x, amount: num(e.target.value) } : x)))} />
          </Field>
          <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${l.label || "line"}`} onClick={() => set(key, v[key].filter((_, j) => j !== i))}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      <div>
        <Button type="button" variant="secondary" size="sm" onClick={() => set(key, [...v[key], { label: "", amount: 0, source: "MANUAL" }])}>
          <Plus aria-hidden /> Add a line
        </Button>
      </div>
    </fieldset>
  );

  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) { setV(initial); setErrs({}); } }}>
      <SheetTrigger asChild>
        <Button>{label}</Button>
      </SheetTrigger>
      <SheetContent
        title="Work out the settlement"
        description="Check each figure. Saving sends it to the MD for approval."
        footer={
          <div className="flex justify-end gap-2">
            <SheetClose asChild>
              <Button variant="secondary">Cancel</Button>
            </SheetClose>
            <Button type="submit" form={formId} disabled={pending}>{pending ? "Saving…" : "Save and send to MD"}</Button>
          </div>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            go(() => action(v), (r) => {
              if (r.ok) setOpen(false);
              else setErrs(r.fieldErrors ?? {});
            });
          }}
        >
          <Field label="Reason for leaving" htmlFor={`${formId}-reason`} hint="Decides gratuity: death and disablement need no minimum service." error={errs.reason}>
            <Select id={`${formId}-reason`} value={v.reason} onChange={(e) => set("reason", e.target.value)}>
              {reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </Select>
          </Field>
          <Field label="Leave days to encash" htmlFor={`${formId}-leave`} hint="Filled from leave types that are encashed on exit." error={errs.leaveDays}>
            <Input id={`${formId}-leave`} type="number" inputMode="decimal" min={0} step="0.5" value={String(v.leaveDays)} onChange={(e) => set("leaveDays", num(e.target.value))} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Notice days not served" htmlFor={`${formId}-short`} hint="Recovered at the daily rate." error={errs.noticeShortfallDays}>
              <Input id={`${formId}-short`} type="number" inputMode="decimal" min={0} step="1" value={String(v.noticeShortfallDays)} onChange={(e) => set("noticeShortfallDays", num(e.target.value))} />
            </Field>
            <Field label="Notice pay to them (days)" htmlFor={`${formId}-npay`} hint="When the company asks them to leave early." error={errs.noticePayDaysToEmployee}>
              <Input id={`${formId}-npay`} type="number" inputMode="decimal" min={0} step="1" value={String(v.noticePayDaysToEmployee)} onChange={(e) => set("noticePayDaysToEmployee", num(e.target.value))} />
            </Field>
          </div>
          <Checkbox label="Waive the notice recovery" checked={v.waiveNoticeRecovery} onChange={(e) => set("waiveNoticeRecovery", e.target.checked)} />
          {hasHeld && <Checkbox label="Release salary held in payroll with this settlement" checked={v.releaseHeld} onChange={(e) => set("releaseHeld", e.target.checked)} />}
          {lines("payables", "Other amounts to pay", "For example pro-rata bonus, incentive or expense claims.")}
          {lines("recoveries", "Recoveries", "Loan and advance balances are filled in. Add assets not returned or other dues.")}
          <Field label="Note for the MD" htmlFor={`${formId}-note`} error={errs.note}>
            <Textarea id={`${formId}-note`} rows={3} maxLength={500} value={v.note ?? ""} onChange={(e) => set("note", e.target.value)} />
          </Field>
        </form>
      </SheetContent>
    </Sheet>
  );
}
