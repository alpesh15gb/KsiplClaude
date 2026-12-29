"use client";

// QS register screens: add / edit an item (bill, work order, program, report,
// meeting), move it to another stage, and the filter bar.
import * as React from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { createQsItemAction, setQsStageAction, updateQsItemAction } from "@/app/(app)/timesheets/actions";
import { QS_KINDS, QS_KIND_DEFS, qsStages, type QsKind } from "@/shared/qs";

type Lookups = { projects: { id: string; code: string; name: string }[]; people: { id: string; name: string; code: string }[]; me: string | null };

export type QsItemFormValue = {
  id?: string;
  projectId: string;
  kind: string;
  refNo: string | null;
  title: string;
  party: string | null;
  amountPaise: number | null;
  certifiedPaise: number | null;
  stage: string;
  periodLabel: string | null;
  dueDate: string | null;
  meetingAt: string | null;
  ownerEmployeeId: string | null;
  notes: string | null;
  actionPoints: string | null;
};

const rupees = (p: number | null) => (p === null || p === undefined ? "" : String(Math.round(p) / 100));

/** "2026-12-29T10:30" in IST for a datetime-local box. */
function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
}
function fromLocalInput(v: string) {
  return v ? `${v}:00+05:30` : null;
}

export function QsItemButton({ lookups, item, defaultKind, defaultProjectId, label }: { lookups: Lookups; item?: QsItemFormValue; defaultKind?: string; defaultProjectId?: string; label?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant={item ? "secondary" : "primary"} onClick={() => setOpen(true)}>
        {item ? <Pencil /> : <Plus />} {label ?? (item ? "Edit" : "Add to register")}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>{open && <QsItemForm lookups={lookups} item={item} defaultKind={defaultKind} defaultProjectId={defaultProjectId} onDone={() => setOpen(false)} />}</Sheet>
    </>
  );
}

function QsItemForm({ lookups, item, defaultKind, defaultProjectId, onDone }: { lookups: Lookups; item?: QsItemFormValue; defaultKind?: string; defaultProjectId?: string; onDone: () => void }) {
  const router = useRouter();
  const editing = !!item?.id;
  const [kind, setKind] = React.useState<QsKind>((item?.kind ?? defaultKind ?? "RA_BILL") as QsKind);
  const def = QS_KIND_DEFS[kind];
  const [v, setV] = React.useState({
    projectId: item?.projectId ?? defaultProjectId ?? "",
    refNo: item?.refNo ?? "",
    title: item?.title ?? "",
    party: item?.party ?? "",
    amount: rupees(item?.amountPaise ?? null),
    certified: rupees(item?.certifiedPaise ?? null),
    stage: item?.stage ?? "",
    periodLabel: item?.periodLabel ?? "",
    dueDate: item?.dueDate ?? "",
    meetingAt: toLocalInput(item?.meetingAt ?? null),
    ownerEmployeeId: item?.ownerEmployeeId ?? lookups.me ?? "",
    notes: item?.notes ?? "",
    actionPoints: item?.actionPoints ?? "",
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [pending, start] = React.useTransition();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));

  const save = () => {
    const errs: Record<string, string> = {};
    if (!v.projectId) errs.projectId = "Pick the project.";
    if (!v.title.trim()) errs.title = "Give it a name.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const payload = {
      projectId: v.projectId,
      kind,
      refNo: v.refNo,
      title: v.title,
      party: v.party,
      amount: def.hasAmount ? v.amount : null,
      certified: def.hasAmount ? v.certified : null,
      stage: v.stage || null,
      periodLabel: v.periodLabel,
      dueDate: v.dueDate || null,
      meetingAt: def.meeting ? fromLocalInput(v.meetingAt) : null,
      ownerEmployeeId: v.ownerEmployeeId || null,
      notes: v.notes,
      actionPoints: def.meeting ? v.actionPoints : null,
    };
    start(async () => {
      const r = editing ? await updateQsItemAction(item!.id!, { ...payload, kind: undefined }) : await createQsItemAction(payload);
      if (r.ok) {
        toast.success(r.message ?? "Saved.");
        onDone();
        router.refresh();
      } else {
        toast.error(r.error);
        setErrors(Object.fromEntries(Object.entries(r.fieldErrors ?? {}).map(([k, x]) => [k, x[0]])));
      }
    });
  };

  return (
    <SheetContent
      title={editing ? `Edit ${def.short.toLowerCase()}` : "Add to the QS register"}
      description={def.hint}
      footer={
        <Button className="w-full sm:ml-auto sm:w-auto" onClick={save} disabled={pending}>
          {pending ? "Saving…" : editing ? "Save changes" : "Add"}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {!editing && (
          <Field label="Type" htmlFor="qi-kind" required>
            <Select id="qi-kind" value={kind} onChange={(e) => setKind(e.target.value as QsKind)}>
              {QS_KINDS.filter((k) => !QS_KIND_DEFS[k].itemOptional).map((k) => (
                <option key={k} value={k}>
                  {QS_KIND_DEFS[k].label}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Project" htmlFor="qi-project" required error={errors.projectId}>
          <Select id="qi-project" value={v.projectId} onChange={set("projectId")} aria-invalid={!!errors.projectId}>
            <option value="">Pick the project</option>
            {lookups.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
          <Field label="Number" htmlFor="qi-ref" hint="Optional" error={errors.refNo}>
            <Input id="qi-ref" value={v.refNo} onChange={set("refNo")} maxLength={60} placeholder={kind === "RA_BILL" ? "RA-07" : kind === "WORK_ORDER" ? "WO-112" : ""} />
          </Field>
          <Field label="Name" htmlFor="qi-title" required error={errors.title}>
            <Input id="qi-title" value={v.title} onChange={set("title")} maxLength={200} />
          </Field>
        </div>
        {def.partyLabel && (
          <Field label={def.partyLabel} htmlFor="qi-party" hint="Optional">
            <Input id="qi-party" value={v.party} onChange={set("party")} maxLength={120} />
          </Field>
        )}
        {def.hasAmount && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={kind === "WORK_ORDER" ? "Order value (₹)" : "Bill amount (₹)"} htmlFor="qi-amount" hint="12,50,000 or 12.5 L" error={errors.amount}>
              <Input id="qi-amount" value={v.amount} onChange={set("amount")} inputMode="decimal" maxLength={30} />
            </Field>
            {kind !== "WORK_ORDER" && (
              <Field label="Certified amount (₹)" htmlFor="qi-cert" hint="Once checked" error={errors.certified}>
                <Input id="qi-cert" value={v.certified} onChange={set("certified")} inputMode="decimal" maxLength={30} />
              </Field>
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Stage" htmlFor="qi-stage">
            <Select id="qi-stage" value={v.stage || qsStages(kind)[0].key} onChange={set("stage")}>
              {qsStages(kind).map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={def.meeting ? "Follow-up by" : "Due date"} htmlFor="qi-due" hint="Optional" error={errors.dueDate}>
            <Input id="qi-due" type="date" value={v.dueDate} onChange={set("dueDate")} />
          </Field>
        </div>
        {def.meeting ? (
          <Field label="Meeting date and time" htmlFor="qi-meet" hint="Optional" error={errors.meetingAt}>
            <Input id="qi-meet" type="datetime-local" value={v.meetingAt} onChange={set("meetingAt")} className="sm:max-w-64" />
          </Field>
        ) : (
          <Field label="Period" htmlFor="qi-period" hint="Optional, e.g. Nov 2026 or up to 15 Dec">
            <Input id="qi-period" value={v.periodLabel} onChange={set("periodLabel")} maxLength={60} />
          </Field>
        )}
        <Field label="Looks after it" htmlFor="qi-owner" hint="Optional">
          <Select id="qi-owner" value={v.ownerEmployeeId} onChange={set("ownerEmployeeId")}>
            <option value="">Nobody yet</option>
            {lookups.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code})
              </option>
            ))}
          </Select>
        </Field>
        <Field label={def.meeting ? "Minutes" : "Notes"} htmlFor="qi-notes" hint="Optional">
          <Textarea id="qi-notes" value={v.notes} onChange={set("notes")} maxLength={4000} className="min-h-20" />
        </Field>
        {def.meeting && (
          <Field label="Action points" htmlFor="qi-actions" hint="One per line: what, who, by when">
            <Textarea id="qi-actions" value={v.actionPoints} onChange={set("actionPoints")} maxLength={4000} className="min-h-24" />
          </Field>
        )}
      </div>
    </SheetContent>
  );
}

/** Move an item to another stage, with an optional note. */
export function QsStageControl({ itemId, kind, stage }: { itemId: string; kind: string; stage: string }) {
  const router = useRouter();
  const [next, setNext] = React.useState(stage);
  const [note, setNote] = React.useState("");
  const [pending, start] = React.useTransition();
  const stages = qsStages(kind as QsKind);
  const save = () =>
    start(async () => {
      const r = await setQsStageAction(itemId, next, note.trim() || null);
      if (r.ok) {
        toast.success(next === stage ? "Note added." : "Stage updated.");
        setNote("");
        router.refresh();
      } else toast.error(r.error);
    });
  return (
    <div className="flex flex-col gap-3">
      <Field label="Stage" htmlFor="qs-next">
        <Select id="qs-next" value={next} onChange={(e) => setNext(e.target.value)}>
          {stages.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
              {s.key === stage ? " (now)" : ""}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Note" htmlFor="qs-note" hint="Optional, e.g. client asked for revised measurement sheet">
        <Input id="qs-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
      </Field>
      <Button onClick={save} disabled={pending || (next === stage && !note.trim())} className="self-start">
        {pending ? "Saving…" : next === stage ? "Add note" : "Move to this stage"}
      </Button>
    </div>
  );
}
