import { ok, readQuery } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { can } from "@/lib/rbac";
import { BLOCKED_REASONS, CANCEL_REASONS, REASSIGN_REASONS, REOPEN_REASONS } from "@/lib/services/tasks/core";
import { activePeople, assignableIds, assignsCompanyWide, canAssign } from "@/lib/services/tasks/people";
import { getTaskSettings } from "@/lib/services/tasks/settings";
import { listActiveProjects, listCategories, listTemplates, recentAssignees } from "@/lib/services/tasks/tasks";
import { person } from "@/app/api/v1/tasks/_lib/api";
import { TASK_USER_CANCEL_REASONS, TaskOptionsQuerySchema, type TaskOptionsResponse } from "@/shared/tasks";
import { TASKS_SETTINGS_MANAGE } from "@/lib/modules/tasks";

/** Above this many assignable people (MD in a large company) the list is cut; search with ?q=. */
const PEOPLE_CAP = 300;

// GET /api/v1/tasks/options?q=: what the assign sheet needs. People I may
// assign to (recent first), projects, categories, templates, settings flags
// and the reason chips.
export const GET = authed(["tasks.self", "tasks.assign"], async (req, { ctx }) => {
  const q = readQuery(req, TaskOptionsQuerySchema);
  const [settings, recentIds, allowed, projects, categories, templates] = await Promise.all([
    getTaskSettings(ctx.tenant.id),
    recentAssignees(ctx),
    assignableIds(ctx),
    listActiveProjects(ctx.tenant.id),
    listCategories(ctx.tenant.id),
    listTemplates(ctx),
  ]);
  let people = allowed.size ? await activePeople(ctx.tenant.id, { ids: [...allowed] }) : [];
  if (q.q) {
    const needle = q.q.toLowerCase();
    people = people.filter((p) => p.name.toLowerCase().includes(needle) || p.code.toLowerCase().includes(needle) || (p.designation ?? "").toLowerCase().includes(needle));
  }
  const recent = new Set(recentIds.filter((id) => allowed.has(id)));
  const order = new Map([...recent].map((id, i) => [id, i]));
  people.sort((a, b) => (order.get(a.id) ?? 1e6) - (order.get(b.id) ?? 1e6) || a.name.localeCompare(b.name));
  const truncated = people.length > PEOPLE_CAP;
  if (truncated) people = people.slice(0, PEOPLE_CAP);

  const data: TaskOptionsResponse = {
    canAssign: canAssign(ctx),
    companyWide: assignsCompanyWide(ctx),
    people: people.map((p) => ({ ...person(p)!, recent: recent.has(p.id) })),
    peopleTruncated: truncated,
    recentIds: [...recent],
    projects,
    categories: categories.map((c) => ({ id: c.id, name: c.name, colour: c.colour, defaultProofRequired: c.defaultProofRequired, verificationMode: c.verificationMode })),
    templates: templates.map((t) => ({
      id: t.id,
      name: t.name,
      scope: t.scope,
      title: t.title,
      description: t.description,
      categoryId: t.categoryId,
      priority: t.priority,
      dueRule: t.dueRule,
      estimatedMinutes: t.estimatedMinutes,
      checklist: Array.isArray(t.checklist) ? (t.checklist as unknown[]).map(String) : [],
      proofRequired: t.proofRequired,
      verificationRequired: t.verificationRequired,
      defaultProjectId: t.defaultProjectId,
      defaultAssigneeIds: t.defaultAssigneeIds.filter((id) => allowed.has(id)),
      useCount: t.useCount,
    })),
    settings: {
      verificationMode: settings.verificationMode,
      projectRequired: settings.projectRequired,
      proofCameraOnly: settings.proofCameraOnly,
      defaultDueTime: settings.defaultDueTime,
      dueSoonMinutes: settings.dueSoonMinutes,
      canSaveSharedTemplates: can(ctx.roles, TASKS_SETTINGS_MANAGE),
    },
    reasons: {
      blocked: (Object.keys(BLOCKED_REASONS) as (keyof typeof BLOCKED_REASONS)[]).map((key) => ({ key, label: BLOCKED_REASONS[key] })),
      cancel: TASK_USER_CANCEL_REASONS.map((key) => ({ key, label: CANCEL_REASONS[key] })),
      reopen: [...REOPEN_REASONS],
      reassign: [...REASSIGN_REASONS],
    },
  };
  return ok(data);
});
