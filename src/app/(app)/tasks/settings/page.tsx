import { forbidden } from "next/navigation";
import { requireContext } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { getSettingsBundle, isTaskAdmin } from "@/lib/services/tasks/admin";
import { listRules } from "@/lib/services/tasks/recurring";
import { addDaysKey, istDateKey, occursOn } from "@/lib/services/tasks/core";
import { TaskSettingsForm } from "@/components/tasks/settings-general";
import { CategoriesSettings } from "@/components/tasks/settings-categories";
import { TemplatesSettings } from "@/components/tasks/settings-templates";
import { RecurringSettings } from "@/components/tasks/settings-recurring";
import { TimesheetPolicyForm } from "@/components/tasks/settings-timesheets";
import { ActivitiesSettings } from "@/components/tasks/settings-activities";

export const metadata = { title: "Task & timesheet settings" };

const PATH = "/tasks/settings";

const TABS = [
  { key: "general", label: "General", description: "Who can assign work, checking, due times, summaries and privacy." },
  { key: "categories", label: "Categories", description: "The categories people pick when they assign a task." },
  { key: "templates", label: "Templates", description: "Ready-made tasks supervisors can pick when assigning work." },
  { key: "recurring", label: "Recurring tasks", description: "Tasks that are created automatically on a schedule." },
  { key: "timesheets", label: "Timesheets", description: "How people log their hours and when a day is flagged." },
  { key: "activities", label: "Activity types", description: "The kinds of site work people log hours against." },
] as const;

type TabKey = (typeof TABS)[number]["key"];

function isTab(v: unknown): v is TabKey {
  return typeof v === "string" && TABS.some((t) => t.key === v);
}

/** First date key from `fromKey` on which the rule produces a task (before week offs, holidays and leave). */
function nextOccurrence(rule: Parameters<typeof occursOn>[0], fromKey: string): string | null {
  let key = fromKey;
  for (let i = 0; i < 400; i++) {
    if (occursOn(rule, key)) return key;
    key = addDaysKey(key, 1);
  }
  return null;
}

export default async function TaskSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireContext();
  if (!isTaskAdmin(ctx)) forbidden();

  const sp = await searchParams;
  const raw = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: TabKey = isTab(raw) ? raw : "general";

  const res = await getSettingsBundle(ctx);
  if (!res.ok) forbidden();
  const bundle = res.data;

  // Next run date per recurring rule (only needed on that tab).
  const today = istDateKey(new Date());
  let nextOn: Record<string, string | null> = {};
  if (tab === "recurring") {
    const { rules } = await listRules(ctx.tenant.id);
    nextOn = Object.fromEntries(
      rules.map((r) => {
        const last = r.lastGeneratedOn ? r.lastGeneratedOn.toISOString().slice(0, 10) : null;
        const from = last && last >= today ? addDaysKey(last, 1) : today;
        const like = {
          frequency: r.frequency,
          interval: r.interval,
          byWeekdays: r.byWeekdays,
          byMonthDay: r.byMonthDay,
          startDate: r.startDate.toISOString().slice(0, 10),
          endDate: r.endDate ? r.endDate.toISOString().slice(0, 10) : null,
          pausedAt: r.pausedAt,
        };
        return [r.id, nextOccurrence(like, from)];
      }),
    );
  }

  const current = TABS.find((t) => t.key === tab)!;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Task & timesheet settings" description="Company-wide rules for tasks and timesheets. Changes apply from the next task or entry." />

      <div className="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        <Segmented
          label="Settings sections"
          value={tab}
          className="min-w-max"
          items={TABS.map((t) => ({ key: t.key, label: t.label, href: t.key === "general" ? PATH : `${PATH}?tab=${t.key}` }))}
        />
      </div>
      <p className="-mt-1 text-sm text-fg-muted">{current.description}</p>

      {tab === "general" && <TaskSettingsForm settings={bundle.settings} />}
      {tab === "categories" && <CategoriesSettings categories={bundle.categories} />}
      {tab === "templates" && <TemplatesSettings templates={bundle.templates} categories={bundle.categories} />}
      {tab === "recurring" && <RecurringSettings rules={bundle.rules} nextOn={nextOn} today={today} />}
      {tab === "timesheets" && <TimesheetPolicyForm policy={bundle.policy} />}
      {tab === "activities" && <ActivitiesSettings activities={bundle.activities} policy={{ mode: bundle.policy.mode, billableEnabled: bundle.policy.billableEnabled }} />}
    </div>
  );
}
