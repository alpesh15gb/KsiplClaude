"use client";

import * as React from "react";
import { Clock, Moon, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { deleteShiftAction, saveShiftAction, setShiftActiveAction } from "@/app/(app)/shifts/actions";
import { EntityDrawer, FormSection, LifecycleActions, SelectField, TextField, useFormState } from "@/components/org/action-form";
import { ActivePill, FilterSelect, Headcount, ListToolbar, ResponsiveList, SearchBox, matches } from "@/components/org/responsive-list";
import type { ShiftRow } from "@/lib/services/shifts";
import {
  SHIFT_COLOURS,
  crossesMidnight,
  formatMinutes,
  formatTimings,
  isTime,
  parseHours,
  shiftPreview,
  spanMinutes,
  toHoursInput,
  validateShiftRules,
  type ShiftTypeKey,
} from "@/lib/services/shifts-core";
import { ShiftDot } from "./common";

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "all", label: "All" },
];

export function ShiftsPanel({ shifts, canManage }: { shifts: ShiftRow[]; canManage: boolean }) {
  const [editing, setEditing] = React.useState<ShiftRow | "new" | null>(null);
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState("active");
  const rows = shifts.filter((s) => matches(q, s.name, s.code) && (status === "all" || (status === "active" ? s.isActive : !s.isActive)));
  const cur = editing && editing !== "new" ? editing : null;
  return (
    <>
      <p className="mb-3 text-sm text-fg-muted">Each shift sets the timings and the rules attendance uses for late marks, half days and overtime.</p>
      <ListToolbar count={`${rows.length} of ${shifts.length}`}>
        <SearchBox value={q} onChange={setQ} placeholder="Search shifts" label="Search shifts" />
        <FilterSelect label="Status" value={status} onChange={setStatus} options={STATUS_OPTIONS} />
        {canManage && (
          <Button onClick={() => setEditing("new")} className="sm:order-last">
            <Plus /> Add shift
          </Button>
        )}
      </ListToolbar>
      <ResponsiveList
        rows={rows}
        getKey={(s) => s.id}
        onRowClick={setEditing}
        rowLabel={(s) => `${canManage ? "Edit" : "View"} shift ${s.name}`}
        rowClassName={(s) => (s.isActive ? undefined : "opacity-60")}
        empty={
          shifts.length ? (
            <EmptyState title="No shifts for these filters." action={<Button variant="secondary" onClick={() => (setQ(""), setStatus("all"))}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={Clock} title="Add your first shift, like General 9:30 AM to 6:30 PM." action={canManage ? <Button onClick={() => setEditing("new")}>Add shift</Button> : undefined} />
          )
        }
        columns={[
          {
            key: "shift",
            header: "Shift",
            cell: (s) => (
              <div className="flex items-center gap-2.5">
                <ShiftDot colour={s.colour} />
                <div>
                  <div className="font-medium">{s.name}</div>
                  <div className="text-xs text-fg-muted">{s.code}</div>
                </div>
              </div>
            ),
          },
          { key: "time", header: "Timings", cell: (s) => <Timings s={s} /> },
          { key: "break", header: "Break", cell: (s) => <span className="tnum">{s.breakMinutes ? formatMinutes(s.breakMinutes) : "—"}</span> },
          { key: "people", header: "Assigned", cell: (s) => <Headcount n={s.people} /> },
          { key: "status", header: "Status", cell: (s) => <ActivePill active={s.isActive} /> },
        ]}
        mobile={(s) => ({
          leading: <ShiftDot colour={s.colour} className="size-3" />,
          title: (
            <>
              {s.name} <span className="text-xs font-normal text-fg-muted">{s.code}</span>
            </>
          ),
          subtitle: [s.type === "FLEXIBLE" ? `Flexible · ${formatMinutes(s.requiredMinutes ?? 0)} in ${s.timingsLabel}` : s.timingsLabel, s.breakMinutes ? `${formatMinutes(s.breakMinutes)} break` : null].filter(Boolean).join(" · "),
          meta: (
            <>
              <span className="text-xs text-fg-muted">
                <Headcount n={s.people} />
              </span>
              {s.crossesMidnight && <StatusPill tone="info">Night</StatusPill>}
              {!s.isActive && <ActivePill active={false} />}
            </>
          ),
        })}
      />
      <EntityDrawer
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={cur ? (canManage ? `Edit ${cur.name}` : cur.name) : "Add shift"}
        action={saveShiftAction}
        extra={cur ? { id: cur.id } : undefined}
        readOnly={!canManage}
        secondary={
          canManage &&
          cur && (
            <LifecycleActions
              name={`shift ${cur.code}`}
              active={cur.isActive}
              inUse={cur.inUse}
              usedNote={cur.people ? `${cur.people} ${cur.people === 1 ? "person is" : "people are"} on it today and keep it until you assign another.` : "It's used on plans, the roster or a rotation, so it can't be deleted."}
              setActive={(active) => setShiftActiveAction({ id: cur.id, active })}
              remove={() => deleteShiftAction({ id: cur.id })}
              onDone={() => setEditing(null)}
            />
          )
        }
      >
        {editing && <ShiftFields key={cur?.id ?? "new"} cur={cur} />}
      </EntityDrawer>
    </>
  );
}

function Timings({ s }: { s: ShiftRow }) {
  if (s.type === "FLEXIBLE") {
    return (
      <div>
        <div className="tnum">{formatMinutes(s.requiredMinutes ?? 0)} within {s.timingsLabel}</div>
        <div className="text-xs text-fg-muted">Flexible{s.coreStart && s.coreEnd ? ` · core ${formatTimings(s.coreStart, s.coreEnd)}` : ""}</div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <span className="tnum">{s.timingsLabel}</span>
      {s.crossesMidnight && <Moon className="size-3.5 text-info" aria-label="Night shift" />}
    </div>
  );
}

type Vals = Record<string, string>;

function initial(cur: ShiftRow | null): Vals {
  const s = cur;
  return {
    name: s?.name ?? "",
    code: s?.code ?? "",
    type: s?.type ?? "FIXED",
    startTime: s && s.type === "FIXED" ? s.startTime : "09:30",
    endTime: s && s.type === "FIXED" ? s.endTime : "18:30",
    breakMinutes: String(s?.breakMinutes ?? 60),
    requiredMinutes: toHoursInput(s?.requiredMinutes ?? 480),
    bandStart: s?.bandStart ?? "08:00",
    bandEnd: s?.bandEnd ?? "20:00",
    coreStart: s?.coreStart ?? "",
    coreEnd: s?.coreEnd ?? "",
    graceInMin: String(s?.graceInMin ?? 10),
    graceOutMin: String(s?.graceOutMin ?? 10),
    fullDayMinMinutes: toHoursInput(s?.fullDayMinMinutes ?? 450),
    halfDayMinMinutes: toHoursInput(s?.halfDayMinMinutes ?? 240),
    veryLateAfterMin: s ? (s.veryLateAfterMin === null ? "" : String(s.veryLateAfterMin)) : "120",
    otAfterMin: s ? (s.otAfterMin === null ? "" : String(s.otAfterMin)) : "30",
    windowBeforeMin: toHoursInput(s?.windowBeforeMin ?? 240),
    windowAfterMin: toHoursInput(s?.windowAfterMin ?? 360),
    colour: s?.colour ?? SHIFT_COLOURS[0],
  };
}

const num = (s: string) => (s.trim() === "" ? null : Number(s));

function ShiftFields({ cur }: { cur: ShiftRow | null }) {
  const [v, setV] = React.useState<Vals>(() => initial(cur));
  const { readOnly } = useFormState();
  const bind = (name: string) => ({ name, value: v[name], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((x) => ({ ...x, [name]: e.target.value })) });
  const type = v.type as ShiftTypeKey;
  const flex = type === "FLEXIBLE";
  const start = flex ? v.bandStart : v.startTime;
  const end = flex ? v.bandEnd : v.endTime;
  const night = isTime(start) && isTime(end) && crossesMidnight(start, end);
  const length = isTime(start) && isTime(end) && start !== end ? spanMinutes(start, end) : null;

  const rules = {
    type,
    startTime: v.startTime,
    endTime: v.endTime,
    breakMinutes: num(v.breakMinutes) ?? 0,
    requiredMinutes: parseHours(v.requiredMinutes),
    bandStart: v.bandStart || null,
    bandEnd: v.bandEnd || null,
    coreStart: v.coreStart || null,
    coreEnd: v.coreEnd || null,
    graceInMin: num(v.graceInMin) ?? 0,
    graceOutMin: num(v.graceOutMin) ?? 0,
    fullDayMinMinutes: parseHours(v.fullDayMinMinutes) ?? 0,
    halfDayMinMinutes: parseHours(v.halfDayMinMinutes) ?? 0,
    veryLateAfterMin: num(v.veryLateAfterMin),
    otAfterMin: num(v.otAfterMin),
    windowBeforeMin: parseHours(v.windowBeforeMin) ?? 0,
    windowAfterMin: parseHours(v.windowAfterMin) ?? 0,
  };
  const preview = shiftPreview(rules);
  const check = validateShiftRules(rules);

  return (
    <>
      <div className="grid grid-cols-[1fr_7rem] gap-4">
        <TextField label="Shift name" required maxLength={60} placeholder="General" {...bind("name")} />
        <TextField label="Code" required maxLength={20} placeholder="GEN" {...bind("code")} hint="On the roster" />
      </div>
      <SelectField
        label="Type"
        options={[
          { value: "FIXED", label: "Fixed: set start and end" },
          { value: "FLEXIBLE", label: "Flexible: hours within a band" },
        ]}
        {...bind("type")}
      />

      {!flex ? (
        <FormSection title="Timings">
          <div className="grid grid-cols-2 gap-4">
            <TextField type="time" label="Starts" required {...bind("startTime")} />
            <TextField type="time" label="Ends" required {...bind("endTime")} />
          </div>
          <TextField label="Break (minutes)" type="number" inputMode="numeric" min={0} max={240} {...bind("breakMinutes")} hint={length ? `Shift is ${formatMinutes(length)} long, ${formatMinutes(Math.max(0, length - (num(v.breakMinutes) ?? 0)))} without the break.` : undefined} />
        </FormSection>
      ) : (
        <FormSection title="Band and hours" description="People can come and go any time inside the band as long as they put in the required hours.">
          <div className="grid grid-cols-2 gap-4">
            <TextField type="time" label="Band opens" required {...bind("bandStart")} />
            <TextField type="time" label="Band closes" required {...bind("bandEnd")} />
            <TextField type="time" label="Core hours from" {...bind("coreStart")} hint="Optional" />
            <TextField type="time" label="Core hours to" {...bind("coreEnd")} />
            <TextField label="Hours needed" required placeholder="8:00" {...bind("requiredMinutes")} hint="Like 8:00" />
            <TextField label="Break (minutes)" type="number" inputMode="numeric" min={0} max={240} {...bind("breakMinutes")} />
          </div>
          {!v.coreStart && <p className="text-xs text-fg-muted">Without core hours nobody gets a late mark on this shift.</p>}
        </FormSection>
      )}
      {night && (
        <div className="flex gap-2 rounded-[8px] bg-info-soft px-3 py-2 text-sm text-info">
          <Moon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>Night shift: attendance counts on the day the shift starts. A shift starting Tuesday night is Tuesday&apos;s attendance, including the morning out-punch.</span>
        </div>
      )}

      <FormSection title="Rules" description="How punches turn into late marks, half days and overtime.">
        <div className="grid grid-cols-2 gap-4">
          <TextField label="Late grace (min)" type="number" inputMode="numeric" min={0} max={240} {...bind("graceInMin")} />
          <TextField label="Early-going grace (min)" type="number" inputMode="numeric" min={0} max={240} {...bind("graceOutMin")} />
          <TextField label="Full day from (hours)" required placeholder="7:30" {...bind("fullDayMinMinutes")} />
          <TextField label="Half day from (hours)" required placeholder="4:00" {...bind("halfDayMinMinutes")} />
          <TextField label="Very late after (min)" type="number" inputMode="numeric" min={1} max={720} {...bind("veryLateAfterMin")} hint="First half absent. Empty = off" />
          <TextField label="Overtime after (min)" type="number" inputMode="numeric" min={0} max={600} {...bind("otAfterMin")} hint="After shift end. Empty = no OT" />
        </div>
      </FormSection>

      <FormSection title="Punch window" description="Punches this long before the start and after the end belong to this shift.">
        <div className="grid grid-cols-2 gap-4">
          <TextField label="Before start (hours)" placeholder="4:00" {...bind("windowBeforeMin")} />
          <TextField label="After end (hours)" placeholder="6:00" {...bind("windowAfterMin")} />
        </div>
      </FormSection>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-semibold">Colour</legend>
        <input type="hidden" name="colour" value={v.colour} />
        <div className="flex flex-wrap gap-2">
          {SHIFT_COLOURS.map((c) => (
            <button
              key={c}
              type="button"
              disabled={readOnly}
              onClick={() => setV((x) => ({ ...x, colour: c }))}
              aria-label={`Colour ${c}`}
              aria-pressed={v.colour === c}
              className={cn("size-11 rounded-full border-2 border-transparent p-1", v.colour === c && "border-fg")}
            >
              <span className="block size-full rounded-full" style={{ background: c }} />
            </button>
          ))}
        </div>
      </fieldset>

      <div className="rounded-[8px] border border-border bg-subtle/60 px-3 py-2.5 text-sm" aria-live="polite">
        <div className="mb-0.5 flex items-center gap-2 font-medium">
          <ShiftDot colour={v.colour} />
          {v.code || "Code"} · {isTime(start) && isTime(end) && start !== end ? formatTimings(start, end) : "Set the timings"}
        </div>
        <div className="text-fg-muted">{preview || "Fill in the rules to see how a day is marked."}</div>
        {!readOnly && Object.values(check.errors)[0] && <div className="mt-1 text-xs text-danger">{Object.values(check.errors)[0]}</div>}
        {check.warnings.map((w) => (
          <div key={w} className="mt-1 text-xs text-warning">
            {w}
          </div>
        ))}
      </div>
    </>
  );
}
