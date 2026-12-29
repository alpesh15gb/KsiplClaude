"use client";

import * as React from "react";
import { Input, Select } from "@/components/ui/input";
import type { SettingsBundle } from "@/lib/services/tasks/admin";
import { saveTimesheetPolicyAction } from "@/app/(app)/tasks/settings/actions";
import { SaveBar, SettingRow, SettingsSection, SwitchRow, WEEKDAYS_ISO, useSettingsForm } from "./settings-common";

type P = SettingsBundle["policy"];

const MODES: { value: P["mode"]; label: string; hint: string }[] = [
  { value: "OFF", label: "Off", hint: "No timesheets. Attendance hours only." },
  { value: "TASK", label: "Hours against tasks and projects", hint: "Office staff log time per task or project." },
  { value: "DAILY_SUMMARY", label: "Daily summary", hint: "One line a day: what I worked on and how long." },
  { value: "SITE", label: "Site activities", hint: "Site staff log hours by activity; supervisors can log for the crew." },
  { value: "QS", label: "QS work (bills, work orders, reports)", hint: "QS staff log each line against a project and a bill, work order, program, report or meeting, and move its stage." },
];

export function TimesheetPolicyForm({ policy }: { policy: P }) {
  const saved = React.useMemo(() => {
    const { updatedAt: _u, ...rest } = policy;
    void _u;
    return rest;
  }, [policy]);
  const f = useSettingsForm(saved, saveTimesheetPolicyAction);
  const v = f.values;
  const off = v.mode === "OFF";

  return (
    <div className="flex flex-col gap-4">
      <SettingsSection title="How people log time">
        <SettingRow label="Timesheet type" hint={MODES.find((m) => m.value === v.mode)?.hint} htmlFor="ts-mode">
          <Select id="ts-mode" value={v.mode} onChange={(e) => f.set("mode", e.target.value as P["mode"])} className="sm:w-72">
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SettingRow label="Submit every" hint="Weekly suits most teams. Daily suits site crews paid by the day." htmlFor="ts-period">
          <Select id="ts-period" value={v.period} disabled={off} onChange={(e) => f.set("period", e.target.value as P["period"])} className="sm:w-44">
            <option value="WEEKLY">Week</option>
            <option value="DAILY">Day</option>
          </Select>
        </SettingRow>
        <SettingRow label="Week starts on" htmlFor="ts-start">
          <Select id="ts-start" value={String(v.weekStartDay)} disabled={off || v.period === "DAILY"} onChange={(e) => f.set("weekStartDay", Number(e.target.value))} className="sm:w-44">
            {WEEKDAYS_ISO.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SettingRow label="Most hours in a day" hint="Entries above this are refused." htmlFor="ts-max" error={f.errors.maxMinutesPerDay}>
          <Select id="ts-max" value={String(v.maxMinutesPerDay)} disabled={off} onChange={(e) => f.set("maxMinutesPerDay", Number(e.target.value))} className="sm:w-44">
            {[600, 720, 840, 960, 1440].concat([600, 720, 840, 960, 1440].includes(v.maxMinutesPerDay) ? [] : [v.maxMinutesPerDay]).map((m) => (
              <option key={m} value={m}>
                {m === 1440 ? "No limit (24 hours)" : `${m / 60} hours`}
              </option>
            ))}
          </Select>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Compare with attendance" description="Each day's logged hours are compared with the first and last punch on the attendance device.">
        <SettingRow label="Amber when logged is less by more than" hint="Shows the day in amber for the manager." htmlFor="ts-amber" error={f.errors.amberGapMinutes}>
          <div className="flex items-center gap-2 sm:justify-end">
            <Input id="ts-amber" type="number" min={0} max={600} step={15} className="tnum w-24" value={v.amberGapMinutes} disabled={off} onChange={(e) => f.set("amberGapMinutes", Number(e.target.value))} />
            <span className="text-sm text-fg-muted">minutes</span>
          </div>
        </SettingRow>
        <SettingRow label="Red when logged is more by more than" hint="Logging more than you were on site needs a look." htmlFor="ts-red" error={f.errors.redOverMinutes}>
          <div className="flex items-center gap-2 sm:justify-end">
            <Input id="ts-red" type="number" min={0} max={600} step={5} className="tnum w-24" value={v.redOverMinutes} disabled={off} onChange={(e) => f.set("redOverMinutes", Number(e.target.value))} />
            <span className="text-sm text-fg-muted">minutes</span>
          </div>
        </SettingRow>
        <SwitchRow label="Ask for a note on red days" hint="People must explain before they can submit." checked={v.requireNoteOnRed} disabled={off} onChange={(x) => f.set("requireNoteOnRed", x)} />
      </SettingsSection>

      <SettingsSection title="Approval">
        <SwitchRow label="Hours a supervisor logs for the crew count as approved" hint="For site staff without phones. The supervisor's entry is the approval." checked={v.teamEntryAutoApprove} disabled={off} onChange={(x) => f.set("teamEntryAutoApprove", x)} />
        <SwitchRow label="Overtime needs a timesheet" hint="Overtime is paid only for days with logged hours." checked={v.otRequiresTimesheet} disabled={off} onChange={(x) => f.set("otRequiresTimesheet", x)} />
        <SwitchRow label="Mark hours as billable" hint="Adds a billable tick to entries, for client billing reports." checked={v.billableEnabled} disabled={off} onChange={(x) => f.set("billableEnabled", x)} />
      </SettingsSection>

      <SaveBar dirty={f.dirty} count={f.changedCount} pending={f.pending} onSave={f.save} onReset={f.reset} />
    </div>
  );
}
