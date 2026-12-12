import Link from "next/link";
import { ChevronLeft, UserRoundX, Users } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { assignPeople, lastProjectByAssignee, mayAssign, toOption, type PersonOption } from "@/lib/services/tasks/ui-tasks";
import { listActiveProjects, listCategories, listTemplates } from "@/lib/services/tasks/tasks";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { activePeople, assignableIds, shiftInfo } from "@/lib/services/tasks/people";
import { isoWeekdayOfKey, istDateKey, istTime } from "@/lib/services/tasks/core";
import { canOpenReport } from "@/lib/services/tasks/ui-report";
import { AssignForm, type TemplateVM } from "@/components/tasks/assign-form";

export const metadata = { title: "Assign task" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? undefined;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Within this many minutes of the end of the working day, the due chip starts on Tomorrow. */
const LATE_MARGIN_MIN = 15;

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function checklistOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => (typeof x === "string" ? x : x && typeof x === "object" && "text" in x ? String((x as { text: unknown }).text ?? "") : String(x ?? "")))
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 30);
}

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="mb-2 inline-flex min-h-9 items-center gap-1 text-sm text-fg-muted hover:text-primary">
      <ChevronLeft className="size-4" aria-hidden /> {label}
    </Link>
  );
}

export default async function AssignTaskPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requirePermission(["tasks.self", "tasks.assign", "tasks.viewAll"]);
  const sp = await searchParams;
  const back = canOpenReport(ctx) && mayAssign(ctx) ? { href: "/tasks/report", label: "Work report" } : { href: "/tasks", label: "My tasks" };
  const header = <PageHeader title="Assign task" back={<BackLink {...back} />} description="Give work to someone in your team. They see it in My tasks straight away." />;

  if (!ctx.employee) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        {header}
        <Card>
          <EmptyState icon={UserRoundX} title="Assigning work needs an employee record. Ask HR Admin to link your account to your profile." />
        </Card>
      </div>
    );
  }

  if (!mayAssign(ctx)) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        {header}
        <Card>
          <EmptyState
            icon={Users}
            title="Only supervisors can assign tasks, and no one reports to you yet. You can still add your own tasks in My tasks."
            action={
              <Button asChild variant="secondary">
                <Link href="/tasks">Go to My tasks</Link>
              </Button>
            }
          />
        </Card>
      </div>
    );
  }

  const rawTo = one(sp.to);
  const preselectWanted = rawTo && ID_RE.test(rawTo) && rawTo !== ctx.employee.id ? rawTo : null;
  const now = new Date();
  const todayKey = istDateKey(now);

  const [source, allowed, templates, categories, projects, settings, lastProjects] = await Promise.all([
    assignPeople(ctx, preselectWanted),
    assignableIds(ctx),
    listTemplates(ctx),
    listCategories(ctx.tenant.id),
    listActiveProjects(ctx.tenant.id),
    getTaskSettings(ctx.tenant.id),
    lastProjectByAssignee(ctx),
  ]);

  // Template default assignees, kept to people this supervisor may assign to.
  const templateVMs: TemplateVM[] = templates.map((t) => {
    const rule = (t.dueRule ?? {}) as { dayOffset?: unknown; time?: unknown; shiftEnd?: unknown };
    const time = rule.shiftEnd === true ? null : typeof rule.time === "string" && TIME_RE.test(rule.time) ? rule.time : null;
    return {
      id: t.id,
      name: t.name,
      title: t.title,
      description: t.description,
      categoryId: t.categoryId,
      priority: t.priority,
      dayOffset: typeof rule.dayOffset === "number" && Number.isFinite(rule.dayOffset) ? Math.max(0, Math.min(60, Math.round(rule.dayOffset))) : 0,
      time,
      estimatedMinutes: t.estimatedMinutes,
      checklist: checklistOf(t.checklist),
      proofRequired: t.proofRequired,
      verificationRequired: t.verificationRequired,
      defaultProjectId: t.defaultProjectId,
      defaultAssigneeIds: t.defaultAssigneeIds.filter((id) => allowed.has(id)),
      useCount: t.useCount,
      scope: t.scope,
    };
  });

  // People a template may select who aren't in the picker's starter list (large company-wide scopes).
  const known = new Set(source.people.map((p) => p.id));
  const missing = [...new Set(templateVMs.flatMap((t) => t.defaultAssigneeIds))].filter((id) => !known.has(id));
  const extraPeople: PersonOption[] = missing.length ? (await activePeople(ctx.tenant.id, { ids: missing })).map(toOption) : [];

  // Past the usual end of day (the preselected person's shift, else mine, else the company default): start on Tomorrow.
  const shiftFor = source.preselectId ?? ctx.employee.id;
  const shift = (await shiftInfo(ctx.tenant.id, [shiftFor], now)).get(shiftFor);
  const endOfDay = shift?.shiftEnd && TIME_RE.test(shift.shiftEnd) ? shift.shiftEnd : TIME_RE.test(settings.defaultDueTime) ? settings.defaultDueTime : "18:30";
  const lateInDay = toMinutes(istTime(now)) >= toMinutes(endOfDay) - LATE_MARGIN_MIN;

  const verificationMode = settings.verificationMode;

  return (
    <div className="mx-auto w-full max-w-2xl">
      {header}
      {source.total === 0 ? (
        <Card>
          <EmptyState
            icon={Users}
            title="There's no one you can assign work to right now. Ask HR Admin to check reporting lines."
            action={
              <Button asChild variant="secondary">
                <Link href={back.href}>Back to {back.label}</Link>
              </Button>
            }
          />
        </Card>
      ) : (
        <AssignForm
          source={{ people: source.people, recentIds: source.recentIds, groups: source.groups, searchRemote: source.searchRemote, total: source.total }}
          extraPeople={extraPeople}
          preselectId={source.preselectId}
          templates={templateVMs}
          projects={projects}
          categories={categories.map((c) => ({ id: c.id, name: c.name, colour: c.colour }))}
          projectRequired={settings.projectRequired}
          verificationMode={verificationMode}
          lastProjects={lastProjects}
          todayKey={todayKey}
          todayWeekday={isoWeekdayOfKey(todayKey)}
          lateInDay={lateInDay}
        />
      )}
    </div>
  );
}
