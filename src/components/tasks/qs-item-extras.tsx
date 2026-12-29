"use client";

// QS item page panels: action points (who, by when, done), files on the item,
// and a work order's billing (value, billed, certified, left to bill).
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, FileText, Paperclip, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { addQsPointAction, deleteQsFileAction, deleteQsPointAction, updateQsPointAction } from "@/app/(app)/timesheets/actions";
import { formatShortDate } from "@/components/tasks/shared";
import { formatAmountShort } from "@/shared/qs";

type Person = { id: string; name: string; code: string };
export type ItemPoint = { id: string; text: string; ownerEmployeeId: string | null; owner: string | null; dueDate: string | null; overdue: boolean; done: boolean; doneAt: string | null; doneBy: string | null; fromTimesheet: boolean };
export type ItemFile = { id: string; fileName: string; mimeType: string; sizeBytes: number; note: string | null; by: string | null; at: string; uploadedById: string };
export type Billing = { bills: number; billedPaise: number; certifiedPaise: number; paidPaise: number; valuePaise: number | null; balancePaise: number | null; overBilled: boolean };

export function PointsPanel({ itemId, points, people, me, canEdit }: { itemId: string; points: ItemPoint[]; people: Person[] | null; me: string | null; canEdit: boolean }) {
  const router = useRouter();
  const [text, setText] = React.useState("");
  const [owner, setOwner] = React.useState("");
  const [due, setDue] = React.useState("");
  const [pending, start] = React.useTransition();
  const open = points.filter((p) => !p.done).length;
  const add = () => {
    if (!text.trim()) return toast.error("Say what needs to be done.");
    start(async () => {
      const r = await addQsPointAction(itemId, { text, ownerEmployeeId: owner || null, dueDate: due || null });
      if (r.ok) {
        toast.success(r.message ?? "Added.");
        setText("");
        setDue("");
        router.refresh();
      } else toast.error(r.error);
    });
  };
  const toggle = (p: ItemPoint) =>
    start(async () => {
      const r = await updateQsPointAction(p.id, { done: !p.done });
      if (r.ok) router.refresh();
      else toast.error(r.error);
    });
  const remove = (p: ItemPoint) =>
    start(async () => {
      const r = await deleteQsPointAction(p.id);
      if (r.ok) router.refresh();
      else toast.error(r.error);
    });
  return (
    <Card>
      <CardHeader title="Action points" description={points.length ? `${open} open of ${points.length}` : "Who does what, by when"} />
      {points.length > 0 && (
        <ul className="divide-y divide-border">
          {points.map((p) => {
            const mine = !!me && p.ownerEmployeeId === me;
            return (
              <li key={p.id} className="flex items-start gap-3 px-4 py-2.5">
                {(canEdit || mine) && (
                  <button
                    type="button"
                    onClick={() => toggle(p)}
                    disabled={pending}
                    aria-label={p.done ? `Open "${p.text}" again` : `Mark "${p.text}" done`}
                    className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border ${p.done ? "border-success bg-success text-white" : "border-border hover:border-primary"}`}
                  >
                    {p.done ? <Check className="size-4" aria-hidden /> : null}
                  </button>
                )}
                <div className="min-w-0 flex-1 text-sm">
                  <div className={p.done ? "text-fg-muted line-through" : ""}>{p.text}</div>
                  <div className="text-xs text-fg-muted">
                    {p.owner ?? "Nobody yet"}
                    {p.dueDate ? <span className={p.overdue ? "font-medium text-danger" : ""}> · by {formatShortDate(p.dueDate, true)}{p.overdue ? " (late)" : ""}</span> : null}
                    {p.done && (
                      <>
                        {" "}
                        · done{p.doneBy ? ` by ${p.doneBy}` : ""}
                        {p.doneAt ? ` on ${formatShortDate(p.doneAt.slice(0, 10), true)}` : ""}
                        {p.fromTimesheet ? " from a timesheet line" : ""}
                      </>
                    )}
                  </div>
                </div>
                {canEdit && (
                  <button type="button" onClick={() => remove(p)} disabled={pending} aria-label={`Remove "${p.text}"`} className="flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-subtle hover:text-danger">
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && people && (
        <div className="flex flex-col gap-3 border-t border-border p-4">
          <Field label="New action point" htmlFor="ap-text">
            <Input id="ap-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="e.g. Send revised BOQ for extra items" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Who" htmlFor="ap-owner">
              <Select id="ap-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
                <option value="">Nobody yet</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.code})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="By when" htmlFor="ap-due">
              <Input id="ap-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </Field>
          </div>
          <Button variant="secondary" className="self-start" onClick={add} disabled={pending}>
            {pending ? "Saving…" : "Add action point"}
          </Button>
        </div>
      )}
      {!points.length && !canEdit && <p className="px-4 pb-4 text-sm text-fg-muted">No action points.</p>}
    </Card>
  );
}

const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function FilesPanel({ itemId, files, canAdd, canRemoveAll, meUserId }: { itemId: string; files: ItemFile[]; canAdd: boolean; canRemoveAll: boolean; meUserId: string }) {
  const router = useRouter();
  const input = React.useRef<HTMLInputElement>(null);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [pending, start] = React.useTransition();
  const upload = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) return toast.error("The file is too large. It can be at most 10 MB.");
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", f);
      fd.set("itemId", itemId);
      if (note.trim()) fd.set("note", note.trim());
      const res = await fetch("/timesheets/qs/files/upload", { method: "POST", body: fd });
      const r = (await res.json().catch(() => null)) as { ok: boolean; error?: string; message?: string } | null;
      if (r?.ok) {
        toast.success(r.message ?? "File added.");
        setNote("");
        router.refresh();
      } else toast.error(r?.error ?? "Couldn't save the file. Please try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const remove = (f: ItemFile) =>
    start(async () => {
      const r = await deleteQsFileAction(f.id);
      if (r.ok) router.refresh();
      else toast.error(r.error);
    });
  return (
    <Card>
      <CardHeader title="Files" description="Measurement sheets, bill copies, signed minutes" />
      {files.length > 0 ? (
        <ul className="divide-y divide-border">
          {files.map((f) => (
            <li key={f.id} className="flex items-start gap-3 px-4 py-2.5">
              <FileText className="mt-0.5 size-4 shrink-0 text-fg-muted" aria-hidden />
              <div className="min-w-0 flex-1 text-sm">
                <a href={`/timesheets/qs/files/${f.id}`} target="_blank" rel="noopener" className="break-all font-medium text-primary hover:underline">
                  {f.fileName}
                </a>
                <div className="text-xs text-fg-muted">
                  {size(f.sizeBytes)} · {f.by ?? "Someone"} · {formatShortDate(f.at.slice(0, 10), true)}
                  {f.note ? ` · ${f.note}` : ""}
                </div>
              </div>
              {(canRemoveAll || f.uploadedById === meUserId) && (
                <button type="button" onClick={() => remove(f)} disabled={pending} aria-label={`Remove ${f.fileName}`} className="flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-subtle hover:text-danger">
                  <Trash2 className="size-4" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 pb-2 text-sm text-fg-muted">No files yet.</p>
      )}
      {canAdd && (
        <div className="flex flex-col gap-3 border-t border-border p-4">
          <Field label="What is it" htmlFor="qf-note" hint="Optional, e.g. JMR for slab, client-signed">
            <Input id="qf-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
          <input ref={input} type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.webp,.xlsx,.xls,.docx,.doc" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} aria-label="Choose a file" />
          <Button variant="secondary" className="self-start" onClick={() => input.current?.click()} disabled={busy}>
            <Paperclip /> {busy ? "Uploading…" : "Attach a file"}
          </Button>
          <p className="text-xs text-fg-muted">PDF, photo, Excel or Word, up to 10 MB.</p>
        </div>
      )}
    </Card>
  );
}

type BillRow = { id: string; kindLabel: string; label: string; stageLabel: string; amountPaise: number | null; certifiedPaise: number | null; periodLabel: string | null; cancelled: boolean };

/** On a work order: its value against what's been billed. On a bill: the order it's against. */
export function BillingPanel({ isWorkOrder, billing, workOrder, bills }: { isWorkOrder: boolean; billing: Billing | null; workOrder: { id: string; label: string; party: string | null } | null; bills: BillRow[] }) {
  if (!billing && !workOrder) return null;
  const pct = billing?.valuePaise ? Math.min(100, Math.round((billing.billedPaise / billing.valuePaise) * 100)) : null;
  return (
    <Card>
      <CardHeader title={isWorkOrder ? "Billing against this order" : "Against work order"} />
      {!isWorkOrder && workOrder && (
        <div className="px-4 pb-3 text-sm">
          <Link href={`/timesheets/qs/${workOrder.id}`} className="font-medium text-primary hover:underline">
            {workOrder.label}
          </Link>
          {workOrder.party && <span className="text-fg-muted"> · {workOrder.party}</span>}
        </div>
      )}
      {billing && (
        <div className="flex flex-col gap-3 px-4 pb-4">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <div className="text-xs text-fg-muted">Order value</div>
              <div className="font-semibold tnum">{billing.valuePaise === null ? "Not set" : formatAmountShort(billing.valuePaise)}</div>
            </div>
            <div>
              <div className="text-xs text-fg-muted">Billed so far ({billing.bills})</div>
              <div className="font-semibold tnum">{formatAmountShort(billing.billedPaise)}</div>
            </div>
            <div>
              <div className="text-xs text-fg-muted">Certified</div>
              <div className="font-semibold tnum">{formatAmountShort(billing.certifiedPaise)}</div>
            </div>
            <div>
              <div className="text-xs text-fg-muted">Left to bill</div>
              <div className={`font-semibold tnum ${billing.overBilled ? "text-danger" : ""}`}>{billing.balancePaise === null ? "–" : formatAmountShort(billing.balancePaise)}</div>
            </div>
          </div>
          {pct !== null && (
            <div className="h-2 overflow-hidden rounded-full bg-subtle" role="img" aria-label={`${pct}% of the order billed`}>
              <div className={`h-full ${billing.overBilled ? "bg-danger" : "bg-primary"}`} style={{ width: `${pct}%` }} />
            </div>
          )}
          {billing.overBilled && <p className="text-sm font-medium text-danger">Billed past the order value. Check the bills or amend the order.</p>}
        </div>
      )}
      {isWorkOrder && bills.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {bills.map((b) => (
            <li key={b.id} className="flex items-start justify-between gap-3 px-4 py-2 text-sm">
              <Link href={`/timesheets/qs/${b.id}`} className={`min-w-0 hover:text-primary ${b.cancelled ? "text-fg-muted line-through" : ""}`}>
                {b.kindLabel} · {b.label}
                <span className="block text-xs text-fg-muted">
                  {b.stageLabel}
                  {b.periodLabel ? ` · ${b.periodLabel}` : ""}
                </span>
              </Link>
              <span className="shrink-0 text-right tnum">
                {formatAmountShort(b.amountPaise)}
                {b.certifiedPaise !== null && <span className="block text-xs text-fg-muted">cert. {formatAmountShort(b.certifiedPaise)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

