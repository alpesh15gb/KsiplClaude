"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarClock, MapPin, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { Field, Input, Select, Checkbox, Textarea } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import type { AttendanceInfo, EsiCoverageRow } from "@/lib/services/employee-attendance";
import type { ActionResult } from "@/lib/services/employee-schemas";
import { EMPLOYEE_SOURCE_LABEL, SOURCE_LABEL, allowsPhone, type AttendanceSourceKey } from "@/lib/attendance/labels";
import { formatDate } from "@/lib/utils";
import { Section, Facts, Fact } from "./people-ui";
import { useSave, FormSheet } from "./form-kit";

type Act = (id: string, input: unknown) => Promise<ActionResult<unknown>>;

const d = (s: string | null | undefined) => (s ? formatDate(s) : null);

function sourceText(a: AttendanceInfo) {
  return a.override
    ? `${EMPLOYEE_SOURCE_LABEL[a.override]} (set for this person)`
    : `${SOURCE_LABEL[a.branchSource]} (follows ${a.branchName ?? "the branch"})`;
}

/** Read-only facts: how they punch, where, current shift, Machine ID history. */
export function AttendanceFacts({ a, machineId }: { a: AttendanceInfo; machineId?: string | null }) {
  const phone = allowsPhone(a.effective);
  return (
    <Facts>
      <Fact label="How they mark attendance">{sourceText(a)}</Fact>
      {machineId !== undefined && <Fact label="Machine ID"><span className="tnum">{machineId}</span></Fact>}
      <Fact label="Punch locations" className="sm:col-span-2">
        {a.assigned.length ? (
          <ul className="flex flex-col gap-1">
            {a.assigned.map((l) => (
              <li key={l.id} className={`flex items-center gap-1.5 ${l.isActive ? "" : "opacity-60"}`}>
                <MapPin className="size-3.5 shrink-0 text-fg-muted" aria-hidden />
                <span>
                  {l.name}
                  {l.group && <span className="text-fg-muted"> · {l.group}</span>}
                  {!l.isActive && <span className="text-fg-muted"> (turned off)</span>}
                </span>
              </li>
            ))}
          </ul>
        ) : phone ? (
          <span className="text-fg-muted">Any active punch location of {a.branchName ?? "their branch"}</span>
        ) : (
          <span className="text-fg-muted">Not needed for the biometric machine</span>
        )}
      </Fact>
      <Fact label="Current shift">
        {a.shift ? (
          <span>
            {a.shift.label}
            {a.shift.detail && <span className="block text-xs text-fg-muted">{a.shift.detail}</span>}
          </span>
        ) : (
          <span className="text-fg-muted">No shift assigned</span>
        )}
      </Fact>
      {a.machineIds.length > 1 && (
        <Fact label="Machine ID history">
          <ul className="flex flex-col gap-0.5 text-xs">
            {a.machineIds.map((m) => (
              <li key={`${m.code}-${m.validFrom}`} className="tnum">
                {m.code}: {d(m.validFrom)} to {m.validTo ? d(m.validTo) : "now"}
              </li>
            ))}
          </ul>
        </Fact>
      )}
    </Facts>
  );
}

/** HR card on the edit page: phone punching override + assigned punch locations. */
export function AttendanceCard({ employeeId, a, action, disabled }: { employeeId: string; a: AttendanceInfo; action: Act; disabled?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const init = { attendanceSource: (a.override ?? "") as "" | AttendanceSourceKey, punchLocationIds: a.assigned.map((l) => l.geofenceId) };
  const [v, setV] = React.useState(init);
  const s = useSave();
  const options = a.options ?? [];
  const effective: AttendanceSourceKey = v.attendanceSource || a.branchSource;
  const groups = React.useMemo(() => {
    const m = new Map<string, typeof options>();
    for (const o of options) {
      if (!o.isActive && !init.punchLocationIds.includes(o.id)) continue;
      const key = `${o.groupKind === "branch" ? "Branch" : "Project"}: ${o.group}`;
      m.set(key, [...(m.get(key) ?? []), o]);
    }
    return [...m.entries()];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options, open]);
  const toggle = (id: string, on: boolean) => {
    setV((o) => ({ ...o, punchLocationIds: on ? [...o.punchLocationIds, id] : o.punchLocationIds.filter((x) => x !== id) }));
    s.clear("punchLocationIds");
  };
  return (
    <Section
      title="Attendance"
      description={
        <>
          Shifts are set on{" "}
          <Link href="/shifts" className="text-primary hover:underline">
            Shifts
          </Link>
          .
        </>
      }
      action={
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(init);
                s.reset();
              }
            }}
            trigger={
              <Button variant="tertiary" size="sm" aria-label="Edit attendance settings">
                <Pencil /> Edit
              </Button>
            }
            title="Attendance settings"
            description="Changes apply from today. Past punches keep the rules they were checked against."
            formId="f-attendance"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() => s.run(() => action(employeeId, v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
          >
            <Field label="Phone punching" htmlFor="a-src" error={s.errors.attendanceSource} hint={`Now: ${v.attendanceSource ? EMPLOYEE_SOURCE_LABEL[effective] : SOURCE_LABEL[effective]}`}>
              <Select id="a-src" value={v.attendanceSource} onChange={(e) => setV((o) => ({ ...o, attendanceSource: e.target.value as "" | AttendanceSourceKey }))}>
                <option value="">Follow branch ({SOURCE_LABEL[a.branchSource]})</option>
                {(Object.keys(EMPLOYEE_SOURCE_LABEL) as AttendanceSourceKey[]).map((k) => (
                  <option key={k} value={k}>
                    {EMPLOYEE_SOURCE_LABEL[k]}
                  </option>
                ))}
              </Select>
            </Field>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">Assigned punch locations</legend>
              <p className="mb-2 text-xs text-fg-muted">
                Phone punches inside these are approved straight away; outside them they go to the manager and HR for approval. Leave all unticked to use the branch&apos;s punch locations.
              </p>
              {s.errors.punchLocationIds && <p className="text-xs text-danger">{s.errors.punchLocationIds}</p>}
              {groups.length === 0 ? (
                <p className="text-sm text-fg-muted">
                  No punch locations yet. Add them on a branch (Organisation, Branches) or a project (Master data, Projects).
                </p>
              ) : (
                groups.map(([group, list]) => (
                  <div key={group} className="mb-2">
                    <div className="text-xs font-medium text-fg-muted">{group}</div>
                    {list.map((o) => (
                      <Checkbox
                        key={o.id}
                        className="flex"
                        label={`${o.name} (${o.radiusM} m)${o.isActive ? "" : " · turned off"}`}
                        checked={v.punchLocationIds.includes(o.id)}
                        disabled={!o.isActive && !v.punchLocationIds.includes(o.id)}
                        onChange={(e) => toggle(o.id, e.target.checked)}
                      />
                    ))}
                  </div>
                ))
              )}
            </fieldset>
            {!allowsPhone(effective) && v.punchLocationIds.length > 0 && (
              <p className="text-xs text-warning">Punch locations only matter once phone punching is on for this person.</p>
            )}
          </FormSheet>
        )
      }
    >
      <AttendanceFacts a={a} />
    </Section>
  );
}

// ─── ESI coverage ──────────────────────────────────────────────────────────

const periodLabel = (start: string) => {
  const [y, m] = start.split("-").map(Number);
  return m === 4 ? `1 Apr ${y} to 30 Sep ${y}` : `1 Oct ${y} to 31 Mar ${y + 1}`;
};

/** ESI decisions per contribution period, with "Record decision for this period" for HR. */
export function EsiCoveragePanel({
  employeeId,
  esi,
  action,
  disabled,
  className,
}: {
  employeeId: string;
  esi: { rows: EsiCoverageRow[]; currentPeriod: string; nextPeriod: string };
  action?: Act;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const init = { periodStart: esi.currentPeriod, covered: true, periodStartWages: "", reason: "" };
  const [v, setV] = React.useState(init);
  const s = useSave();
  const periods = [...new Set([esi.nextPeriod, esi.currentPeriod, ...esi.rows.map((r) => r.periodStart)])].sort().reverse();
  const current = esi.rows.find((r) => r.periodStart === esi.currentPeriod);
  return (
    <Section
      className={className}
      title="ESI coverage"
      description="ESI is decided for a whole contribution period (1 Apr to 30 Sep, 1 Oct to 31 Mar) from the wages at its start."
      action={
        action &&
        !disabled && (
          <FormSheet
            open={open}
            onOpenChange={(o) => {
              setOpen(o);
              if (o) {
                setV(init);
                s.reset();
              }
            }}
            trigger={
              <Button variant="tertiary" size="sm">
                <Plus /> Record decision
              </Button>
            }
            title="Record ESI decision for this period"
            description="If a decision exists for the period, it is replaced. The change is logged."
            formId="f-esi"
            pending={s.pending}
            formError={s.formError}
            onSubmit={() => s.run(() => action(employeeId, v), (r) => (toast.success(r.message ?? "Saved"), setOpen(false)))}
          >
            <Field label="Contribution period" htmlFor="esi-period" required error={s.errors.periodStart}>
              <Select id="esi-period" value={v.periodStart} onChange={(e) => setV((o) => ({ ...o, periodStart: e.target.value }))}>
                {periods.map((p) => (
                  <option key={p} value={p}>
                    {periodLabel(p)}
                    {p === esi.currentPeriod ? " (current)" : p === esi.nextPeriod ? " (next)" : ""}
                  </option>
                ))}
              </Select>
            </Field>
            <Checkbox label="Covered by ESI for this period" checked={v.covered} onChange={(e) => setV((o) => ({ ...o, covered: e.target.checked }))} />
            <Field label="Gross monthly wages at the start of the period (₹)" htmlFor="esi-wages" hint="Optional. Coverage applies when wages are within the ESI limit." error={s.errors.periodStartWages}>
              <Input id="esi-wages" inputMode="decimal" value={v.periodStartWages} onChange={(e) => setV((o) => ({ ...o, periodStartWages: e.target.value.replace(/[^\d.]/g, "") }))} />
            </Field>
            <Field label="Note" htmlFor="esi-reason" error={s.errors.reason}>
              <Textarea id="esi-reason" maxLength={200} value={v.reason} onChange={(e) => setV((o) => ({ ...o, reason: e.target.value }))} placeholder="Why, if not obvious" />
            </Field>
          </FormSheet>
        )
      }
    >
      {esi.rows.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-fg-muted">
          <CalendarClock className="size-4" aria-hidden /> No ESI decision recorded yet. Payroll uses the ESI applicable setting until one is recorded.
        </p>
      ) : (
        <>
          {!current && <p className="mb-3 text-xs text-warning">No decision for the current period ({periodLabel(esi.currentPeriod)}) yet.</p>}
          <ul className="divide-y divide-border">
            {esi.rows.map((r) => (
              <li key={r.id} className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0">
                  <div className="tnum">{periodLabel(r.periodStart)}</div>
                  <div className="text-xs text-fg-muted">
                    {r.wages != null ? `Wages ₹${r.wages.toLocaleString("en-IN")}` : "Wages not noted"}
                    {r.decidedBy ? ` · by ${r.decidedBy}` : ""}
                    {r.reason ? ` · ${r.reason}` : ""}
                  </div>
                </div>
                <StatusPill tone={r.covered ? "success" : "neutral"}>{r.covered ? "Covered" : "Not covered"}</StatusPill>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}
