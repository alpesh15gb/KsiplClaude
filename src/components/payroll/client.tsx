"use client";
// Payroll client helpers: action buttons, CSV import, small forms.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetTrigger, SheetClose } from "@/components/ui/sheet";
import { Field, Input, Textarea, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";

export type ActionResult<T = unknown> = { ok: true; data: T; message?: string } | { ok: false; status?: number; error: string; fieldErrors?: Record<string, string[] | undefined> };

/** Shows the result as a toast and refreshes the page on success. */
export function useRun() {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const go = React.useCallback(
    <T,>(p: () => Promise<ActionResult<T>>, after?: (r: ActionResult<T>) => void) =>
      new Promise<ActionResult<T>>((resolve) =>
        start(async () => {
          const r = await p();
          if (r.ok) {
            if (r.message) toast.success(r.message);
            router.refresh();
          } else toast.error(r.error);
          after?.(r);
          resolve(r);
        }),
      ),
    [router],
  );
  return { pending, go };
}

type BtnProps = React.ComponentProps<typeof Button>;

export function ActionButton({
  action,
  label,
  pendingLabel,
  confirm,
  variant,
  size,
  className,
  icon,
  onDone,
}: {
  action: () => Promise<ActionResult>;
  label: string;
  pendingLabel?: string;
  confirm?: { title: string; description: React.ReactNode; confirmLabel?: string; danger?: boolean };
  variant?: BtnProps["variant"];
  size?: BtnProps["size"];
  className?: string;
  icon?: React.ReactNode;
  onDone?: (r: ActionResult) => void;
}) {
  const { pending, go } = useRun();
  const btn = (
    <Button variant={variant} size={size} className={className} disabled={pending} onClick={confirm ? undefined : () => go(action, onDone)}>
      {icon}
      {pending ? (pendingLabel ?? "Working…") : label}
    </Button>
  );
  if (!confirm) return btn;
  return <ConfirmDialog trigger={btn} title={confirm.title} description={confirm.description} confirmLabel={confirm.confirmLabel ?? label} danger={confirm.danger} onConfirm={() => go(action, onDone).then(() => undefined)} />;
}

/** Paste or pick a CSV file and send it to an import action. */
export function CsvImportSheet({
  title,
  description,
  columns,
  example,
  action,
  trigger,
}: {
  title: string;
  description: string;
  columns: string;
  example: string;
  action: (csv: string) => Promise<ActionResult<{ skipped?: string[] }>>;
  trigger?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const [csv, setCsv] = React.useState("");
  const [skipped, setSkipped] = React.useState<string[]>([]);
  const { pending, go } = useRun();
  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setSkipped([]); } }}>
      <SheetTrigger asChild>
        {trigger ?? (
          <Button variant="secondary">
            <Upload aria-hidden /> Import CSV
          </Button>
        )}
      </SheetTrigger>
      <SheetContent
        title={title}
        description={description}
        footer={
          <div className="flex justify-end gap-2">
            <SheetClose asChild>
              <Button variant="secondary">Close</Button>
            </SheetClose>
            <Button
              disabled={pending || !csv.trim()}
              onClick={() =>
                go(() => action(csv), (r) => {
                  if (r.ok) {
                    const s = (r.data as { skipped?: string[] } | undefined)?.skipped ?? [];
                    setSkipped(s);
                    if (!s.length) { setOpen(false); setCsv(""); }
                  }
                })
              }
            >
              {pending ? "Importing…" : "Import"}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="rounded-[6px] bg-subtle p-3 text-xs text-fg-muted">
            <p className="font-medium text-fg">Columns, in this order</p>
            <p className="mt-1">{columns}</p>
            <p className="mt-2 font-medium text-fg">Example</p>
            <pre className="mt-1 overflow-x-auto font-mono whitespace-pre">{example}</pre>
          </div>
          <Field label="CSV file" htmlFor="csv-file">
            <Input
              id="csv-file"
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setCsv(await f.text());
              }}
            />
          </Field>
          <Field label="Or paste the rows" htmlFor="csv-text">
            <Textarea id="csv-text" rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} className="font-mono text-xs" />
          </Field>
          {skipped.length > 0 && (
            <div className="rounded-[10px] border border-warning/35 bg-warning-soft px-4 py-3 text-sm">
              <p className="font-medium">{skipped.length} {skipped.length === 1 ? "line was" : "lines were"} skipped</p>
              <ul className="mt-1 list-disc pl-5 text-xs">
                {skipped.slice(0, 12).map((s) => <li key={s}>{s}</li>)}
              </ul>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** A sheet with a few fields that posts to one action. */
export function FormSheet({
  title,
  description,
  trigger,
  submitLabel,
  fields,
  initial,
  action,
}: {
  title: string;
  description?: string;
  trigger: React.ReactNode;
  submitLabel: string;
  fields: { name: string; label: string; type?: "text" | "number" | "date" | "month" | "select" | "textarea"; options?: { value: string; label: string }[]; hint?: string; required?: boolean; step?: string }[];
  initial?: Record<string, string>;
  action: (values: Record<string, string>) => Promise<ActionResult>;
}) {
  const formId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [vals, setVals] = React.useState<Record<string, string>>(initial ?? {});
  const [errs, setErrs] = React.useState<Record<string, string[] | undefined>>({});
  const { pending, go } = useRun();
  const set = (k: string, v: string) => setVals((s) => ({ ...s, [k]: v }));
  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) { setVals(initial ?? {}); setErrs({}); } }}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        title={title}
        description={description}
        footer={
          <div className="flex justify-end gap-2">
            <SheetClose asChild>
              <Button variant="secondary">Cancel</Button>
            </SheetClose>
            <Button
              type="submit"
              form={formId}
              disabled={pending}
            >
              {pending ? "Saving…" : submitLabel}
            </Button>
          </div>
        }
      >
        <form
          id={formId}
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            go(() => action(vals), (r) => {
              if (r.ok) setOpen(false);
              else setErrs(r.fieldErrors ?? {});
            });
          }}
        >
          {fields.map((f) => {
            const id = `${formId}-${f.name}`;
            const common = { id, name: f.name, value: vals[f.name] ?? "", required: f.required, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set(f.name, e.target.value) };
            return (
              <Field key={f.name} label={f.label} htmlFor={id} hint={f.hint} error={errs[f.name]} required={f.required}>
                {f.type === "select" ? (
                  <Select {...common}>
                    {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                ) : f.type === "textarea" ? (
                  <Textarea rows={3} {...common} />
                ) : (
                  <Input type={f.type ?? "text"} inputMode={f.type === "number" ? "decimal" : undefined} step={f.step} {...common} />
                )}
              </Field>
            );
          })}
        </form>
      </SheetContent>
    </Sheet>
  );
}
