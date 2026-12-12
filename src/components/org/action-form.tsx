"use client";

import * as React from "react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea, Checkbox } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";

/** What every org server action returns (a service Result). */
export type ActionResult =
  | { ok: true; message?: string; data?: unknown }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]>; status?: number };

export type FormAction = (input: Record<string, unknown>) => Promise<ActionResult>;

/** Form → plain object. `name[]` fields become arrays; single checkboxes become booleans. */
export function formToObject(form: HTMLFormElement): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [rawKey, value] of new FormData(form).entries()) {
    if (typeof value !== "string") continue;
    if (rawKey.endsWith("[]")) {
      const k = rawKey.slice(0, -2);
      out[k] = [...((out[k] as string[]) ?? []), value];
    } else if (rawKey in out) {
      out[rawKey] = ([] as unknown[]).concat(out[rawKey], value);
    } else {
      out[rawKey] = value;
    }
  }
  for (const el of Array.from(form.elements)) {
    if (el instanceof HTMLInputElement && el.type === "checkbox" && el.name && !el.name.endsWith("[]")) out[el.name] = el.checked;
  }
  return out;
}

type FormState = { errors: Record<string, string[]>; pending: boolean; readOnly: boolean };
const FormCtx = React.createContext<FormState>({ errors: {}, pending: false, readOnly: false });
export const useFormState = () => React.useContext(FormCtx);

/** Runs a server action from a form, shows toasts and field errors. */
export function useActionForm(action: FormAction, opts: { extra?: Record<string, unknown>; onSuccess?: (r: ActionResult) => void } = {}) {
  const [errors, setErrors] = React.useState<Record<string, string[]>>({});
  const [pending, start] = React.useTransition();
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = { ...formToObject(e.currentTarget), ...opts.extra };
    start(async () => {
      try {
        const r = await action(data);
        if (r.ok) {
          setErrors({});
          toast.success(r.message ?? "Saved.");
          opts.onSuccess?.(r);
        } else {
          setErrors(r.fieldErrors ?? {});
          toast.error(r.error);
        }
      } catch {
        toast.error("Couldn't save. Check your connection and try again.");
      }
    });
  };
  return { errors, pending, onSubmit, setErrors };
}

export function FormProvider({ value, children }: { value: FormState; children: React.ReactNode }) {
  return <FormCtx.Provider value={value}>{children}</FormCtx.Provider>;
}

// ─── Field helpers (read errors from context) ──────────────────────────────

type Common = { name: string; label: string; hint?: string; required?: boolean; className?: string };

export function FormField({ name, label, hint, required, className, children }: Common & { children: React.ReactNode }) {
  const { errors } = useFormState();
  return (
    <Field label={label} htmlFor={`f-${name}`} hint={hint} error={errors[name]} required={required} className={className}>
      {children}
    </Field>
  );
}

export function TextField({
  name,
  label,
  hint,
  required,
  className,
  ...input
}: Common & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name"> & { ref?: React.Ref<HTMLInputElement> }) {
  const { errors, readOnly } = useFormState();
  return (
    <FormField name={name} label={label} hint={hint} required={required} className={className}>
      <Input id={`f-${name}`} name={name} aria-invalid={!!errors[name]} disabled={readOnly || input.disabled} {...input} />
    </FormField>
  );
}

export function TextAreaField({
  name,
  label,
  hint,
  required,
  className,
  ...input
}: Common & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "name">) {
  const { errors, readOnly } = useFormState();
  return (
    <FormField name={name} label={label} hint={hint} required={required} className={className}>
      <Textarea id={`f-${name}`} name={name} aria-invalid={!!errors[name]} disabled={readOnly || input.disabled} {...input} />
    </FormField>
  );
}

export type Option = { value: string; label: string; disabled?: boolean };

export function SelectField({
  name,
  label,
  hint,
  required,
  className,
  options,
  placeholder,
  ...select
}: Common & { options: Option[]; placeholder?: string } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "name">) {
  const { errors, readOnly } = useFormState();
  return (
    <FormField name={name} label={label} hint={hint} required={required} className={className}>
      <Select id={`f-${name}`} name={name} aria-invalid={!!errors[name]} disabled={readOnly || select.disabled} {...select}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

export function CheckField({ name, label, hint, className, ...input }: Omit<Common, "required"> & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name">) {
  const { errors, readOnly } = useFormState();
  const err = errors[name]?.[0];
  return (
    <div className={className}>
      <Checkbox name={name} label={label} disabled={readOnly || input.disabled} {...input} />
      {err ? <p className="text-xs text-danger">{err}</p> : hint ? <p className="text-xs text-fg-muted">{hint}</p> : null}
    </div>
  );
}

export function FormSection({ title, description, children, className }: { title: string; description?: string; children: React.ReactNode; className?: string }) {
  return (
    <fieldset className={cn("flex flex-col gap-4", className)}>
      <div>
        <legend className="text-sm font-semibold">{title}</legend>
        {description && <p className="mt-0.5 text-xs text-fg-muted">{description}</p>}
      </div>
      {children}
    </fieldset>
  );
}

// ─── Drawer form ───────────────────────────────────────────────────────────

/**
 * Side drawer (bottom sheet on phones) holding one add/edit form. Fields go
 * in children; `secondary` holds deactivate/delete buttons for the footer.
 */
export function EntityDrawer({
  open,
  onOpenChange,
  title,
  description,
  action,
  extra,
  submitLabel = "Save",
  secondary,
  readOnly = false,
  children,
  after,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: string;
  action: FormAction;
  extra?: Record<string, unknown>;
  submitLabel?: string;
  secondary?: React.ReactNode;
  readOnly?: boolean;
  children: React.ReactNode;
  /** Rendered below the form, e.g. a sub-list with its own small forms. */
  after?: React.ReactNode;
  onSaved?: (r: ActionResult) => void;
}) {
  const formId = React.useId();
  const { errors, pending, onSubmit, setErrors } = useActionForm(action, {
    extra,
    onSuccess: (r) => {
      onSaved?.(r);
      onOpenChange(false);
    },
  });
  React.useEffect(() => {
    if (open) setErrors({});
  }, [open, setErrors]);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {open && (
        <SheetContent
          title={title}
          description={description}
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-2">{secondary}</div>
              {readOnly ? (
                <Button variant="secondary" type="button" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
              ) : (
                <Button type="submit" form={formId} disabled={pending}>
                  {pending ? "Saving…" : submitLabel}
                </Button>
              )}
            </div>
          }
        >
          <FormProvider value={{ errors, pending, readOnly }}>
            <form id={formId} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
              {children}
            </form>
          </FormProvider>
          {after}
        </SheetContent>
      )}
    </Sheet>
  );
}

/** Button that asks for confirmation, runs an action and toasts the result. */
export function ConfirmAction({
  label,
  title,
  description,
  confirmLabel,
  danger,
  variant = "secondary",
  size = "default",
  run,
  onDone,
}: {
  label: string;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  danger?: boolean;
  variant?: "secondary" | "danger" | "tertiary" | "ghost";
  size?: "default" | "sm";
  run: () => Promise<ActionResult>;
  onDone?: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button type="button" variant={variant} size={size} className={danger && variant !== "danger" ? "text-danger" : undefined}>
          {label}
        </Button>
      }
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      danger={danger}
      onConfirm={async () => {
        try {
          const r = await run();
          if (r.ok) {
            toast.success(r.message ?? "Done.");
            setOpen(false);
            onDone?.();
          } else {
            toast.error(r.error);
            setOpen(false);
          }
        } catch {
          toast.error("That didn't go through. Check your connection and try again.");
        }
      }}
    />
  );
}

/**
 * Deactivate / reactivate / delete buttons for a master row (spec §4.3:
 * delete only when unused, otherwise deactivate).
 */
export function LifecycleActions({
  name,
  active,
  inUse,
  setActive,
  remove,
  onDone,
  usedNote = "It's used on other records, so it can't be deleted.",
}: {
  name: string;
  active: boolean;
  inUse: boolean;
  setActive: (active: boolean) => Promise<ActionResult>;
  remove: () => Promise<ActionResult>;
  onDone: () => void;
  usedNote?: string;
}) {
  return (
    <>
      {active ? (
        <ConfirmAction
          label="Deactivate"
          title={`Deactivate ${name}?`}
          description={`${inUse ? usedNote + " " : ""}It will disappear from pickers but stay on past records and reports, marked "(inactive)". You can reactivate it any time.`}
          confirmLabel="Deactivate"
          run={() => setActive(false)}
          onDone={onDone}
        />
      ) : (
        <ConfirmAction label="Reactivate" title={`Reactivate ${name}?`} description="It will show up in pickers again." confirmLabel="Reactivate" run={() => setActive(true)} onDone={onDone} />
      )}
      {!inUse && (
        <ConfirmAction
          label="Delete"
          danger
          title={`Delete ${name}?`}
          description="Nothing uses it yet, so it will be removed for good."
          confirmLabel="Delete"
          run={remove}
          onDone={onDone}
        />
      )}
    </>
  );
}
