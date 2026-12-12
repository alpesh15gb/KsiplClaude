"use client";
import * as React from "react";
import { TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useRun } from "@/components/payroll/client";
import { previewSalaryAction, saveSalaryAction } from "../../../actions";
import type { SaveSalaryResult } from "@/lib/services/payroll/salary";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const r = (n: number) => `₹${inr.format(n)}`;
const TYPES = [
  { value: "ANNUAL", label: "Annual increment" },
  { value: "PROMOTION", label: "Promotion" },
  { value: "CORRECTION", label: "Correction" },
  { value: "OTHER", label: "Other" },
  { value: "JOINING", label: "Joining salary" },
];

export function SalaryForm({
  employeeId,
  name,
  templates,
  current,
  approvalPct,
}: {
  employeeId: string;
  name: string;
  templates: { id: string; name: string }[];
  current: { templateId: string | null; annualCtc: number } | null;
  approvalPct: number;
}) {
  const formId = React.useId();
  const firstOfNext = () => {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  };
  const init = () => ({
    templateId: current?.templateId ?? templates[0]?.id ?? "",
    annualCtc: current ? String(current.annualCtc) : "",
    effectiveFrom: firstOfNext(),
    revisionType: current ? "ANNUAL" : "JOINING",
    reason: "",
  });
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState(init);
  const [preview, setPreview] = React.useState<SaveSalaryResult | null>(null);
  const [perr, setPerr] = React.useState<string | null>(null);
  const [errs, setErrs] = React.useState<Record<string, string[] | undefined>>({});
  const { pending, go } = useRun();
  const set = (k: keyof ReturnType<typeof init>, val: string) => setV((s) => ({ ...s, [k]: val }));

  const ready = open && !!v.templateId && Number(v.annualCtc) > 0;
  const shown = ready ? preview : null;
  React.useEffect(() => {
    if (!ready) return;
    const t = setTimeout(async () => {
      const res = await previewSalaryAction({ employeeId, ...v, annualCtc: Number(v.annualCtc) });
      if (res.ok) { setPreview(res.data); setPerr(null); } else { setPreview(null); setPerr(res.error); }
    }, 350);
    return () => clearTimeout(t);
  }, [ready, v, employeeId]);

  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) { setV(init()); setErrs({}); setPreview(null); } }}>
      <SheetTrigger asChild>
        <Button><TrendingUp aria-hidden /> {current ? "Revise salary" : "Set salary"}</Button>
      </SheetTrigger>
      <SheetContent
        title={current ? `Revise ${name}'s salary` : `Set ${name}'s salary`}
        description={current ? `Changes over ${approvalPct}% go to the MD for approval first.` : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <SheetClose asChild><Button variant="secondary">Cancel</Button></SheetClose>
            <Button type="submit" form={formId} disabled={pending}>
              {pending ? "Saving…" : shown?.needsApproval ? "Send to the MD" : "Save salary"}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            go(() => saveSalaryAction({ employeeId, ...v, annualCtc: Number(v.annualCtc), reason: v.reason || null }), (res) => {
              if (res.ok) setOpen(false);
              else setErrs(res.fieldErrors ?? {});
            });
          }}
        >
          <Field label="Annual CTC (₹)" htmlFor={`${formId}-c`} required error={errs.annualCtc}>
            <Input id={`${formId}-c`} type="number" inputMode="numeric" value={v.annualCtc} onChange={(e) => set("annualCtc", e.target.value)} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Starts from" htmlFor={`${formId}-d`} required error={errs.effectiveFrom}>
              <Input id={`${formId}-d`} type="date" value={v.effectiveFrom} onChange={(e) => set("effectiveFrom", e.target.value)} required />
            </Field>
            <Field label="Why" htmlFor={`${formId}-t`} error={errs.revisionType}>
              <Select id={`${formId}-t`} value={v.revisionType} onChange={(e) => set("revisionType", e.target.value)}>
                {TYPES.filter((t) => (current ? t.value !== "JOINING" : true)).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Salary structure" htmlFor={`${formId}-s`} required error={errs.templateId}>
            <Select id={`${formId}-s`} value={v.templateId} onChange={(e) => set("templateId", e.target.value)}>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Note" htmlFor={`${formId}-r`} hint="The MD sees this with the request" error={errs.reason}>
            <Textarea id={`${formId}-r`} rows={2} value={v.reason} onChange={(e) => set("reason", e.target.value)} />
          </Field>
          {perr && <p className="text-sm text-[#b91c1c]">{perr}</p>}
          {shown && (
            <div className="rounded-[12px] bg-primary-soft p-3 text-sm">
              {shown.changePct != null && (
                <p className="mb-2 font-medium">
                  {shown.changePct >= 0 ? "Up" : "Down"} {Math.abs(shown.changePct).toFixed(1)}% on {r(shown.previousGross ?? 0)} gross a month
                  {shown.needsApproval ? ". The MD approves this before it applies." : "."}
                </p>
              )}
              <ul className="divide-y divide-[color-mix(in_srgb,var(--color-primary)_15%,transparent)]">
                {shown.split.lines.map((x) => <li key={x.code} className="flex justify-between py-1.5"><span>{x.name}</span><span className="tnum">{r(x.monthly)}</span></li>)}
                <li className="flex justify-between py-1.5 font-semibold"><span>Gross a month</span><span className="tnum">{r(shown.split.monthlyGross)}</span></li>
                <li className="flex justify-between py-1.5 text-fg-muted"><span>PF, ESI and PT</span><span className="tnum">-{r(shown.split.employeePf + shown.split.employeeEsi + shown.split.professionalTax)}</span></li>
                <li className="flex justify-between py-1.5 text-fg-muted"><span>Income tax, about</span><span className="tnum">-{r(shown.split.estimatedTds)}</span></li>
                <li className="flex justify-between py-1.5 font-semibold text-primary"><span>Take-home, about</span><span className="tnum">{r(shown.split.estimatedNet)}</span></li>
              </ul>
              {shown.arrearsFrom && <p className="mt-2 text-xs">Months already paid get arrears in the next payroll.</p>}
              {shown.split.warnings.map((w) => <p key={w} className="mt-1 text-xs text-[#b45309]">{w}</p>)}
            </div>
          )}
        </form>
      </SheetContent>
    </Sheet>
  );
}
