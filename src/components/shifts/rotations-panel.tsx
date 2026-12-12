"use client";

import * as React from "react";
import { Plus, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/misc";
import { Select } from "@/components/ui/input";
import { deleteRotationAction, saveRotationAction, setRotationActiveAction } from "@/app/(app)/shifts/actions";
import { EntityDrawer, FormSection, LifecycleActions, TextField, useFormState } from "@/components/org/action-form";
import { ActivePill, Headcount, ListToolbar, ResponsiveList } from "@/components/org/responsive-list";
import type { RotationRow, ShiftRow } from "@/lib/services/shifts";
import { RosterChip } from "./common";

export function RotationsPanel({ rotations, shifts }: { rotations: RotationRow[]; shifts: ShiftRow[] }) {
  const [editing, setEditing] = React.useState<RotationRow | "new" | null>(null);
  const cur = editing && editing !== "new" ? editing : null;
  const byId = new Map(shifts.map((s) => [s.id, s]));
  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">A rotation repeats a cycle of shifts and offs, like 6 days on and 1 off. It starts from the date you give when assigning it.</p>
      <ListToolbar count={`${rotations.length} ${rotations.length === 1 ? "rotation" : "rotations"}`}>
        <Button onClick={() => setEditing("new")} className="sm:order-last" disabled={!shifts.some((s) => s.isActive)}>
          <Plus /> Add rotation
        </Button>
      </ListToolbar>
      <ResponsiveList
        rows={rotations}
        getKey={(r) => r.id}
        onRowClick={setEditing}
        rowLabel={(r) => `Edit ${r.name}`}
        rowClassName={(r) => (r.isActive ? undefined : "opacity-60")}
        empty={<EmptyState icon={Repeat} title="Add a rotation when people cycle through shifts, like a week of mornings then a week of nights." action={<Button onClick={() => setEditing("new")}>Add rotation</Button>} />}
        columns={[
          { key: "name", header: "Rotation", cell: (r) => <span className="font-medium">{r.name}</span> },
          { key: "cycle", header: "Cycle", cell: (r) => <span className="tnum">{r.cycleDays} days</span> },
          { key: "steps", header: "Pattern", cell: (r) => <StepStrip r={r} byId={byId} /> },
          { key: "people", header: "People", cell: (r) => <Headcount n={r.people} /> },
          { key: "status", header: "Status", cell: (r) => <ActivePill active={r.isActive} /> },
        ]}
        mobile={(r) => ({
          title: r.name,
          subtitle: `${r.cycleDays}-day cycle · ${r.summary}`,
          meta: (
            <>
              <span className="text-xs text-fg-muted">
                <Headcount n={r.people} />
              </span>
              {!r.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />
      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={cur ? `Edit ${cur.name}` : "Add rotation"}
        description={cur?.people ? `${cur.people} ${cur.people === 1 ? "person follows" : "people follow"} this rotation. Changes apply to their roster from today.` : undefined}
        action={saveRotationAction}
        extra={cur ? { id: cur.id } : undefined}
        secondary={
          cur && (
            <LifecycleActions
              name={cur.name}
              active={cur.isActive}
              inUse={cur.inUse}
              usedNote="It's used on shift plans, so it can't be deleted."
              setActive={(active) => setRotationActiveAction({ id: cur.id, active })}
              remove={() => deleteRotationAction({ id: cur.id })}
              onDone={() => setEditing(null)}
            />
          )
        }
      >
        {editing && <RotationFields key={cur?.id ?? "new"} cur={cur} shifts={shifts} />}
      </EntityDrawer>
    </>
  );
}

function StepStrip({ r, byId }: { r: RotationRow; byId: Map<string, ShiftRow> }) {
  const shown = r.steps.slice(0, 14);
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((s) => {
        const sh = s.shiftId ? byId.get(s.shiftId) : undefined;
        return <RosterChip key={s.day} code={sh?.code ?? null} colour={sh?.colour ?? null} weeklyOff={!!s.weeklyOff} className="h-6 min-w-9 px-1.5 text-[11px]" />;
      })}
      {r.steps.length > shown.length && <span className="self-center text-xs text-fg-muted">+{r.steps.length - shown.length} more</span>}
    </div>
  );
}

function RotationFields({ cur, shifts }: { cur: RotationRow | null; shifts: ShiftRow[] }) {
  const { errors } = useFormState();
  const firstActive = shifts.find((s) => s.isActive)?.id ?? "WO";
  const [cycle, setCycle] = React.useState(String(cur?.cycleDays ?? 7));
  const [steps, setSteps] = React.useState<string[]>(() =>
    cur ? cur.steps.map((s) => (s.weeklyOff ? "WO" : (s.shiftId ?? "WO"))) : Array.from({ length: 7 }, (_, i) => (i === 6 ? "WO" : firstActive)),
  );
  const resize = (raw: string) => {
    setCycle(raw);
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 56) return;
    setSteps((s) => (n <= s.length ? s.slice(0, n) : [...s, ...Array.from({ length: n - s.length }, () => s[s.length - 1] ?? firstActive)]));
  };
  const used = new Set(steps);
  const options = shifts.filter((s) => s.isActive || used.has(s.id));
  const fill = (value: string) => setSteps((s) => s.map(() => value));
  return (
    <>
      <TextField name="name" label="Name" required maxLength={80} defaultValue={cur?.name ?? ""} placeholder="Site: 6 days on, 1 off" />
      <TextField
        name="cycleDays"
        label="Cycle length (days)"
        required
        type="number"
        inputMode="numeric"
        min={1}
        max={56}
        value={cycle}
        onChange={(e) => resize(e.target.value)}
        hint="After the last day the cycle starts again from Day 1."
      />
      <FormSection title="Each day of the cycle" description="Day 1 is the rotation start date you give when assigning it.">
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="self-center text-fg-muted">Set all to</span>
          {options.slice(0, 3).map((s) => (
            <Button key={s.id} type="button" size="sm" variant="secondary" onClick={() => fill(s.id)}>
              {s.code}
            </Button>
          ))}
        </div>
        <ol className="flex flex-col gap-2">
          {steps.map((value, i) => (
            <li key={i} className="grid grid-cols-[4.5rem_1fr] items-center gap-3">
              <label htmlFor={`step-${i}`} className="text-sm font-medium">
                Day {i + 1}
              </label>
              <Select id={`step-${i}`} name="steps[]" value={value} onChange={(e) => setSteps((s) => s.map((x, j) => (j === i ? e.target.value : x)))}>
                <option value="WO">Weekly off</option>
                {options.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} · {s.name} ({s.timingsLabel}){s.isActive ? "" : " (inactive)"}
                  </option>
                ))}
              </Select>
            </li>
          ))}
        </ol>
        {errors.steps?.[0] && <p className="text-xs text-danger">{errors.steps[0]}</p>}
      </FormSection>
    </>
  );
}
