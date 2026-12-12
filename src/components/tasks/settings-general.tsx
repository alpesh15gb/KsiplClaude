"use client";

// Task settings (spec §7.11): who can assign, checking work, due times,
// summaries and digests, privacy. Company-wide row.
import * as React from "react";
import { Input, Select } from "@/components/ui/input";
import type { SettingsBundle } from "@/lib/services/tasks/admin";
import { saveTaskSettingsAction } from "@/app/(app)/tasks/settings/actions";
import { SaveBar, SettingRow, SettingsSection, Switch, SwitchRow, WEEKDAYS_ISO, useSettingsForm } from "./settings-common";

type S = SettingsBundle["settings"];

export function TaskSettingsForm({ settings }: { settings: S }) {
  const saved = React.useMemo(() => {
    const { updatedAt: _u, ...rest } = settings;
    void _u;
    return rest;
  }, [settings]);
  const f = useSettingsForm(saved, saveTaskSettingsAction);
  const v = f.values;

  return (
    <div className="flex flex-col gap-4">
      <SettingsSection title="Who can assign work" description="Supervisors always assign to their own team; the MD can assign to anyone.">
        <SettingRow label="Colleagues assigning to each other" hint="Off means only supervisors and the MD assign. Employees can still propose tasks to their supervisor." htmlFor="peer">
          <Select id="peer" value={v.peerAssignment} onChange={(e) => f.set("peerAssignment", e.target.value)} className="sm:w-56">
            <option value="OFF">Not allowed</option>
            <option value="SAME_MANAGER">Same supervisor only</option>
            <option value="SAME_DEPARTMENT">Same department only</option>
            <option value="ANYONE">Anyone</option>
          </Select>
        </SettingRow>
        <SwitchRow label="Dotted-line managers can assign" hint="Lets functional (dotted-line) managers assign to the people linked to them." checked={v.functionalManagersCanAssign} onChange={(x) => f.set("functionalManagersCanAssign", x)} />
        <SwitchRow label="HR Admin can assign company-wide" hint="Useful for onboarding paperwork. Otherwise HR assigns only to their own team." checked={v.hrCanAssignCompanyWide} onChange={(x) => f.set("hrCanAssignCompanyWide", x)} />
        <SwitchRow label="Project or site is required on every task" hint="Turn on for site teams so every task is linked to a site." checked={v.projectRequired} onChange={(x) => f.set("projectRequired", x)} />
      </SettingsSection>

      <SettingsSection title="Checking work" description="How finished work is confirmed.">
        <SettingRow label="Supervisor check after Done" hint="Required shows “Done · to check” until the verifier confirms it." htmlFor="verify">
          <Select id="verify" value={v.verificationMode} onChange={(e) => f.set("verificationMode", e.target.value as S["verificationMode"])} className="sm:w-56">
            <option value="OFF">Off</option>
            <option value="OPTIONAL">Optional</option>
            <option value="REQUIRED">Required</option>
          </Select>
        </SettingRow>
        <SwitchRow label="Count only checked tasks as done in reports" hint="When off, a task counts as done once the employee marks it Done." checked={v.countOnlyVerified} onChange={(x) => f.set("countOnlyVerified", x)} />
        <SwitchRow label="Proof photos from the camera only" hint="Blocks gallery uploads for proof. Capture time and location are kept when the phone allows." checked={v.proofCameraOnly} onChange={(x) => f.set("proofCameraOnly", x)} />
      </SettingsSection>

      <SettingsSection title="Due dates" description="Used when a task has no shift-based due time.">
        <SettingRow label="Default due time" hint="For people with no shift. “Today” and “Tomorrow” chips use the shift end." htmlFor="due" error={f.errors.defaultDueTime}>
          <Input id="due" type="time" value={v.defaultDueTime} onChange={(e) => f.set("defaultDueTime", e.target.value)} className="tnum sm:w-36" />
        </SettingRow>
        <SettingRow label="“Due soon” warning" hint="How long before the due time a task is marked as due soon." htmlFor="soon" error={f.errors.dueSoonMinutes}>
          <Select id="soon" value={String(v.dueSoonMinutes)} onChange={(e) => f.set("dueSoonMinutes", Number(e.target.value))} className="sm:w-44">
            {[30, 60, 120, 180, 240, 480].concat([30, 60, 120, 180, 240, 480].includes(v.dueSoonMinutes) ? [] : [v.dueSoonMinutes]).map((m) => (
              <option key={m} value={m}>
                {m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? "" : "s"}`}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SwitchRow label="Carry unfinished tasks forward automatically" hint="Open tasks move to the next working day at midnight, with a “Carried forward” tag." checked={v.autoCarryForward} onChange={(x) => f.set("autoCarryForward", x)} />
      </SettingsSection>

      <SettingsSection title="Summaries and reports">
        <SettingRow label="End-of-day summary to supervisors" hint="Sent on working days: what was done and what is pending." htmlFor="eod" error={f.errors.eodSummaryTime}>
          <Input id="eod" type="time" value={v.eodSummaryTime} onChange={(e) => f.set("eodSummaryTime", e.target.value)} className="tnum sm:w-36" />
        </SettingRow>
        <SwitchRow label="Also email the end-of-day summary" hint="Push and in-app are always on." checked={v.eodEmailCopy} onChange={(x) => f.set("eodEmailCopy", x)} />
        <SettingRow label="MD daily digest" hint="Yesterday's work across the company, every morning." htmlFor="mdd" error={f.errors.mdDailyDigestTime}>
          <div className="flex items-center gap-3 sm:justify-end">
            <Switch checked={v.mdDailyDigestTime !== null} onChange={(on) => f.set("mdDailyDigestTime", on ? "08:30" : null)} label="Send the MD daily digest" />
            {v.mdDailyDigestTime !== null && <Input id="mdd" type="time" value={v.mdDailyDigestTime} onChange={(e) => f.set("mdDailyDigestTime", e.target.value)} className="tnum w-36" />}
          </div>
        </SettingRow>
        <SettingRow label="MD weekly digest" hint="The week in one summary, at the daily digest time." htmlFor="mdw">
          <Select id="mdw" value={v.mdWeeklyDigestDay === null ? "" : String(v.mdWeeklyDigestDay)} onChange={(e) => f.set("mdWeeklyDigestDay", e.target.value ? Number(e.target.value) : null)} className="sm:w-44">
            <option value="">Don&rsquo;t send</option>
            {WEEKDAYS_ISO.map((d) => (
              <option key={d.value} value={d.value}>
                Every {d.label}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SwitchRow label="Leave days don't count against on-time %" hint="Tasks due on a day of approved leave are still listed, but not counted as late." checked={v.excludeLeaveDaysFromOnTime} onChange={(x) => f.set("excludeLeaveDaysFromOnTime", x)} />
      </SettingsSection>

      <SettingsSection title="Privacy and notifications">
        <SwitchRow label="Supervisors can see personal to-dos" hint="Personal tasks are never counted in reports either way." checked={v.managersSeePersonalTasks} onChange={(x) => f.set("managersSeePersonalTasks", x)} />
        <SettingRow label="Quiet hours" hint="No task pings in this window; they arrive when it ends. Approvals assigned to someone still go through." error={f.errors.quietHoursStart ?? f.errors.quietHoursEnd}>
          <div className="flex items-center gap-2 sm:justify-end">
            <Input type="time" aria-label="Quiet hours start" value={v.quietHoursStart} onChange={(e) => f.set("quietHoursStart", e.target.value)} className="tnum w-32" />
            <span className="text-sm text-fg-muted">to</span>
            <Input type="time" aria-label="Quiet hours end" value={v.quietHoursEnd} onChange={(e) => f.set("quietHoursEnd", e.target.value)} className="tnum w-32" />
          </div>
        </SettingRow>
        <SettingRow label="Keep task photos and files for" hint="After a task is closed. Then they're deleted, with an audit entry." htmlFor="ret" error={f.errors.attachmentRetentionDays}>
          <Select id="ret" value={String(v.attachmentRetentionDays)} onChange={(e) => f.set("attachmentRetentionDays", Number(e.target.value))} className="sm:w-44">
            {[365, 730, 1095, 1825, 2555, 3650].concat([365, 730, 1095, 1825, 2555, 3650].includes(v.attachmentRetentionDays) ? [] : [v.attachmentRetentionDays]).map((d) => (
              <option key={d} value={d}>
                {d % 365 === 0 ? `${d / 365} year${d === 365 ? "" : "s"}` : `${d} days`}
              </option>
            ))}
          </Select>
        </SettingRow>
      </SettingsSection>

      <SaveBar dirty={f.dirty} count={f.changedCount} pending={f.pending} onSave={f.save} onReset={f.reset} />
    </div>
  );
}
