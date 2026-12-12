"use client";

import * as React from "react";
import { CalendarOff, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { Select } from "@/components/ui/input";
import { deleteWeeklyOffAction, saveWeeklyOffAction, setWeeklyOffActiveAction, setWeeklyOffDefaultAction } from "@/app/(app)/shifts/actions";
import { CheckField, ConfirmAction, EntityDrawer, FormSection, LifecycleActions, TextField, useFormState } from "@/components/org/action-form";
import { ActivePill, Headcount, ListToolbar, ResponsiveList } from "@/components/org/responsive-list";
import type { PatternRow } from "@/lib/services/shifts";
import { WEEKDAYS, describeRule, type WeeklyOffRule } from "@/lib/services/shifts-core";
import { ChipCheckbox } from "./common";

export function WeeklyOffsPanel({ patterns }: { patterns: PatternRow[] }) {
  const [editing, setEditing] = React.useState<PatternRow | "new" | null>(null);
  const cur = editing && editing !== "new" ? editing : null;
  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">Which days are off each week. The default pattern is picked for new shift plans.</p>
      <ListToolbar count={`${patterns.length} ${patterns.length === 1 ? "pattern" : "patterns"}`}>
        <Button onClick={() => setEditing("new")} className="sm:order-last">
          <Plus /> Add pattern
        </Button>
      </ListToolbar>
      <ResponsiveList
        rows={patterns}
        getKey={(p) => p.id}
        onRowClick={setEditing}
        rowLabel={(p) => `Edit ${p.name}`}
        rowClassName={(p) => (p.isActive ? undefined : "opacity-60")}
        empty={<EmptyState icon={CalendarOff} title="Add a weekly-off pattern, like Sunday + 2nd and 4th Saturday." action={<Button onClick={() => setEditing("new")}>Add pattern</Button>} />}
        columns={[
          {
            key: "name",
            header: "Pattern",
            cell: (p) => (
              <div className="flex items-center gap-2">
                <span className="font-medium">{p.name}</span>
                {p.isDefault && <StatusPill tone="primary">Default</StatusPill>}
              </div>
            ),
          },
          {
            key: "days",
            header: "Days off",
            cell: (p) => (
              <div>
                <div>{p.description}</div>
                {p.halfDescription && <div className="text-xs text-fg-muted">{p.halfDescription}</div>}
              </div>
            ),
          },
          { key: "people", header: "People", cell: (p) => <Headcount n={p.people} /> },
          { key: "status", header: "Status", cell: (p) => <ActivePill active={p.isActive} /> },
        ]}
        mobile={(p) => ({
          title: p.name,
          subtitle: [p.description, p.halfDescription].filter(Boolean).join(" · "),
          meta: (
            <>
              <span className="text-xs text-fg-muted">
                <Headcount n={p.people} />
              </span>
              {p.isDefault && <StatusPill tone="primary">Default</StatusPill>}
              {!p.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />
      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={cur ? `Edit ${cur.name}` : "Add weekly-off pattern"}
        action={saveWeeklyOffAction}
        extra={cur ? { id: cur.id } : undefined}
        secondary={
          cur && (
            <>
              {!cur.isDefault && cur.isActive && (
                <ConfirmAction
                  label="Make default"
                  title={`Make ${cur.name} the default?`}
                  description="New shift plans will start with this pattern. People already on another pattern keep theirs."
                  confirmLabel="Make default"
                  run={() => setWeeklyOffDefaultAction({ id: cur.id })}
                  onDone={() => setEditing(null)}
                />
              )}
              {!cur.isDefault && (
                <LifecycleActions
                  name={cur.name}
                  active={cur.isActive}
                  inUse={cur.inUse}
                  usedNote="It's used on shift plans, so it can't be deleted."
                  setActive={(active) => setWeeklyOffActiveAction({ id: cur.id, active })}
                  remove={() => deleteWeeklyOffAction({ id: cur.id })}
                  onDone={() => setEditing(null)}
                />
              )}
            </>
          )
        }
      >
        {editing && <PatternFields key={cur?.id ?? "new"} cur={cur} isFirst={patterns.length === 0} />}
      </EntityDrawer>
    </>
  );
}

type SatMode = "none" | "all" | "some";

function DaysPicker({ prefix, rule, onChange, blocked }: { prefix: "" | "half"; rule: WeeklyOffRule; onChange: (r: WeeklyOffRule) => void; blocked?: WeeklyOffRule }) {
  const { errors } = useFormState();
  const daysName = prefix ? "halfDays[]" : "days[]";
  const satName = prefix ? "halfSaturdays[]" : "saturdays[]";
  const satMode: SatMode = rule.days.includes(6) ? "all" : rule.saturdays.length ? "some" : "none";
  const toggle = (d: number, on: boolean) => onChange({ ...rule, days: on ? [...rule.days, d].sort() : rule.days.filter((x) => x !== d) });
  const fullyBlocked = (d: number) => !!blocked?.days.includes(d);
  const err = errors[prefix ? "halfDays" : "days"]?.[0];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label={prefix ? "Half days off" : "Days off"}>
        {[1, 2, 3, 4, 5, 0].map((d) => (
          <ChipCheckbox key={d} name={daysName} value={String(d)} label={WEEKDAYS[d]} checked={rule.days.includes(d)} disabled={fullyBlocked(d)} onChange={(on) => toggle(d, on)} />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <label className="text-[13px] font-medium" htmlFor={`sat-${prefix || "full"}`}>
          Saturdays
        </label>
        <Select
          id={`sat-${prefix || "full"}`}
          value={satMode}
          onChange={(e) => {
            const m = e.target.value as SatMode;
            const days = rule.days.filter((x) => x !== 6);
            if (m === "all") onChange({ days: [...days, 6], saturdays: [] });
            else if (m === "none") onChange({ days, saturdays: [] });
            else onChange({ days, saturdays: rule.saturdays.length ? rule.saturdays : [2, 4] });
          }}
          disabled={!!blocked?.days.includes(6)}
        >
          <option value="none">{prefix ? "No half day on Saturdays" : "Saturdays are working days"}</option>
          <option value="all">Every Saturday</option>
          <option value="some">Some Saturdays of the month</option>
        </Select>
        {satMode === "all" && <input type="hidden" name={daysName} value="6" />}
        {satMode === "some" && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Which Saturdays">
            {[1, 2, 3, 4, 5].map((n) => (
              <ChipCheckbox
                key={n}
                name={satName}
                value={String(n)}
                label={["", "1st", "2nd", "3rd", "4th", "5th"][n]}
                checked={rule.saturdays.includes(n)}
                disabled={!!blocked?.saturdays.includes(n)}
                onChange={(on) => onChange({ ...rule, saturdays: on ? [...rule.saturdays, n].sort() : rule.saturdays.filter((x) => x !== n) })}
              />
            ))}
          </div>
        )}
      </div>
      {err && <p className="text-xs text-danger">{err}</p>}
    </div>
  );
}

function PatternFields({ cur, isFirst }: { cur: PatternRow | null; isFirst: boolean }) {
  const [rule, setRule] = React.useState<WeeklyOffRule>(cur?.rule ?? { days: [0], saturdays: [] });
  const [half, setHalf] = React.useState<WeeklyOffRule>(cur?.halfDayOffs ?? { days: [], saturdays: [] });
  const [withHalf, setWithHalf] = React.useState(!!cur?.halfDayOffs);
  return (
    <>
      <TextField name="name" label="Name" required maxLength={80} defaultValue={cur?.name ?? ""} placeholder="Sunday + 2nd and 4th Saturday" />
      <FormSection title="Full days off">
        <DaysPicker prefix="" rule={rule} onChange={setRule} />
      </FormSection>
      <FormSection title="Half days off (optional)" description="For example Saturday afternoon off. The day still has a shift; attendance needs only a half day.">
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5 accent-[var(--primary-600)]" checked={withHalf} onChange={(e) => setWithHalf(e.target.checked)} />
          Some days are half days off
        </label>
        {withHalf && <DaysPicker prefix="half" rule={half} onChange={setHalf} blocked={rule} />}
      </FormSection>
      {!cur?.isDefault && <CheckField name="isDefault" label="Make this the default pattern" defaultChecked={isFirst} />}
      {cur?.isDefault && <p className="text-sm text-fg-muted">This is the default pattern. To change the default, open another pattern and make it the default.</p>}
      <div className="rounded-[8px] border border-border bg-subtle/60 px-3 py-2.5 text-sm" aria-live="polite">
        <span className="font-medium">Off: </span>
        {describeRule(rule.days.length || rule.saturdays.length ? rule : null)}
        {withHalf && (half.days.length || half.saturdays.length) ? <span className="text-fg-muted"> · Half day off: {describeRule(half)}</span> : null}
      </div>
    </>
  );
}
