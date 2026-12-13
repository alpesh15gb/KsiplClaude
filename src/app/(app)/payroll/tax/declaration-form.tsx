"use client";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Checkbox } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { useRun } from "@/components/payroll/client";
import { saveDeclarationAction } from "../actions";

type Item = { code: string; label: string; hint: string; declared: number; max?: number };

export function DeclarationForm({ regime, metro, items, locked, better }: { regime: "NEW" | "OLD"; metro: boolean; items: Item[]; locked: boolean; better: "new" | "old" | null }) {
  const [r, setR] = React.useState(regime);
  const [m, setM] = React.useState(metro);
  const [vals, setVals] = React.useState<Record<string, string>>(Object.fromEntries(items.map((i) => [i.code, i.declared ? String(i.declared) : ""])));
  const [errs, setErrs] = React.useState<Record<string, string[] | undefined>>({});
  const { pending, go } = useRun();
  const save = (submit: boolean) =>
    go(() => saveDeclarationAction({ regime: r, metro: m, submit, items: items.map((i) => ({ code: i.code, declared: Number(vals[i.code]) || 0 })) }), (res) => setErrs(res.ok ? {} : res.fieldErrors ?? {}));
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(true); }}>
      <div className="flex flex-col gap-1.5"><span className="text-sm font-medium">Tax regime for this year</span>
        <Segmented
          label="Tax regime"
          value={r}
          items={[
            { key: "NEW", label: `New${better === "new" ? " (lower tax)" : ""}`, onSelect: () => !locked && setR("NEW") },
            { key: "OLD", label: `Old${better === "old" ? " (lower tax)" : ""}`, onSelect: () => !locked && setR("OLD") },
          ]}
        />
      </div>
      {r === "NEW" ? (
        <p className="rounded-lg bg-subtle px-3 py-2 text-sm text-fg-muted">The new regime ignores investments and rent; only the standard deduction and your employer&apos;s NPS count. Fill these in anyway to compare.</p>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {items.map((i) => (
          <Field key={i.code} label={i.label} htmlFor={`d-${i.code}`} hint={i.hint} error={errs[i.code]}>
            <Input id={`d-${i.code}`} type="number" inputMode="numeric" min={0} max={i.max} placeholder="0" value={vals[i.code]} disabled={locked} onChange={(e) => setVals((s) => ({ ...s, [i.code]: e.target.value }))} />
          </Field>
        ))}
      </div>
      <Checkbox label="I live in Delhi, Mumbai, Kolkata or Chennai (HRA counts 50% of Basic)" checked={m} disabled={locked} onChange={(e) => setM(e.target.checked)} />
      {!locked && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" disabled={pending} onClick={() => save(false)}>Save draft</Button>
          <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Submit to payroll"}</Button>
        </div>
      )}
    </form>
  );
}
