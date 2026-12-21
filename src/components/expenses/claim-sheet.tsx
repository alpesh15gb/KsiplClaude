"use client";
// Claim an expense: the form and the bill go to /expenses/claim in one request.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger, SheetClose } from "@/components/ui/sheet";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";

type Opt = { value: string; label: string };

export function ClaimSheet({ trigger, categories, sites, siteCash, today }: { trigger: React.ReactNode; categories: Opt[]; sites: Opt[]; siteCash: Opt[]; today: string }) {
  const router = useRouter();
  const formId = React.useId();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [errs, setErrs] = React.useState<Record<string, string[] | undefined>>({});

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    try {
      const res = await fetch("/expenses/claim", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as { ok: boolean; error?: string; message?: string; fieldErrors?: Record<string, string[]> } | null;
      if (body?.ok) {
        toast.success(body.message ?? "Claim sent");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(body?.error ?? "Couldn't send the claim. Please try again.");
        setErrs(body?.fieldErrors ?? {});
      }
    } catch {
      toast.error("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (o) setErrs({}); }}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        title="Claim an expense"
        description="Add a photo or PDF of the bill, up to 5 MB. Your supervisor approves it."
        footer={
          <div className="flex justify-end gap-2">
            <SheetClose asChild><Button variant="secondary">Cancel</Button></SheetClose>
            <Button type="submit" form={formId} disabled={pending}>{pending ? "Sending…" : "Send claim"}</Button>
          </div>
        }
      >
        <form id={formId} className="flex flex-col gap-4" onSubmit={submit}>
          <Field label="What was it for" htmlFor={`${formId}-cat`} required error={errs.category}>
            <Select id={`${formId}-cat`} name="category" defaultValue={categories[0]?.value}>
              {categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date spent" htmlFor={`${formId}-date`} required error={errs.spentOn}>
              <Input id={`${formId}-date`} name="spentOn" type="date" max={today} defaultValue={today} required />
            </Field>
            <Field label="Amount (₹)" htmlFor={`${formId}-amt`} required error={errs.amount}>
              <Input id={`${formId}-amt`} name="amount" type="number" inputMode="decimal" min="1" step="0.01" required />
            </Field>
          </div>
          {siteCash.length > 0 && (
            <Field label="Paid from site cash" htmlFor={`${formId}-cash`} hint="Pick it if you paid out of cash the company gave you for a site" error={errs.advanceId}>
              <Select id={`${formId}-cash`} name="advanceId" defaultValue="">
                <option value="">No, I paid it myself</option>
                {siteCash.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </Select>
            </Field>
          )}
          {sites.length > 0 && (
            <Field label="Site" htmlFor={`${formId}-site`} hint="So the cost goes to the right site" error={errs.projectId}>
              <Select id={`${formId}-site`} name="projectId" defaultValue="">
                <option value="">Not for a site</option>
                {sites.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Description" htmlFor={`${formId}-desc`} required hint="Say what you bought or where you went" error={errs.description}>
            <Textarea id={`${formId}-desc`} name="description" rows={2} required minLength={3} maxLength={300} />
          </Field>
          <Field label="Bill" htmlFor={`${formId}-file`} hint="Photo or PDF" error={errs.file}>
            <Input id={`${formId}-file`} name="file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" />
          </Field>
        </form>
      </SheetContent>
    </Sheet>
  );
}
