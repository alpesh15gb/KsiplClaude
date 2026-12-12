"use client";

import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Sheet, SheetTrigger, SheetContent, SheetClose } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { INDIAN_STATES } from "@/lib/constants/india";
import type { ActionResult, AddressInput } from "@/lib/services/employee-schemas";

/** Runs a server action and keeps field errors / a form-level error. */
export function useSave() {
  const [pending, startTransition] = React.useTransition();
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, onOk: (r: { data?: T; message?: string }) => void) =>
    startTransition(async () => {
      setFormError(null);
      const r = await fn();
      if (r.ok) {
        setErrors({});
        onOk(r);
      } else {
        setErrors(r.fieldErrors ?? {});
        setFormError(r.error);
      }
    });
  const reset = () => {
    setErrors({});
    setFormError(null);
  };
  const clear = (k: string) => setErrors((e) => (e[k] ? { ...e, [k]: "" } : e));
  return { pending, errors, formError, run, reset, clear };
}

/**
 * Edit drawer: trigger button, form inside a Sheet (bottom sheet on phones),
 * sticky Save/Cancel footer. `onSave` returns true when the sheet should close.
 */
export function FormSheet({
  trigger,
  title,
  description,
  formId,
  pending,
  formError,
  onSubmit,
  onOpenChange,
  open,
  saveLabel = "Save",
  danger,
  children,
}: {
  trigger: React.ReactNode;
  title: string;
  description?: string;
  formId: string;
  pending: boolean;
  formError: string | null;
  onSubmit: () => void;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  saveLabel?: string;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        title={title}
        description={description}
        footer={
          <div className="flex gap-2 sm:justify-end">
            <SheetClose asChild>
              <Button type="button" variant="secondary" className="flex-1 sm:flex-none">
                Cancel
              </Button>
            </SheetClose>
            <Button type="submit" form={formId} disabled={pending} variant={danger ? "danger" : "primary"} className="flex-1 sm:flex-none">
              {pending ? "Saving…" : saveLabel}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
          className="flex flex-col gap-4"
        >
          {formError && (
            <div role="alert" className="rounded-[8px] bg-danger-soft px-3 py-2 text-sm text-danger">
              {formError}
            </div>
          )}
          {children}
        </form>
      </SheetContent>
    </Sheet>
  );
}

export const savedToast = (msg = "Saved") => toast.success(msg);

export function AddressFields({
  prefix,
  value,
  onChange,
  errors,
}: {
  prefix: string;
  value: AddressInput;
  onChange: (v: AddressInput) => void;
  errors: Record<string, string>;
}) {
  const set = (k: keyof AddressInput, v: string) => onChange({ ...value, [k]: v });
  const e = (k: string) => errors[`${prefix}.${k}`];
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Address line 1" htmlFor={`${prefix}-l1`} error={e("line1")} className="sm:col-span-2">
        <Input id={`${prefix}-l1`} value={value.line1 ?? ""} onChange={(x) => set("line1", x.target.value)} placeholder="Flat, building" />
      </Field>
      <Field label="Address line 2" htmlFor={`${prefix}-l2`} error={e("line2")} className="sm:col-span-2">
        <Input id={`${prefix}-l2`} value={value.line2 ?? ""} onChange={(x) => set("line2", x.target.value)} placeholder="Area, landmark" />
      </Field>
      <Field label="City" htmlFor={`${prefix}-city`} error={e("city")}>
        <Input id={`${prefix}-city`} value={value.city ?? ""} onChange={(x) => set("city", x.target.value)} />
      </Field>
      <Field label="District" htmlFor={`${prefix}-district`} error={e("district")}>
        <Input id={`${prefix}-district`} value={value.district ?? ""} onChange={(x) => set("district", x.target.value)} />
      </Field>
      <Field label="State" htmlFor={`${prefix}-state`} error={e("stateCode")}>
        <Select id={`${prefix}-state`} value={value.stateCode ?? ""} onChange={(x) => set("stateCode", x.target.value)}>
          <option value="">Choose…</option>
          {INDIAN_STATES.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="PIN code" htmlFor={`${prefix}-pin`} error={e("pincode")}>
        <Input id={`${prefix}-pin`} inputMode="numeric" maxLength={6} value={value.pincode ?? ""} onChange={(x) => set("pincode", x.target.value.replace(/\D/g, ""))} />
      </Field>
    </div>
  );
}

export type ContactRow = { name: string; relationship: string; mobile: string };

export function EmergencyContactsFields({ value, onChange, errors }: { value: ContactRow[]; onChange: (v: ContactRow[]) => void; errors: Record<string, string> }) {
  const set = (i: number, k: keyof ContactRow, v: string) => onChange(value.map((c, j) => (j === i ? { ...c, [k]: v } : c)));
  return (
    <div className="flex flex-col gap-4">
      {value.length === 0 && <p className="text-sm text-fg-muted">No emergency contacts yet.</p>}
      {value.map((c, i) => (
        <fieldset key={i} className="flex flex-col gap-3 rounded-[8px] border border-border p-3">
          <div className="flex items-center justify-between">
            <legend className="text-sm font-medium">Contact {i + 1}</legend>
            <button
              type="button"
              className="inline-flex min-h-9 items-center gap-1 rounded-md px-2 text-sm text-danger hover:bg-danger-soft"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
              aria-label={`Remove contact ${i + 1}`}
            >
              <Trash2 className="size-4" /> Remove
            </button>
          </div>
          <Field label="Name" htmlFor={`ec-${i}-name`} required error={errors[`contacts.${i}.name`]}>
            <Input id={`ec-${i}-name`} value={c.name} onChange={(x) => set(i, "name", x.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Relationship" htmlFor={`ec-${i}-rel`} required error={errors[`contacts.${i}.relationship`]}>
              <Input id={`ec-${i}-rel`} value={c.relationship} onChange={(x) => set(i, "relationship", x.target.value)} placeholder="Spouse, father, friend…" list="ec-rel-options" />
            </Field>
            <Field label="Mobile" htmlFor={`ec-${i}-mob`} required error={errors[`contacts.${i}.mobile`]}>
              <Input id={`ec-${i}-mob`} inputMode="numeric" maxLength={10} value={c.mobile} onChange={(x) => set(i, "mobile", x.target.value.replace(/\D/g, ""))} />
            </Field>
          </div>
        </fieldset>
      ))}
      <datalist id="ec-rel-options">
        {["Spouse", "Father", "Mother", "Brother", "Sister", "Son", "Daughter", "Friend"].map((r) => (
          <option key={r} value={r} />
        ))}
      </datalist>
      {errors.contacts && <p className="text-xs text-danger">{errors.contacts}</p>}
      {value.length < 3 && (
        <Button type="button" variant="secondary" onClick={() => onChange([...value, { name: "", relationship: "", mobile: "" }])}>
          <Plus /> Add a contact
        </Button>
      )}
    </div>
  );
}
