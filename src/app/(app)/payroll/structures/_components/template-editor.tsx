"use client";
import * as React from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { useRun } from "@/components/payroll/client";
import { previewSplitAction, saveTemplateAction } from "../../actions";
import type { SplitResult, TemplateLineInput } from "@/lib/services/payroll/structures";

type Line = { componentCode: string; calcType: TemplateLineInput["calcType"]; value: string; baseComponentCode: string };
const CALC: { value: Line["calcType"]; label: string }[] = [
  { value: "PERCENT_OF_CTC", label: "% of CTC" },
  { value: "PERCENT_OF_COMPONENT", label: "% of another part" },
  { value: "FIXED", label: "Fixed ₹ a month" },
  { value: "BALANCING", label: "Whatever is left" },
];
const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const r = (n: number) => `₹${inr.format(n)}`;

export function TemplateEditor({
  template,
  components,
  trigger,
}: {
  template?: { id: string; name: string; description: string | null; lines: TemplateLineInput[] };
  components: { code: string; name: string }[];
  trigger?: React.ReactNode;
}) {
  const start = (): Line[] =>
    (template?.lines ?? [
      { componentCode: "BASIC", calcType: "PERCENT_OF_CTC", value: 50 },
      { componentCode: "HRA", calcType: "PERCENT_OF_COMPONENT", value: 40, baseComponentCode: "BASIC" },
      { componentCode: "SPECIAL", calcType: "BALANCING", value: 0 },
    ]).map((l) => ({ componentCode: l.componentCode, calcType: l.calcType, value: String(l.value), baseComponentCode: l.baseComponentCode ?? "BASIC" }));
  const [open, setOpen] = React.useState(false);
  const [name, setName] = React.useState(template?.name ?? "");
  const [desc, setDesc] = React.useState(template?.description ?? "");
  const [lines, setLines] = React.useState<Line[]>(start);
  const [ctc, setCtc] = React.useState("600000");
  const [preview, setPreview] = React.useState<SplitResult | null>(null);
  const [previewErr, setPreviewErr] = React.useState<string | null>(null);
  const [errs, setErrs] = React.useState<Record<string, string[] | undefined>>({});
  const { pending, go } = useRun();
  const formId = React.useId();

  const payload = React.useMemo(
    () => lines.map((l) => ({ componentCode: l.componentCode, calcType: l.calcType, value: Number(l.value) || 0, baseComponentCode: l.calcType === "PERCENT_OF_COMPONENT" ? l.baseComponentCode : null })),
    [lines],
  );

  React.useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      const res = await previewSplitAction({ annualCtc: Number(ctc) || 0, lines: payload });
      if (res.ok) { setPreview(res.data); setPreviewErr(null); } else { setPreview(null); setPreviewErr(res.error); }
    }, 350);
    return () => clearTimeout(t);
  }, [open, ctc, payload]);

  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const used = new Set(lines.map((l) => l.componentCode));

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) { setName(template?.name ?? ""); setDesc(template?.description ?? ""); setLines(start()); setErrs({}); }
      }}
    >
      <SheetTrigger asChild>
        {trigger ?? (template ? <Button variant="ghost" size="sm"><Pencil aria-hidden /> Edit</Button> : <Button><Plus aria-hidden /> New structure</Button>)}
      </SheetTrigger>
      <SheetContent
        title={template ? `Edit ${template.name}` : "New salary structure"}
        description="Set how a CTC is split. The last line usually takes whatever is left, so every CTC adds up."
        footer={
          <div className="flex justify-end gap-2">
            <SheetClose asChild><Button variant="secondary">Cancel</Button></SheetClose>
            <Button type="submit" form={formId} disabled={pending}>{pending ? "Saving…" : "Save structure"}</Button>
          </div>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            go(() => saveTemplateAction({ id: template?.id, name, description: desc || null, active: true, lines: payload }), (res) => {
              if (res.ok) setOpen(false);
              else setErrs(res.fieldErrors ?? {});
            });
          }}
        >
          <Field label="Name" htmlFor={`${formId}-n`} required error={errs.name}>
            <Input id={`${formId}-n`} value={name} onChange={(e) => setName(e.target.value)} required placeholder="Like Staff, or Site workers" />
          </Field>
          <Field label="Who it's for" htmlFor={`${formId}-d`} error={errs.description}>
            <Textarea id={`${formId}-d`} rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
          </Field>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-sm font-medium">Parts of pay</legend>
            {lines.map((l, i) => (
              <div key={i} className="rounded-[12px] border border-border p-3">
                <div className="flex items-center gap-2">
                  <Select aria-label="Part" value={l.componentCode} onChange={(e) => set(i, { componentCode: e.target.value })} className="flex-1">
                    {components.filter((c) => c.code === l.componentCode || !used.has(c.code)).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </Select>
                  <Button type="button" variant="ghost" size="sm" aria-label="Remove this part" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} disabled={lines.length <= 1}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Select aria-label="How it's worked out" value={l.calcType} onChange={(e) => set(i, { calcType: e.target.value as Line["calcType"] })}>
                    {CALC.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </Select>
                  {l.calcType !== "BALANCING" && (
                    <Input aria-label={l.calcType === "FIXED" ? "Rupees a month" : "Percent"} type="number" inputMode="decimal" step="0.01" value={l.value} onChange={(e) => set(i, { value: e.target.value })} />
                  )}
                </div>
                {l.calcType === "PERCENT_OF_COMPONENT" && (
                  <Select aria-label="Percent of" className="mt-2" value={l.baseComponentCode} onChange={(e) => set(i, { baseComponentCode: e.target.value })}>
                    {lines.filter((x) => x.componentCode !== l.componentCode).map((x) => (
                      <option key={x.componentCode} value={x.componentCode}>of {components.find((c) => c.code === x.componentCode)?.name ?? x.componentCode}</option>
                    ))}
                  </Select>
                )}
              </div>
            ))}
            {errs.lines && <p className="text-sm text-[#b91c1c]">{errs.lines[0]}</p>}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="self-start"
              disabled={components.every((c) => used.has(c.code))}
              onClick={() => {
                const next = components.find((c) => !used.has(c.code));
                if (next) setLines((ls) => [...ls.slice(0, -1), { componentCode: next.code, calcType: "FIXED", value: "0", baseComponentCode: "BASIC" }, ...ls.slice(-1)]);
              }}
            >
              <Plus aria-hidden /> Add a part
            </Button>
          </fieldset>

          <div className="rounded-[12px] bg-primary-soft p-3">
            <Field label="Try it with an annual CTC of" htmlFor={`${formId}-c`}>
              <Input id={`${formId}-c`} type="number" inputMode="numeric" value={ctc} onChange={(e) => setCtc(e.target.value)} />
            </Field>
            {previewErr && <p className="mt-2 text-sm text-[#b91c1c]">{previewErr}</p>}
            {preview && (
              <div className="mt-3 text-sm">
                <ul className="divide-y divide-[color-mix(in_srgb,var(--color-primary)_15%,transparent)]">
                  {preview.lines.map((x) => (
                    <li key={x.code} className="flex justify-between py-1.5"><span>{x.name}</span><span className="tnum">{r(x.monthly)}</span></li>
                  ))}
                  <li className="flex justify-between py-1.5 font-semibold"><span>Gross a month</span><span className="tnum">{r(preview.monthlyGross)}</span></li>
                  <li className="flex justify-between py-1.5 text-fg-muted"><span>Employer PF and ESI</span><span className="tnum">{r(preview.employerPf + preview.employerEsi)}</span></li>
                  <li className="flex justify-between py-1.5 font-semibold text-primary"><span>Take-home, about</span><span className="tnum">{r(preview.estimatedNet)}</span></li>
                </ul>
                <p className="mt-2 text-xs text-fg-muted">Wages for PF and gratuity are {preview.wagesPct.toFixed(0)}% of pay{preview.addback ? `; ${r(preview.addback)} of allowances is added back under the labour codes` : ""}.</p>
                {preview.warnings.map((w) => <p key={w} className="mt-1 text-xs text-[#b45309]">{w}</p>)}
              </div>
            )}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
