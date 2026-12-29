// Tasks & timesheets admin (spec §7.11, §7.2, §8.6) plus small read helpers
// for the Timesheets screens. Settings, categories, templates, recurring rules
// and activity types are managed by HR Admin or MD; a supervisor can pause or
// resume the recurring rules they created. Every write is tenant-scoped,
// validated with zod and audited. Server-only.
import "server-only";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { describeRecurrence, type TimesheetStatusKey } from "./core";
import { fail, ok, parse, zBool, zCode, zInt, zOpt, zOptInt, zReq, zRefId, type Result } from "@/lib/services/org-common";
import { getTaskSettings, getTimesheetPolicy } from "./settings";
import { listRules, setRulePaused } from "./recurring";
import { activePeople, peopleByIds, punchesByDay } from "./people";
import { decideTimesheet, saveEntry, type PeriodRange } from "./timesheets";
import { TaskError } from "./tasks";

// ─── Access ──────────────────────────────────────────────────────────────

export function isTaskAdmin(ctx: AppContext): boolean {
  return ctx.roles.includes("HR_ADMIN") || ctx.roles.includes("MD");
}

const ADMIN_ONLY = "Only HR Admin or the MD can change task settings.";

async function safeAudit(ctx: AppContext, action: string, entity: string, id: string | null, change: { before?: unknown; after?: unknown; reason?: string }) {
  try {
    await audit(ctx, action, entity, id, change);
  } catch {
    // An audit hiccup must not undo a saved change; the row itself is the record.
  }
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const zTime = (label: string) => z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: `Enter ${label}` }).regex(TIME_RE, `Enter ${label} like 19:00`));
const zOptTime = (label: string) =>
  z.preprocess((v) => (v === "" || v === undefined ? null : typeof v === "string" ? v.trim() : v), z.string().regex(TIME_RE, `Enter ${label} like 08:30`).nullable());

// ─── Settings bundle (one read for the whole settings screen) ─────────────

export type SettingsBundle = Awaited<ReturnType<typeof loadBundle>>;

export async function getSettingsBundle(ctx: AppContext): Promise<Result<SettingsBundle>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  return ok(await loadBundle(ctx));
}

async function loadBundle(ctx: AppContext) {
  const tenantId = ctx.tenant.id;
  const [settings, policy, categories, templates, rulesData, activities, projects, departments] = await Promise.all([
    getTaskSettings(tenantId),
    getTimesheetPolicy(tenantId),
    prisma.taskCategory.findMany({ where: { tenantId }, include: { _count: { select: { tasks: true } } }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.taskTemplate.findMany({
      where: { tenantId, scope: { in: ["COMPANY", "DEPARTMENT"] } },
      orderBy: [{ isActive: "desc" }, { useCount: "desc" }, { name: "asc" }],
      take: 300,
    }),
    rulesView(ctx),
    prisma.activityType.findMany({ where: { tenantId }, include: { _count: { select: { entries: true } } }, orderBy: [{ isActive: "desc" }, { name: "asc" }] }),
    prisma.project.findMany({ where: { tenantId, status: "ACTIVE" }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { tenantId }, select: { id: true, name: true } }),
  ]);
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  const catById = new Map(categories.map((c) => [c.id, { id: c.id, name: c.name, colour: c.colour }]));
  const ruleCounts = templates.length
    ? new Map((await prisma.recurrenceRule.groupBy({ by: ["templateId"], where: { tenantId, templateId: { in: templates.map((t) => t.id) } }, _count: { _all: true } })).map((g) => [g.templateId, g._count._all]))
    : new Map<string, number>();
  return {
    settings: {
      verificationMode: settings.verificationMode,
      countOnlyVerified: settings.countOnlyVerified,
      peerAssignment: settings.peerAssignment,
      functionalManagersCanAssign: settings.functionalManagersCanAssign,
      hrCanAssignCompanyWide: settings.hrCanAssignCompanyWide,
      projectRequired: settings.projectRequired,
      proofCameraOnly: settings.proofCameraOnly,
      managersSeePersonalTasks: settings.managersSeePersonalTasks,
      autoCarryForward: settings.autoCarryForward,
      excludeLeaveDaysFromOnTime: settings.excludeLeaveDaysFromOnTime,
      dueSoonMinutes: settings.dueSoonMinutes,
      defaultDueTime: settings.defaultDueTime,
      eodSummaryTime: settings.eodSummaryTime,
      eodEmailCopy: settings.eodEmailCopy,
      mdDailyDigestTime: settings.mdDailyDigestTime,
      mdWeeklyDigestDay: settings.mdWeeklyDigestDay,
      quietHoursStart: settings.quietHoursStart,
      quietHoursEnd: settings.quietHoursEnd,
      attachmentRetentionDays: settings.attachmentRetentionDays,
      updatedAt: settings.updatedAt,
    },
    policy: policyView(policy),
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      colour: c.colour,
      defaultProofRequired: c.defaultProofRequired,
      verificationMode: c.verificationMode,
      isActive: c.isActive,
      department: c.departmentId ? (deptName.get(c.departmentId) ?? null) : null,
      taskCount: c._count.tasks,
    })),
    templates: templates.map((t) => {
      const due = (t.dueRule ?? {}) as { dayOffset?: number; time?: string; shiftEnd?: boolean };
      return {
        id: t.id,
        name: t.name,
        scope: t.scope,
        department: t.departmentId ? (deptName.get(t.departmentId) ?? null) : null,
        title: t.title,
        description: t.description,
        categoryId: t.categoryId,
        category: t.categoryId ? (catById.get(t.categoryId) ?? null) : null,
        priority: t.priority,
        estimatedMinutes: t.estimatedMinutes,
        checklist: Array.isArray(t.checklist) ? (t.checklist as unknown[]).map((x) => (typeof x === "string" ? x : typeof x === "object" && x && "text" in x ? String((x as { text: unknown }).text) : String(x))) : [],
        proofRequired: t.proofRequired,
        verificationRequired: t.verificationRequired,
        dueDayOffset: typeof due.dayOffset === "number" ? due.dayOffset : 0,
        dueTime: typeof due.time === "string" && TIME_RE.test(due.time) ? due.time : due.shiftEnd ? null : "18:30",
        useCount: t.useCount,
        ruleCount: ruleCounts.get(t.id) ?? 0,
        isActive: t.isActive,
      };
    }),
    rules: rulesData,
    activities: activities.map((a) => ({ id: a.id, code: a.code, name: a.name, billable: a.billable, unit: a.unit, isActive: a.isActive, entryCount: a._count.entries, department: a.departmentId ? (deptName.get(a.departmentId) ?? null) : null })),
    projects,
  };
}

function policyView(p: Awaited<ReturnType<typeof getTimesheetPolicy>>) {
  const rem = (p.reminders ?? {}) as { friday?: string | null; monday?: string | null };
  return {
    mode: p.mode,
    period: p.period,
    weekStartDay: p.weekStartDay,
    amberGapMinutes: p.amberGapMinutes,
    redOverMinutes: p.redOverMinutes,
    requireNoteOnRed: p.requireNoteOnRed,
    maxMinutesPerDay: p.maxMinutesPerDay,
    reminders: { friday: typeof rem.friday === "string" ? rem.friday : null, monday: typeof rem.monday === "string" ? rem.monday : null },
    costBasis: p.costBasis,
    standardHoursPerMonth: Number(p.standardHoursPerMonth),
    billableEnabled: p.billableEnabled,
    teamEntryAutoApprove: p.teamEntryAutoApprove,
    otRequiresTimesheet: p.otRequiresTimesheet,
    managersSeeCost: p.managersSeeCost,
    includeOtCost: p.includeOtCost,
    updatedAt: p.updatedAt,
  };
}

/** Recurring rules as the settings list shows them. A supervisor sees only their own. */
export async function rulesView(ctx: AppContext, onlyMine = false) {
  const { rules, people } = await listRules(ctx.tenant.id, onlyMine ? (ctx.employee?.id ?? "__none__") : undefined);
  const extra = await peopleByIds(ctx.tenant.id, rules.flatMap((r) => [r.createdById, r.backupEmployeeId]));
  const projectIds = [...new Set(rules.map((r) => r.projectId).filter((x): x is string => !!x))];
  const projects = projectIds.length ? new Map((await prisma.project.findMany({ where: { tenantId: ctx.tenant.id, id: { in: projectIds } }, select: { id: true, code: true, name: true } })).map((p) => [p.id, p])) : new Map<string, { id: string; code: string; name: string }>();
  return rules.map((r) => ({
    id: r.id,
    title: r.template.title,
    priority: r.template.priority,
    proofRequired: r.template.proofRequired,
    schedule: describeRecurrence({ frequency: r.frequency, interval: r.interval, byWeekdays: r.byWeekdays, byMonthDay: r.byMonthDay }),
    dueTime: r.dueTime,
    startDate: r.startDate.toISOString().slice(0, 10),
    endDate: r.endDate ? r.endDate.toISOString().slice(0, 10) : null,
    paused: !!r.pausedAt,
    pausedAt: r.pausedAt,
    lastGeneratedOn: r.lastGeneratedOn ? r.lastGeneratedOn.toISOString().slice(0, 10) : null,
    createdBy: extra.get(r.createdById)?.name ?? null,
    createdById: r.createdById,
    mine: r.createdById === ctx.employee?.id,
    backup: r.backupEmployeeId ? (extra.get(r.backupEmployeeId)?.name ?? null) : null,
    project: r.projectId ? (projects.get(r.projectId) ?? null) : null,
    assignees: r.assigneeEmployeeIds.map((id) => people.get(id)).filter((p): p is NonNullable<typeof p> => !!p).map((p) => ({ id: p.id, name: p.name, photoUrl: p.photoUrl })),
    skipNonWorkingDays: r.skipNonWorkingDays,
  }));
}

// ─── Task settings ───────────────────────────────────────────────────────

const taskSettingsSchema = z
  .object({
    verificationMode: z.enum(["OFF", "OPTIONAL", "REQUIRED"]),
    countOnlyVerified: zBool,
    peerAssignment: z.enum(["OFF", "SAME_MANAGER", "SAME_DEPARTMENT", "ANYONE"]),
    functionalManagersCanAssign: zBool,
    hrCanAssignCompanyWide: zBool,
    projectRequired: zBool,
    proofCameraOnly: zBool,
    managersSeePersonalTasks: zBool,
    autoCarryForward: zBool,
    excludeLeaveDaysFromOnTime: zBool,
    dueSoonMinutes: zInt("due soon lead time", 15, 1440),
    defaultDueTime: zTime("a default due time"),
    eodSummaryTime: zTime("a summary time"),
    eodEmailCopy: zBool,
    mdDailyDigestTime: zOptTime("a digest time"),
    mdWeeklyDigestDay: zOptInt("weekly digest day", 1, 7),
    quietHoursStart: zTime("a start time"),
    quietHoursEnd: zTime("an end time"),
    attachmentRetentionDays: zInt("retention", 30, 3650),
  })
  .partial();

export async function saveTaskSettings(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const p = parse(taskSettingsSchema, input);
  if (!p.ok) return p;
  const before = await getTaskSettings(ctx.tenant.id);
  const after = await prisma.taskSettings.update({ where: { id: before.id }, data: p.data });
  await safeAudit(ctx, "tasks.settings.update", "TaskSettings", after.id, { before: pick(before, Object.keys(p.data)), after: p.data });
  return ok({ id: after.id }, "Task settings saved.");
}

// ─── Timesheet policy ────────────────────────────────────────────────────

const policySchema = z
  .object({
    mode: z.enum(["OFF", "TASK", "DAILY_SUMMARY", "SITE", "QS"]),
    period: z.enum(["WEEKLY", "DAILY"]),
    weekStartDay: zInt("week start day", 1, 7),
    amberGapMinutes: zInt("the amber gap", 0, 600),
    redOverMinutes: zInt("the red margin", 0, 600),
    requireNoteOnRed: zBool,
    maxMinutesPerDay: zInt("the daily maximum", 60, 1440),
    reminders: z.object({ friday: zOptTime("a reminder time"), monday: zOptTime("a reminder time") }),
    costBasis: z.enum(["CTC", "GROSS"]),
    standardHoursPerMonth: zInt("standard hours", 100, 300),
    billableEnabled: zBool,
    teamEntryAutoApprove: zBool,
    otRequiresTimesheet: zBool,
    managersSeeCost: zBool,
    includeOtCost: zBool,
  })
  .partial();

export async function saveTimesheetPolicy(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const p = parse(policySchema, input);
  if (!p.ok) return p;
  const before = await getTimesheetPolicy(ctx.tenant.id);
  const data: Prisma.TimesheetPolicyUpdateInput = { ...p.data, reminders: p.data.reminders ? (p.data.reminders as Prisma.InputJsonValue) : undefined };
  const after = await prisma.timesheetPolicy.update({ where: { id: before.id }, data });
  await safeAudit(ctx, "tasks.timesheet_policy.update", "TimesheetPolicy", after.id, { before: policyView(before), after: policyView(after) });
  return ok({ id: after.id }, "Timesheet rules saved.");
}

// ─── Categories ──────────────────────────────────────────────────────────

const categorySchema = z.object({
  id: zRefId,
  name: zReq("a name", 60),
  colour: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : "#0B6E73"), z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour")),
  defaultProofRequired: zBool,
  verificationMode: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.enum(["OFF", "OPTIONAL", "REQUIRED"]).nullable()),
});

export async function saveCategory(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const p = parse(categorySchema, input);
  if (!p.ok) return p;
  const { id, ...data } = p.data;
  try {
    if (id) {
      const before = await prisma.taskCategory.findFirst({ where: { id, tenantId: ctx.tenant.id } });
      if (!before) return fail(404, "That category no longer exists. Refresh and try again.");
      const after = await prisma.taskCategory.update({ where: { id }, data });
      await safeAudit(ctx, "tasks.category.update", "TaskCategory", id, { before: pick(before, Object.keys(data)), after: data });
      return ok({ id: after.id }, `Saved "${after.name}".`);
    }
    const created = await prisma.taskCategory.create({ data: { ...data, tenantId: ctx.tenant.id } });
    await safeAudit(ctx, "tasks.category.create", "TaskCategory", created.id, { after: data });
    return ok({ id: created.id }, `Added "${created.name}".`);
  } catch (e) {
    if (isUnique(e)) return fail(409, "A category with this name already exists.", { name: ["A category with this name already exists."] });
    throw e;
  }
}

export async function setCategoryActive(ctx: AppContext, input: { id: string; active: boolean }): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const before = await prisma.taskCategory.findFirst({ where: { id: String(input?.id ?? ""), tenantId: ctx.tenant.id } });
  if (!before) return fail(404, "That category no longer exists. Refresh and try again.");
  const active = !!input.active;
  await prisma.taskCategory.update({ where: { id: before.id }, data: { isActive: active } });
  await safeAudit(ctx, active ? "tasks.category.restore" : "tasks.category.archive", "TaskCategory", before.id, { before: { isActive: before.isActive }, after: { isActive: active } });
  return ok({ id: before.id }, active ? `"${before.name}" is back in the list.` : `"${before.name}" archived. Existing tasks keep it.`);
}

// ─── Templates ───────────────────────────────────────────────────────────

const templateSchema = z.object({
  id: zRefId,
  name: zReq("a template name", 80),
  title: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string({ error: "Enter the task title" }).min(3, "The task title needs at least 3 characters").max(150, "The task title can be up to 150 characters")),
  description: zOpt(2000),
  categoryId: zRefId,
  priority: z.enum(["LOW", "NORMAL", "HIGH"]),
  estimatedMinutes: zOptInt("estimate", 15, 12000),
  checklist: z.preprocess(
    (v) => (Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean) : []),
    z.array(z.string().max(200, "A checklist item can be up to 200 characters")).max(30, "A checklist can have up to 30 items"),
  ),
  proofRequired: zBool,
  verificationRequired: zBool,
  dueDayOffset: zInt("due day", 0, 60),
  dueTime: zTime("a due time"),
});

export async function saveTemplate(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const p = parse(templateSchema, input);
  if (!p.ok) return p;
  const { id, dueDayOffset, dueTime, checklist, ...rest } = p.data;
  if (rest.categoryId) {
    const cat = await prisma.taskCategory.findFirst({ where: { id: rest.categoryId, tenantId: ctx.tenant.id }, select: { id: true } });
    if (!cat) return fail(400, "That category no longer exists.", { categoryId: ["Pick another category."] });
  }
  const data = { ...rest, checklist: checklist as Prisma.InputJsonValue, dueRule: { dayOffset: dueDayOffset, time: dueTime } as Prisma.InputJsonValue };
  if (id) {
    const before = await prisma.taskTemplate.findFirst({ where: { id, tenantId: ctx.tenant.id } });
    if (!before) return fail(404, "That template no longer exists. Refresh and try again.");
    const after = await prisma.taskTemplate.update({ where: { id }, data });
    await safeAudit(ctx, "tasks.template.update", "TaskTemplate", id, {
      before: { name: before.name, title: before.title, description: before.description, categoryId: before.categoryId, priority: before.priority, estimatedMinutes: before.estimatedMinutes, checklist: before.checklist, proofRequired: before.proofRequired, verificationRequired: before.verificationRequired, dueRule: before.dueRule },
      after: data,
    });
    return ok({ id: after.id }, `Saved "${after.name}". New tasks use it from now on.`);
  }
  const created = await prisma.taskTemplate.create({ data: { ...data, tenantId: ctx.tenant.id, scope: "COMPANY", ownerEmployeeId: ctx.employee?.id ?? null } });
  await safeAudit(ctx, "tasks.template.create", "TaskTemplate", created.id, { after: data });
  return ok({ id: created.id }, `Added "${created.name}". Supervisors can pick it when assigning.`);
}

export async function setTemplateActive(ctx: AppContext, input: { id: string; active: boolean }): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const before = await prisma.taskTemplate.findFirst({ where: { id: String(input?.id ?? ""), tenantId: ctx.tenant.id } });
  if (!before) return fail(404, "That template no longer exists. Refresh and try again.");
  const active = !!input.active;
  await prisma.taskTemplate.update({ where: { id: before.id }, data: { isActive: active } });
  await safeAudit(ctx, active ? "tasks.template.restore" : "tasks.template.archive", "TaskTemplate", before.id, { before: { isActive: before.isActive }, after: { isActive: active } });
  return ok({ id: before.id }, active ? `"${before.name}" is available again.` : `"${before.name}" archived. Recurring rules that use it keep running until you pause them.`);
}

// ─── Recurring rules ─────────────────────────────────────────────────────

export async function setRecurringPaused(ctx: AppContext, input: { id: string; paused: boolean }): Promise<Result<{ id: string }>> {
  const admin = isTaskAdmin(ctx);
  if (!admin && !ctx.employee) return fail(403, "Only the person who set up this rule can change it.");
  const id = String(input?.id ?? "");
  const before = await prisma.recurrenceRule.findFirst({ where: { id, tenantId: ctx.tenant.id }, include: { template: { select: { title: true } } } });
  if (!before) return fail(404, "That recurring task no longer exists. Refresh and try again.");
  const paused = !!input.paused;
  try {
    await setRulePaused(ctx.tenant.id, id, ctx.employee?.id ?? "", paused, admin);
  } catch (e) {
    return fail(403, e instanceof Error ? e.message : "You can't change this recurring task.");
  }
  await safeAudit(ctx, paused ? "tasks.recurring.pause" : "tasks.recurring.resume", "RecurrenceRule", id, { before: { pausedAt: before.pausedAt }, after: { paused } });
  return ok({ id }, paused ? `Paused "${before.template.title}". No new tasks will be created.` : `Resumed "${before.template.title}". The next one is created on its next day.`);
}

// ─── Activity types ──────────────────────────────────────────────────────

const activitySchema = z.object({
  id: zRefId,
  code: zCode("a code"),
  name: zReq("a name", 60),
  billable: zBool,
  unit: zOpt(20),
  isActive: z.preprocess((v) => (v === undefined ? true : v), zBool),
});

export async function saveActivityType(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const p = parse(activitySchema, input);
  if (!p.ok) return p;
  const { id, ...data } = p.data;
  try {
    if (id) {
      const before = await prisma.activityType.findFirst({ where: { id, tenantId: ctx.tenant.id } });
      if (!before) return fail(404, "That activity no longer exists. Refresh and try again.");
      await prisma.activityType.update({ where: { id }, data });
      await safeAudit(ctx, "tasks.activity.update", "ActivityType", id, { before: pick(before, Object.keys(data)), after: data });
      return ok({ id }, `Saved "${data.name}".`);
    }
    const created = await prisma.activityType.create({ data: { ...data, tenantId: ctx.tenant.id } });
    await safeAudit(ctx, "tasks.activity.create", "ActivityType", created.id, { after: data });
    return ok({ id: created.id }, `Added "${created.name}".`);
  } catch (e) {
    if (isUnique(e)) return fail(409, "Another activity already uses this code.", { code: ["Another activity already uses this code."] });
    throw e;
  }
}

export async function setActivityActive(ctx: AppContext, input: { id: string; active: boolean }): Promise<Result<{ id: string }>> {
  if (!isTaskAdmin(ctx)) return fail(403, ADMIN_ONLY);
  const before = await prisma.activityType.findFirst({ where: { id: String(input?.id ?? ""), tenantId: ctx.tenant.id } });
  if (!before) return fail(404, "That activity no longer exists. Refresh and try again.");
  const active = !!input.active;
  await prisma.activityType.update({ where: { id: before.id }, data: { isActive: active } });
  await safeAudit(ctx, active ? "tasks.activity.restore" : "tasks.activity.archive", "ActivityType", before.id, { before: { isActive: before.isActive }, after: { isActive: active } });
  return ok({ id: before.id }, active ? `"${before.name}" is back in the list.` : `"${before.name}" hidden from new entries. Past hours keep it.`);
}

function pick<T extends object>(obj: T, keys: string[]) {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = (obj as Record<string, unknown>)[k];
  return out;
}

// ─── Timesheet screen helpers ────────────────────────────────────────────

export type TaskOption = { id: string; title: string; status: string; projectId: string | null; estimatedMinutes: number | null };

/** Tasks a person can log time against (assigned to them, open or recently finished). */
export async function timesheetTaskOptions(ctx: AppContext, employeeId: string): Promise<TaskOption[]> {
  if (employeeId !== ctx.employee?.id && !ctx.actor.teamIds.has(employeeId)) return [];
  const since = new Date(Date.now() - 45 * 86400_000);
  return prisma.task.findMany({
    where: {
      tenantId: ctx.tenant.id,
      assigneeEmployeeId: employeeId,
      status: { not: "CANCELLED" },
      OR: [{ status: { in: ["TODO", "IN_PROGRESS", "BLOCKED"] } }, { doneAt: { gte: since } }, { updatedAt: { gte: since } }],
    },
    select: { id: true, title: true, status: true, projectId: true, estimatedMinutes: true },
    orderBy: [{ updatedAt: "desc" }],
    take: 80,
  });
}

/** Unlock details and stored flags the week view doesn't return. */
export async function timesheetExtras(ctx: AppContext, sheetId: string) {
  const s = await prisma.timesheet.findFirst({
    where: { id: sheetId, tenantId: ctx.tenant.id },
    select: { unlockReason: true, unlockedAt: true, round: true, flags: true, deviceMinutes: true, approvedAt: true, approvedById: true },
  });
  if (!s) return null;
  const approvedBy = s.approvedById ? await prisma.user.findFirst({ where: { id: s.approvedById, tenantId: ctx.tenant.id }, select: { name: true } }) : null;
  const reviews = await prisma.timesheetReview.findMany({ where: { timesheetId: sheetId, tenantId: ctx.tenant.id }, orderBy: { at: "asc" }, take: 100 });
  const [people, users] = await Promise.all([
    peopleByIds(ctx.tenant.id, reviews.map((r) => r.byEmployeeId)),
    prisma.user.findMany({ where: { tenantId: ctx.tenant.id, id: { in: [...new Set(reviews.filter((r) => !r.byEmployeeId).map((r) => r.byUserId))] } }, select: { id: true, name: true } }),
  ]);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const history = reviews.map((r) => ({
    id: r.id,
    action: r.action as "SUBMITTED" | "APPROVED" | "REJECTED" | "WITHDRAWN" | "UNLOCKED",
    round: r.round,
    at: r.at.toISOString(),
    by: (r.byEmployeeId ? people.get(r.byEmployeeId)?.name : null) ?? userName.get(r.byUserId) ?? null,
    comment: r.comment,
    totalMinutes: r.totalMinutes,
    lines: (Array.isArray(r.lines) ? r.lines : []).map((l) => {
      const o = (l && typeof l === "object" ? l : {}) as Record<string, unknown>;
      return { workDate: String(o.workDate ?? ""), minutes: Number(o.minutes ?? 0), label: String(o.label ?? ""), comment: String(o.comment ?? "") };
    }),
  }));
  return { unlockReason: s.unlockReason, unlockedAt: s.unlockedAt, round: s.round, flags: readFlags(s.flags), approvedByName: approvedBy?.name ?? null, history };
}

export type StoredFlags = { amber: string[]; red: string[]; incomplete: string[] };

function readFlags(v: unknown): StoredFlags {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const arr = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);
  return { amber: arr(o.amber), red: arr(o.red), incomplete: arr(o.incomplete) };
}

/** Flags saved at submit time, per timesheet (so "clean" means the days themselves matched). */
export async function storedFlags(ctx: AppContext, sheetIds: string[]): Promise<Record<string, StoredFlags>> {
  if (!sheetIds.length) return {};
  const rows = await prisma.timesheet.findMany({ where: { tenantId: ctx.tenant.id, id: { in: sheetIds } }, select: { id: true, flags: true, employeeNote: true } });
  return Object.fromEntries(rows.map((r) => [r.id, readFlags(r.flags)]));
}

export type TeamEntryPerson = { id: string; name: string; code: string; designation: string | null; photoUrl: string | null; direct: boolean; punchedDays: string[]; status: TimesheetStatusKey | "NOT_STARTED" };

/** People a supervisor can log hours for, with the days they punched this period. */
export async function teamEntryRoster(ctx: AppContext, range: PeriodRange, todayKey: string): Promise<TeamEntryPerson[]> {
  const ids = [...ctx.actor.teamIds].filter((id) => id !== ctx.employee?.id);
  if (!ids.length) return [];
  const to = range.toKey < todayKey ? range.toKey : todayKey;
  const [people, punches, sheets] = await Promise.all([
    activePeople(ctx.tenant.id, { ids }),
    to >= range.fromKey ? punchesByDay(ctx.tenant.id, ids, range.fromKey, to) : Promise.resolve(new Map<string, Map<string, unknown>>()),
    prisma.timesheet.findMany({ where: { tenantId: ctx.tenant.id, employeeId: { in: ids }, periodStart: new Date(`${range.fromKey}T00:00:00Z`) }, select: { employeeId: true, status: true } }),
  ]);
  const statusOf = new Map(sheets.map((s) => [s.employeeId, s.status as TimesheetStatusKey]));
  const direct = ctx.actor.directIds ?? new Set<string>();
  return people
    .map((p) => ({
      id: p.id,
      name: p.name,
      code: p.code,
      designation: p.designation,
      photoUrl: p.photoUrl,
      direct: direct.has(p.id),
      punchedDays: [...(punches.get(p.id)?.keys() ?? [])],
      status: statusOf.get(p.id) ?? ("NOT_STARTED" as const),
    }))
    .sort((a, b) => Number(b.direct) - Number(a.direct) || a.name.localeCompare(b.name));
}

const teamEntrySchema = z.object({
  employeeIds: z.array(z.string().min(1).max(40)).min(1, "Pick at least one person.").max(200, "Pick up to 200 people at a time."),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a day."),
  minutes: z.number({ error: "Enter hours." }).int().min(15, "Minimum is 15 minutes.").max(1440, "A day can't have more than 24 hours."),
  projectId: zRefId,
  activityTypeId: zRefId,
  note: zOpt(500),
});

export type TeamEntryOutcome = { saved: number; failed: { employeeId: string; name: string; reason: string }[] };

/** Logs the same hours for several team members (site staff without phones). Each person is saved on their own. */
export async function logTeamEntries(ctx: AppContext, input: unknown): Promise<Result<TeamEntryOutcome>> {
  const p = parse(teamEntrySchema, input);
  if (!p.ok) return p;
  const d = p.data;
  if (!d.projectId && !d.activityTypeId && !d.note) return fail(400, "Pick a site or activity, or say what they worked on.", { projectId: ["Pick a site or project."] });
  const names = await peopleByIds(ctx.tenant.id, d.employeeIds);
  const out: TeamEntryOutcome = { saved: 0, failed: [] };
  for (const employeeId of [...new Set(d.employeeIds)]) {
    try {
      await saveEntry(ctx, { employeeId, workDate: d.workDate, minutes: d.minutes, projectId: d.projectId, activityTypeId: d.activityTypeId, note: d.note });
      out.saved++;
    } catch (e) {
      if (!(e instanceof TaskError)) throw e;
      out.failed.push({ employeeId, name: names.get(employeeId)?.name ?? "Someone", reason: e.message });
    }
  }
  if (out.saved === 0) return fail(400, out.failed[0]?.reason ?? "Nothing was saved.");
  return ok(out, `Logged hours for ${out.saved} ${out.saved === 1 ? "person" : "people"}.`);
}

/** Approves several submitted timesheets; each is checked on its own. */
export async function approveMany(ctx: AppContext, sheetIds: unknown): Promise<Result<{ approved: number; failed: number }>> {
  const ids = Array.isArray(sheetIds) ? [...new Set(sheetIds.map(String))].slice(0, 300) : [];
  if (!ids.length) return fail(400, "Pick at least one timesheet.");
  let approved = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      await decideTimesheet(ctx, id, "approve");
      approved++;
    } catch (e) {
      if (!(e instanceof TaskError)) throw e;
      failed++;
    }
  }
  if (!approved) return fail(409, "None of these could be approved. Refresh to see the latest.");
  return ok({ approved, failed }, `Approved ${approved} timesheet${approved === 1 ? "" : "s"}${failed ? `; ${failed} had changed and were skipped` : ""}.`);
}

/** Sites/projects, activities and the timesheet mode for the "Log for team member" sheet. */
export async function teamEntryLookups(ctx: AppContext) {
  const [projects, activities, policy] = await Promise.all([
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id, status: "ACTIVE" }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    prisma.activityType.findMany({ where: { tenantId: ctx.tenant.id, isActive: true }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    getTimesheetPolicy(ctx.tenant.id),
  ]);
  return { projects, activities, mode: policy.mode, teamEntryAutoApprove: policy.teamEntryAutoApprove };
}
