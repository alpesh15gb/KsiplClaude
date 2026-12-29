"use client";

// QS fields of a timesheet line: project, kind of work (RA bill, work order,
// measurement, program, report, meeting...), the register item, and the
// stage the work moved the item to. Includes a small "add to register" form
// so a new bill or work order can be logged without leaving the sheet.
import * as React from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { createQsItemAction } from "@/app/(app)/timesheets/actions";
import { QS_KINDS, QS_KIND_DEFS, qsItemLabel, qsStages, stageLabel, type QsKind } from "@/shared/qs";
import type { ProjectLite } from "./timesheet-common";
export { QsKindChip } from "./timesheet-qs-tone";

export type QsItemLite = { id: string; projectId: string; kind: string; refNo: string | null; title: string; stage: string; party: string | null };

export type QsValue = { projectId: string; kind: QsKind | ""; itemId: string; stage: string };

export type QsPointLite = { id: string; itemId: string; text: string; dueDate: string | null; overdue: boolean; done: boolean; doneEntryId: string | null; item: { id: string; label: string } };

/** Meeting action points on this person: tick the ones this line's work finished. */
export function QsPointChecks({ points, entryId, itemId, value, onChange }: { points: QsPointLite[]; entryId: string | null; itemId: string; value: string[]; onChange: (ids: string[]) => void }) {
  const closedHere = points.filter((p) => p.done && entryId && p.doneEntryId === entryId);
  const open = points.filter((p) => !p.done).sort((a, b) => Number(b.itemId === itemId) - Number(a.itemId === itemId));
  if (!open.length && !closedHere.length) return null;
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-[13px] leading-[18px] font-medium">Action points this work finished</legend>
      {closedHere.map((p) => (
        <div key={p.id} className="flex items-start gap-2 text-sm text-fg-muted">
          <input type="checkbox" checked disabled className="mt-0.5 size-4" aria-label={p.text} />
          <span>
            <span className="line-through">{p.text}</span> <span className="text-xs">· done with this line</span>
          </span>
        </div>
      ))}
      {open.slice(0, 12).map((p) => (
        <label key={p.id} className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" checked={value.includes(p.id)} onChange={() => toggle(p.id)} className="mt-0.5 size-4" />
          <span>
            {p.text}
            <span className="block text-xs text-fg-muted">
              {p.item.label}
              {p.dueDate ? <span className={p.overdue ? "font-medium text-danger" : ""}> · by {p.dueDate}</span> : null}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function QsEntryFields({
  value,
  onChange,
  projects,
  items,
  errors,
  onItemAdded,
}: {
  value: QsValue;
  onChange: (v: QsValue) => void;
  projects: ProjectLite[];
  items: QsItemLite[];
  errors: Record<string, string>;
  onItemAdded: (item: QsItemLite) => void;
}) {
  const [adding, setAdding] = React.useState(false);
  const kind = value.kind || null;
  const def = kind ? QS_KIND_DEFS[kind] : null;
  const choices = items.filter((i) => (!value.projectId || i.projectId === value.projectId) && (!kind || i.kind === kind));
  const item = items.find((i) => i.id === value.itemId) ?? null;
  const set = (patch: Partial<QsValue>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-5">
      <Field label="Project" htmlFor="qs-project" required error={errors.projectId}>
        <Select
          id="qs-project"
          value={value.projectId}
          onChange={(e) => {
            const pid = e.target.value;
            set({ projectId: pid, itemId: item && item.projectId !== pid ? "" : value.itemId, stage: item && item.projectId !== pid ? "" : value.stage });
          }}
          aria-invalid={!!errors.projectId}
        >
          <option value="">Pick the project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.code})
            </option>
          ))}
        </Select>
      </Field>

      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] leading-[18px] font-medium">
          Type of work <span className="text-danger">*</span>
        </span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Type of work">
          {QS_KINDS.map((k) => {
            const on = value.kind === k;
            return (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={on}
                title={QS_KIND_DEFS[k].hint}
                onClick={() => set({ kind: k, itemId: item && item.kind !== k ? "" : value.itemId, stage: item && item.kind !== k ? "" : value.stage })}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-full border px-3.5 text-sm transition-colors lg:min-h-9",
                  on ? "border-primary bg-primary text-white" : "border-border bg-surface hover:border-primary/50 hover:bg-primary-soft",
                )}
              >
                {QS_KIND_DEFS[k].short}
              </button>
            );
          })}
        </div>
        {errors.qsKind && <p className="text-xs text-danger">{errors.qsKind}</p>}
      </div>

      {def && (
        <Field
          label={def.short}
          htmlFor="qs-item"
          required={!def.itemOptional}
          hint={def.itemOptional ? "Optional" : choices.length ? undefined : "Nothing in the register yet for this project. Add it below."}
          error={errors.qsItemId}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Select
              id="qs-item"
              value={value.itemId}
              onChange={(e) => {
                const it = items.find((i) => i.id === e.target.value);
                set({ itemId: e.target.value, projectId: it?.projectId ?? value.projectId, stage: "" });
              }}
              aria-invalid={!!errors.qsItemId}
              className="flex-1"
            >
              <option value="">{def.itemOptional ? "None" : `Pick the ${def.short.toLowerCase()}`}</option>
              {choices.map((i) => (
                <option key={i.id} value={i.id}>
                  {qsItemLabel(i)}
                  {i.party ? ` · ${i.party}` : ""} ({stageLabel(i.kind, i.stage)})
                </option>
              ))}
            </Select>
            <Button type="button" variant="secondary" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
              <Plus /> New
            </Button>
          </div>
        </Field>
      )}

      {def && adding && (
        <QuickAdd
          kind={kind!}
          projectId={value.projectId}
          onCancel={() => setAdding(false)}
          onAdded={(it) => {
            onItemAdded(it);
            set({ itemId: it.id, projectId: it.projectId, stage: "" });
            setAdding(false);
          }}
        />
      )}

      {item && kind && (
        <Field label="Where it stands after this work" htmlFor="qs-stage" hint={`Now: ${stageLabel(item.kind, item.stage)}. Change it only if your work moved it on.`} error={errors.qsStage}>
          <Select id="qs-stage" value={value.stage || item.stage} onChange={(e) => set({ stage: e.target.value === item.stage ? "" : e.target.value })}>
            {qsStages(item.kind as QsKind).map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
                {s.key === item.stage ? " (no change)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </div>
  );
}

function QuickAdd({ kind, projectId, onCancel, onAdded }: { kind: QsKind; projectId: string; onCancel: () => void; onAdded: (i: QsItemLite) => void }) {
  const def = QS_KIND_DEFS[kind];
  const [refNo, setRefNo] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [party, setParty] = React.useState("");
  const [amount, setAmount] = React.useState("");
  const [dueDate, setDueDate] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [pending, start] = React.useTransition();
  const save = () => {
    const errs: Record<string, string> = {};
    if (!projectId) errs.projectId = "Pick the project first.";
    if (!title.trim()) errs.title = "Give it a name.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    start(async () => {
      const r = await createQsItemAction({ projectId, kind, refNo, title, party, amount: def.hasAmount ? amount : null, dueDate: dueDate || null });
      if (r.ok) {
        toast.success(`${def.short} added to the register.`);
        onAdded({ id: r.data.id, projectId: r.data.projectId, kind: r.data.kind, refNo: refNo.trim() || null, title: title.trim(), stage: r.data.stage, party: party.trim() || null });
      } else {
        toast.error(r.error);
        setErrors(Object.fromEntries(Object.entries(r.fieldErrors ?? {}).map(([k, v]) => [k, v[0]])));
      }
    });
  };
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border border-border bg-subtle/40 p-3">
      <p className="text-sm font-medium">New {def.short.toLowerCase()} in the register</p>
      {errors.projectId && <p className="text-xs text-danger">{errors.projectId}</p>}
      <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
        <Field label="Number" htmlFor="qa-ref" hint="Optional" error={errors.refNo}>
          <Input id="qa-ref" value={refNo} onChange={(e) => setRefNo(e.target.value)} maxLength={60} placeholder={kind === "RA_BILL" ? "RA-07" : kind === "WORK_ORDER" ? "WO-112" : ""} />
        </Field>
        <Field label="Name" htmlFor="qa-title" required error={errors.title}>
          <Input id="qa-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder={kind === "MEETING" ? "Weekly client review" : kind === "REPORT" ? "Monthly MIS, December" : "Block C structure"} />
        </Field>
      </div>
      {(def.partyLabel || def.hasAmount) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {def.partyLabel && (
            <Field label={def.partyLabel} htmlFor="qa-party" hint="Optional">
              <Input id="qa-party" value={party} onChange={(e) => setParty(e.target.value)} maxLength={120} />
            </Field>
          )}
          {def.hasAmount && (
            <Field label="Amount (₹)" htmlFor="qa-amount" hint="Optional. 12,50,000 or 12.5 L" error={errors.amount}>
              <Input id="qa-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" maxLength={30} />
            </Field>
          )}
        </div>
      )}
      <Field label={def.meeting ? "Meeting date" : "Due date"} htmlFor="qa-due" hint="Optional" error={errors.dueDate}>
        <Input id="qa-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="sm:max-w-48" />
      </Field>
      <div className="flex gap-2">
        <Button type="button" onClick={save} disabled={pending}>
          {pending ? "Adding…" : "Add"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
