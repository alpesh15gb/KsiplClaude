"use client";
// Upload (or replace) an employee document: the file goes to /documents/upload.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetClose } from "@/components/ui/sheet";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";

export function UploadSheet({
  employeeId,
  types,
  expiring,
  trigger,
  title,
  replaces,
  initialType,
  byHr,
}: {
  employeeId: string;
  types: { value: string; label: string }[];
  expiring: string[];
  trigger: React.ReactNode;
  title: string;
  replaces?: string;
  initialType?: string;
  byHr: boolean;
}) {
  const router = useRouter();
  const formId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [type, setType] = React.useState(initialType ?? types[0]?.value ?? "");
  const [pending, setPending] = React.useState(false);
  const [errs, setErrs] = React.useState<Record<string, string[] | undefined>>({});
  const needsExpiry = expiring.includes(type);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    form.set("employeeId", employeeId);
    if (replaces) form.set("replaces", replaces);
    setPending(true);
    try {
      const res = await fetch("/documents/upload", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as { ok: boolean; error?: string; message?: string; fieldErrors?: Record<string, string[]> } | null;
      if (body?.ok) {
        toast.success(body.message ?? "Uploaded");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(body?.error ?? "Couldn't upload that. Please try again.");
        setErrs(body?.fieldErrors ?? {});
      }
    } catch {
      toast.error("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) { setErrs({}); setType(initialType ?? types[0]?.value ?? ""); } }}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        title={title}
        description={byHr ? "PDF or photo, up to 5 MB. Files are stored encrypted." : "PDF or photo, up to 5 MB. HR checks it before it counts."}
        footer={
          <div className="flex justify-end gap-2">
            <SheetClose asChild><Button variant="secondary">Cancel</Button></SheetClose>
            <Button type="submit" form={formId} disabled={pending}>{pending ? "Uploading…" : "Upload"}</Button>
          </div>
        }
      >
        <form id={formId} className="flex flex-col gap-4" onSubmit={submit}>
          <Field label="Kind of document" htmlFor={`${formId}-type`} required error={errs.type}>
            <Select id={`${formId}-type`} name="type" value={type} onChange={(e) => setType(e.target.value)} disabled={!!replaces}>
              {types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
            {replaces && <input type="hidden" name="type" value={type} />}
          </Field>
          <Field label="Name on the list" htmlFor={`${formId}-title`} hint="Leave blank to use the kind, or say which one, like B.Tech degree" error={errs.title}>
            <Input id={`${formId}-title`} name="title" />
          </Field>
          <Field label="Document number" htmlFor={`${formId}-number`} hint="Only the last 4 characters are kept" error={errs.number}>
            <Input id={`${formId}-number`} name="number" autoComplete="off" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Issued on" htmlFor={`${formId}-issued`} error={errs.issuedOn}>
              <Input id={`${formId}-issued`} name="issuedOn" type="date" />
            </Field>
            <Field label="Valid until" htmlFor={`${formId}-expires`} required={needsExpiry} hint={needsExpiry ? "You'll be reminded before it runs out" : undefined} error={errs.expiresOn}>
              <Input id={`${formId}-expires`} name="expiresOn" type="date" required={needsExpiry} />
            </Field>
          </div>
          <Field label="File" htmlFor={`${formId}-file`} required error={errs.file}>
            <Input id={`${formId}-file`} name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required />
          </Field>
          <Field label="Note" htmlFor={`${formId}-note`} error={errs.note}>
            <Textarea id={`${formId}-note`} name="note" rows={2} />
          </Field>
        </form>
      </SheetContent>
    </Sheet>
  );
}
