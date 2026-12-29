"use client";

// Weekly plan against actual: each person's plan lines (bill / item, the stage
// they mean to reach, hours) next to the hours their timesheet shows on it.
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CopyPlus, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { carryQsPlanAction, deleteQsPlanAction, saveQsPlanAction } from "@/app/(app)/timesheets/actions";
import { formatMinutes } from "@/lib/services/tasks/core";
import { QS_KINDS, QS_KIND_DEFS, qsKindShort, qsStages, type QsKind } from "@/shared/qs";
import { cn } from "@/lib/utils";

type Line = { id: string; kind: QsKind; kindLabel: string; itemId: string | null; label: string; project: string; targetLabel: string | null; nowLabel: string | null; plannedMinutes: number | null; actualMinutes: number; status: "done" | "behind" | "worked" | "not_started"; note: string | null };
type Row = { person: { id: string; name: string; code: string }; lines: Line[]; plannedTotal: number; actualPlanned: number; unplanned: number; done: number; total: number; editable: boolean };
type ItemOpt = { id: string; projectId: string; kind: string; stage: string; label: string };

const STATUS: Record<Line["status"], { label: string; cls: string }> = {
  done: { label: "Reached", cls: "bg-success-soft text-success" },
  worked: { label: "Worked on", cls: "bg-subtle text-fg" },
  behind: { label: "Not reached yet", cls: "bg-warning-soft text-warning" },
  not_started: { label: "No time logged", cls: "bg-danger-soft text-danger" },
};

export function QsPlanBoard({ weekKey, rows, projects, items, me }: { weekKey: string; rows: Row[]; projects: { id: string; code: string; name: string; active: boolean }[]; items: ItemOpt[]; me: string | null }) {
  if (!rows.length) return <p className="rounded-[10px] border border-dashed border-border px-4 py-10 text-center text-sm text-fg-muted">No plans or QS time for this week yet.</p>;
  return (
    <div className="flex flex-col gap-3">
      {rows.map((r) => (
        <PersonPlan key={r.person.id} weekKey={weekKey} row={r} projects={projects.filter((p) => p.active)} items={items} self={r.person.id === me} />
      ))}
    </div>
  );
}

function PersonPlan({ weekKey, row, projects, items, self }: { weekKey: string; row: Row; projects: { id: string; code: string; name: string }[]; items: ItemOpt[]; self: boolean }) {
  const router = useRouter();
  const [adding, setAdding] = React.useState(false);
  const [pending, start] = React.useTransition();
  const remove = (id: string) =>
    start(async () => {
      const r = await deleteQsPlanAction(id);
      if (r.ok) router.refresh();
      else toast.error(r.error);
    });
  const carry = () =>
    start(async () => {
      const r = await carryQsPlanAction(weekKey, self ? null : row.person.id);
      if (r.ok) {
        toast.success(r.data.count ? `Copied ${r.data.count} unfinished ${r.data.count === 1 ? "line" : "lines"} from last week.` : "Nothing unfinished to copy from last week.");
        router.refresh();
      } else toast.error(r.error);
    });
  const pct = row.total ? Math.round((row.done / row.total) * 100) : null;
  return (
    <Card>
      <CardHeader
        title={self ? `${row.person.name} (you)` : row.person.name}
        description={`${row.total ? `${row.done} of ${row.total} reached${pct !== null ? ` (${pct}%)` : ""} · ` : ""}planned ${formatMinutes(row.plannedTotal)}, logged on plan ${formatMinutes(row.actualPlanned)}, other work ${formatMinutes(row.unplanned)}`}
        action={
          row.editable ? (
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={carry} disabled={pending}>
                <CopyPlus /> Copy last week
              </Button>
              <Button size="sm" onClick={() => setAdding((x) => !x)}>
                <Plus /> Add
              </Button>
            </div>
          ) : undefined
        }
      />
      {row.lines.length > 0 && (
        <ul className="divide-y divide-border">
          {row.lines.map((l) => {
            const st = STATUS[l.status];
            const over = l.plannedMinutes !== null && l.actualMinutes > l.plannedMinutes * 1.25;
            return (
              <li key={l.id} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1 text-sm">
                  <span className="text-xs text-fg-muted">{l.kindLabel} · </span>
                  {l.itemId ? (
                    <Link href={`/timesheets/qs/${l.itemId}`} className="font-medium hover:text-primary">
                      {l.label}
                    </Link>
                  ) : (
                    <span className="font-medium">{l.label}</span>
                  )}
                  <div className="text-xs text-fg-muted">
                    {l.project}
                    {l.targetLabel ? ` · aim: ${l.targetLabel}` : ""}
                    {l.nowLabel ? ` · now: ${l.nowLabel}` : ""}
                    {l.note ? ` · ${l.note}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3 text-sm">
                  <span className="tnum">
                    <span className={cn("font-semibold", over && "text-warning")}>{formatMinutes(l.actualMinutes)}</span>
                    <span className="text-fg-muted"> / {l.plannedMinutes !== null ? formatMinutes(l.plannedMinutes) : "–"}</span>
                  </span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", st.cls)}>{l.targetLabel || l.status !== "done" ? st.label : "Done"}</span>
                  {row.editable && (
                    <button type="button" onClick={() => remove(l.id)} disabled={pending} aria-label={`Remove ${l.label} from the plan`} className="flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-subtle hover:text-danger">
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {!row.lines.length && !adding && <p className="px-4 pb-4 text-sm text-fg-muted">No plan for this week{row.unplanned ? `, ${formatMinutes(row.unplanned)} of QS work logged` : ""}.</p>}
      {adding && <PlanForm weekKey={weekKey} employeeId={self ? null : row.person.id} projects={projects} items={items} onDone={() => setAdding(false)} />}
    </Card>
  );
}

function PlanForm({ weekKey, employeeId, projects, items, onDone }: { weekKey: string; employeeId: string | null; projects: { id: string; code: string; name: string }[]; items: ItemOpt[]; onDone: () => void }) {
  const router = useRouter();
  const [projectId, setProjectId] = React.useState("");
  const [kind, setKind] = React.useState<QsKind>("RA_BILL");
  const [itemId, setItemId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [target, setTarget] = React.useState("");
  const [hours, setHours] = React.useState("");
  const [pending, start] = React.useTransition();
  const choices = items.filter((i) => i.kind === kind && (!projectId || i.projectId === projectId));
  const item = items.find((i) => i.id === itemId) ?? null;
  const save = () => {
    const h = hours.trim() ? Number(hours.replace(",", ".")) : null;
    if (h !== null && !Number.isFinite(h)) return toast.error("Enter hours like 6 or 7.5.");
    start(async () => {
      const r = await saveQsPlanAction({ weekKey, employeeId, projectId: item?.projectId ?? (projectId || null), kind, itemId: itemId || null, title: title || null, targetStage: itemId ? target || null : null, plannedHours: h });
      if (r.ok) {
        toast.success(r.message ?? "Saved.");
        setItemId("");
        setTitle("");
        setTarget("");
        setHours("");
        router.refresh();
      } else toast.error(r.error);
    });
  };
  return (
    <div className="grid gap-3 border-t border-border p-4 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Project" htmlFor="pl-proj">
        <Select id="pl-proj" value={projectId} onChange={(e) => (setProjectId(e.target.value), setItemId(""))}>
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.code})
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Type of work" htmlFor="pl-kind">
        <Select id="pl-kind" value={kind} onChange={(e) => (setKind(e.target.value as QsKind), setItemId(""), setTarget(""))}>
          {QS_KINDS.map((k) => (
            <option key={k} value={k}>
              {QS_KIND_DEFS[k].short}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={`${qsKindShort(kind)} from the register`} htmlFor="pl-item">
        <Select id="pl-item" value={itemId} onChange={(e) => (setItemId(e.target.value), setTarget(""))}>
          <option value="">{choices.length ? "Pick one, or describe it below" : "None open, describe it below"}</option>
          {choices.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </Select>
      </Field>
      {item ? (
        <Field label="Aim to reach" htmlFor="pl-target" hint={`Now at ${qsStages(kind).find((s) => s.key === item.stage)?.label ?? item.stage}`}>
          <Select id="pl-target" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Just work on it</option>
            {qsStages(kind).map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <Field label="What you plan to do" htmlFor="pl-title">
          <Input id="pl-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Site visit for JMR, Tower B" />
        </Field>
      )}
      <Field label="Planned hours" htmlFor="pl-hours" hint="Optional">
        <Input id="pl-hours" value={hours} onChange={(e) => setHours(e.target.value)} inputMode="decimal" maxLength={5} className="sm:max-w-28" />
      </Field>
      <div className="flex items-end gap-2">
        <Button onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Add to plan"}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}
