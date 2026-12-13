"use client";

import * as React from "react";
import { CalendarClock, ChevronDown, Search, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { fieldBase } from "@/components/ui/input";
import { cn, formatDate } from "@/lib/utils";
import { assignPlanAction, previewAssignAction, searchShiftPeopleAction } from "@/app/(app)/shifts/actions";
import { EntityDrawer, FormSection, SelectField, TextField, useFormState } from "@/components/org/action-form";
import { Headcount } from "@/components/org/responsive-list";
import type { PatternRow, RotationRow, ShiftRow } from "@/lib/services/shifts";
import type { AssignPreview, AssignSummary, PersonOption, PlanSummaryRow, ShiftLookups } from "@/lib/services/shifts-plans";
import { todayIst } from "@/lib/services/shifts-core";

const MAX = 2500;

export function AssignPanel({
  shifts,
  rotations,
  patterns,
  lookups,
  summary,
}: {
  shifts: ShiftRow[];
  rotations: RotationRow[];
  patterns: PatternRow[];
  lookups: ShiftLookups;
  summary: { rows: PlanSummaryRow[]; withoutPlan: number };
}) {
  const [open, setOpen] = React.useState(false);
  const [done, setDone] = React.useState<AssignSummary | null>(null);
  const total = summary.rows.reduce((n, r) => n + r.people, 0);
  return (
    <>
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-fg-muted">Give people a standing shift or rotation from a date. Their earlier plan is closed the day before, so history stays.</p>
        <Button onClick={() => setOpen(true)} className="shrink-0">
          <CalendarClock /> Assign shift plan
        </Button>
      </div>

      {done && (
        <Card className="mb-4 border-success/40 bg-success-soft/40">
          <CardBody className="flex flex-col gap-1 text-sm">
            <div className="font-semibold">
              {done.label} assigned to {done.people.toLocaleString("en-IN")} {done.people === 1 ? "person" : "people"} from {formatDate(done.validFrom)}.
            </div>
            <div className="text-fg-muted">
              {done.closed ? `${done.closed.toLocaleString("en-IN")} earlier ${done.closed === 1 ? "plan was" : "plans were"} closed on ${formatDate(addDay(done.validFrom, -1))}. ` : ""}
              {done.replaced ? `${done.replaced} later ${done.replaced === 1 ? "plan was" : "plans were"} replaced. ` : ""}
              {done.overridesKept ? `${done.overridesKept} day-level roster ${done.overridesKept === 1 ? "change stays" : "changes stay"} in place; reset them on the Roster tab if needed.` : ""}
              {done.recalculatingFrom ? ` Attendance from ${formatDate(done.recalculatingFrom)} is being recalculated with the new plan.` : ""}
            </div>
            <div>
              <Button variant="tertiary" size="sm" className="-ml-3" onClick={() => setDone(null)}>
                Dismiss
              </Button>
            </div>
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title="Plans in force today" description={`${total.toLocaleString("en-IN")} people on a plan${summary.withoutPlan ? ` · ${summary.withoutPlan} without one` : ""}`} />
        {summary.rows.length === 0 ? (
          <EmptyState icon={Users} title="Nobody has a shift plan yet. Assign one to start the roster." action={<Button onClick={() => setOpen(true)}>Assign shift plan</Button>} />
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {summary.rows.map((r) => (
              <li key={r.key} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="truncate font-medium">{r.label}</div>
                  <div className="truncate text-xs text-fg-muted">{r.weeklyOff ?? "Offs from the rotation only"}</div>
                </div>
                <Headcount n={r.people} className="shrink-0 text-sm" />
              </li>
            ))}
          </ul>
        )}
        {summary.withoutPlan > 0 && (
          <p className="border-t border-border px-4 py-3 text-sm text-warning">
            {summary.withoutPlan} active {summary.withoutPlan === 1 ? "person has" : "people have"} no shift plan. Attendance shows them as &quot;No shift assigned&quot;.
          </p>
        )}
      </Card>

      <EntityDrawer
        open={open}
        onOpenChange={setOpen}
        title="Assign shift plan"
        description="Pick who, what they'll work and from when."
        action={assignPlanAction}
        submitLabel="Assign"
        onSaved={(r) => setDone(r.ok ? ((r.data as AssignSummary) ?? null) : null)}
      >
        {open && <AssignFields shifts={shifts} rotations={rotations} patterns={patterns} lookups={lookups} />}
      </EntityDrawer>
    </>
  );
}

function addDay(date: string, n: number) {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function AssignFields({ shifts, rotations, patterns, lookups }: { shifts: ShiftRow[]; rotations: RotationRow[]; patterns: PatternRow[]; lookups: ShiftLookups }) {
  const { errors } = useFormState();
  const [everyone, setEveryone] = React.useState(false);
  const [branchIds, setBranchIds] = React.useState<string[]>([]);
  const [departmentIds, setDepartmentIds] = React.useState<string[]>([]);
  const [designationIds, setDesignationIds] = React.useState<string[]>([]);
  const [people, setPeople] = React.useState<PersonOption[]>([]);
  const [mode, setMode] = React.useState<"shift" | "rotation">("shift");
  const [validFrom, setValidFrom] = React.useState(todayIst());
  const [preview, setPreview] = React.useState<AssignPreview | null>(null);
  const [counting, setCounting] = React.useState(false);

  const activeShifts = shifts.filter((s) => s.isActive);
  const activeRotations = rotations.filter((r) => r.isActive);
  const activePatterns = patterns.filter((p) => p.isActive);
  const defaultPattern = activePatterns.find((p) => p.isDefault)?.id ?? "";

  const key = JSON.stringify([everyone, branchIds, departmentIds, designationIds, people.map((p) => p.id)]);
  React.useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      setCounting(true);
      try {
        const r = await previewAssignAction({ everyone, branchIds, departmentIds, designationIds, employeeIds: people.map((p) => p.id) });
        if (!cancelled) setPreview(r.ok ? (r.data as AssignPreview) : null);
      } finally {
        if (!cancelled) setCounting(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const hasFilter = branchIds.length + departmentIds.length + designationIds.length > 0;
  return (
    <>
      <FormSection title="Who" description="Branch, department and designation narrow each other. People you pick are added on top.">
        {everyone && <input type="hidden" name="everyone" value="true" />}
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5 accent-[var(--primary-600)]" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} />
          Everyone{hasFilter ? " matching the filters below" : " in the company"}
        </label>
        <CheckList label="Branches" noun="branch" plural="branches" name="branchIds[]" options={lookups.branches.map((b) => ({ id: b.id, label: `${b.name} (${b.code})` }))} value={branchIds} onChange={setBranchIds} />
        <CheckList label="Departments" noun="department" plural="departments" name="departmentIds[]" options={lookups.departments.map((d) => ({ id: d.id, label: d.name }))} value={departmentIds} onChange={setDepartmentIds} />
        <CheckList label="Designations" noun="designation" plural="designations" name="designationIds[]" options={lookups.designations.map((d) => ({ id: d.id, label: d.name }))} value={designationIds} onChange={setDesignationIds} />
        <PeoplePicker value={people} onChange={setPeople} />
        <div className={cn("rounded-[6px] px-3 py-2.5 text-sm", preview?.tooMany ? "bg-danger-soft text-danger" : "bg-subtle")} aria-live="polite">
          {counting && !preview ? (
            "Counting…"
          ) : !preview || preview.count === 0 ? (
            <span className="text-fg-muted">{hasFilter || people.length || everyone ? "Nobody matches yet." : "Pick a group or people to see how many this covers."}</span>
          ) : (
            <>
              <span className="font-semibold tnum">{preview.count.toLocaleString("en-IN")}</span> {preview.count === 1 ? "person" : "people"}
              {preview.sample.length > 0 && <span className="text-fg-muted">: {preview.sample.join(", ")}{preview.count > preview.sample.length ? "…" : ""}</span>}
              {preview.tooMany && <div className="mt-1">That&apos;s more than {MAX.toLocaleString("en-IN")}. Narrow it down and assign in parts.</div>}
            </>
          )}
        </div>
        {errors.employeeIds?.[0] && <p className="text-xs text-danger">{errors.employeeIds[0]}</p>}
      </FormSection>

      <FormSection title="What they'll work">
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Shift or rotation">
          {(["shift", "rotation"] as const).map((m) => (
            <label key={m} className={cn("flex min-h-11 cursor-pointer items-center justify-center rounded-[6px] border text-sm font-medium", mode === m ? "border-primary bg-primary-soft text-primary" : "border-border")}>
              <input type="radio" name="mode" value={m} className="sr-only" checked={mode === m} onChange={() => setMode(m)} />
              {m === "shift" ? "One shift" : "A rotation"}
            </label>
          ))}
        </div>
        {mode === "shift" ? (
          <SelectField name="shiftId" label="Shift" required placeholder="Pick a shift" options={activeShifts.map((s) => ({ value: s.id, label: `${s.code} · ${s.name} (${s.timingsLabel})` }))} />
        ) : (
          <>
            <SelectField name="rotationId" label="Rotation" required placeholder="Pick a rotation" options={activeRotations.map((r) => ({ value: r.id, label: `${r.name} (${r.summary})` }))} />
            <TextField name="rotationStartDate" type="date" label="Day 1 of the cycle falls on" defaultValue={validFrom} hint="Usually the same as the start date. Use an earlier date to continue a running cycle." />
          </>
        )}
        <SelectField
          name="weeklyOffPatternId"
          label="Weekly offs"
          required={mode === "shift"}
          placeholder={mode === "rotation" ? "Only the rotation's offs" : "Pick a pattern"}
          defaultValue={mode === "shift" ? defaultPattern : ""}
          key={mode}
          options={activePatterns.map((p) => ({ value: p.id, label: `${p.name}${p.isDefault ? " (default)" : ""}` }))}
          hint={mode === "rotation" ? "Leave empty when the rotation already has its weekly offs." : undefined}
        />
      </FormSection>

      <FormSection title="From when">
        <TextField name="validFrom" type="date" label="Starts from" required value={validFrom} onChange={(e) => setValidFrom(e.target.value)} hint="Their current plan ends the day before. Past dates change past attendance when it's recomputed." />
      </FormSection>
    </>
  );
}

function CheckList({
  label,
  noun,
  plural,
  name,
  options,
  value,
  onChange,
}: {
  label: string;
  noun: string;
  plural: string;
  name: string;
  options: { id: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [q, setQ] = React.useState("");
  const shown = options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()));
  const summary = value.length === 0 ? `Any ${noun}` : value.length === 1 ? options.find((o) => o.id === value[0])?.label ?? `1 ${noun}` : `${value.length} ${plural}`;
  return (
    <details className="group rounded-[6px] border border-border">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm lg:min-h-10 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="font-medium">{label}: </span>
          <span className={value.length ? "text-primary" : "text-fg-muted"}>{summary}</span>
        </span>
        <ChevronDown className="size-4 text-fg-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-border p-2">
        {options.length > 8 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${plural}`} aria-label={`Search ${plural}`} className={cn(fieldBase, "mb-2 h-10")} />}
        <div className="max-h-56 overflow-y-auto">
          {shown.map((o) => (
            <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded px-2 text-sm hover:bg-subtle">
              <input type="checkbox" className="size-5 accent-[var(--primary-600)]" name={name} value={o.id} checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))} />
              {o.label}
            </label>
          ))}
          {!shown.length && <p className="px-2 py-3 text-sm text-fg-muted">No {plural} match.</p>}
        </div>
        {value.length > 0 && (
          <Button type="button" variant="tertiary" size="sm" onClick={() => onChange([])}>
            Clear
          </Button>
        )}
      </div>
    </details>
  );
}

function PeoplePicker({ value, onChange }: { value: PersonOption[]; onChange: (v: PersonOption[]) => void }) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [results, setResults] = React.useState<PersonOption[]>([]);
  const [loading, setLoading] = React.useState(false);
  const listId = React.useId();
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await searchShiftPeopleAction(q);
      if (!cancelled) {
        setResults(r.ok ? (r.data as PersonOption[]) : []);
        setLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open]);
  const picked = new Set(value.map((p) => p.id));
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={`${listId}-q`} className="text-[13px] font-medium">
        People
      </label>
      {value.map((p) => (
        <input key={p.id} type="hidden" name="employeeIds[]" value={p.id} />
      ))}
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((p) => (
            <span key={p.id} className="inline-flex h-9 items-center gap-1 rounded-full bg-primary-soft pr-1 pl-3 text-sm text-primary">
              {p.name}
              <button type="button" className="rounded-full p-1.5 hover:bg-primary/10" aria-label={`Remove ${p.name}`} onClick={() => onChange(value.filter((x) => x.id !== p.id))}>
                <X className="size-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          id={`${listId}-q`}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          value={q}
          placeholder="Add people by name or employee ID"
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          className={cn(fieldBase, "h-12 pl-9 lg:h-10")}
        />
        {open && (
          <ul id={listId} role="listbox" className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-[6px] border border-border bg-surface shadow-lg">
            {loading && results.length === 0 && <li className="px-3 py-3 text-sm text-fg-muted">Searching…</li>}
            {!loading && results.length === 0 && <li className="px-3 py-3 text-sm text-fg-muted">No one found.</li>}
            {results.map((r) => (
              <li key={r.id} role="option" aria-selected={picked.has(r.id)}>
                <button
                  type="button"
                  disabled={picked.has(r.id)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange([...value, r]);
                    setQ("");
                  }}
                  className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-subtle disabled:opacity-50"
                >
                  <span className="font-medium">
                    {r.name} <span className="font-normal text-fg-muted">{r.code}</span>
                  </span>
                  {r.detail && <span className="text-xs text-fg-muted">{r.detail}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
