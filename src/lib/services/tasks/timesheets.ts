// Timesheets (spec §8): a week (or day) of entries against tasks, projects or
// activities, compared with the hours the attendance devices saw, submitted to
// the reporting manager and approved or returned. Server-only.
import "server-only";
import type { Prisma, Timesheet, TimesheetEntrySource } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import {
  addDaysKey,
  formatMinutes,
  gapFlag,
  isTimesheetEditable,
  istDateKey,
  isWeekOff,
  validateEntry,
  weekStartKey,
  type GapFlag,
  type TimesheetStatusKey,
} from "./core";
import { peopleByIds, punchesByDay, seesAllTasks, shiftInfo, workedMinutes, type PersonLite } from "./people";
import { getTimesheetPolicy } from "./settings";
import { notify } from "./notify";
import { TaskError } from "./tasks";
import { auditSafe } from "./audit";

const dbDate = (key: string) => new Date(`${key}T00:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

export type PeriodRange = { fromKey: string; toKey: string; days: string[] };

export async function periodFor(tenantId: string, dateKey: string, departmentId?: string | null): Promise<PeriodRange> {
  const policy = await getTimesheetPolicy(tenantId, departmentId);
  if (policy.period === "DAILY") return { fromKey: dateKey, toKey: dateKey, days: [dateKey] };
  const from = weekStartKey(dateKey, policy.weekStartDay || 1);
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(from, i));
  return { fromKey: from, toKey: days[6], days };
}

/** Who may see / act on this person's timesheet. */
export function timesheetRole(ctx: AppContext, employeeId: string, approverEmployeeId?: string | null) {
  const self = ctx.employee?.id === employeeId;
  const manager = ctx.actor.teamIds.has(employeeId) && can(ctx.roles, "timesheet.team");
  const hr = ctx.roles.includes("HR_ADMIN");
  const all = seesAllTasks(ctx) || hr;
  // The person the sheet was routed to (manager, the level above, or HR / MD as a fallback) may decide it.
  const assigned = !!ctx.employee && !!approverEmployeeId && approverEmployeeId === ctx.employee.id;
  // Nobody approves their own timesheet, whatever roles they hold.
  return { self, manager, hr, canView: self || manager || all || assigned, canEdit: self, canApprove: !self && (manager || assigned), canUnlock: hr };
}

// ─── Who approves a timesheet ─────────────────────────────────────────────

export type ApproverVia = "manager" | "upper" | "hr" | "md";

/**
 * Pure rule: the first active person above the requester in the reporting
 * line (their manager, then that manager's manager, and so on), else an
 * HR Admin, else the MD. Never the requester. Null only when the company has
 * nobody else who could approve.
 */
export function pickTimesheetApprover(input: {
  requesterId: string;
  managerOf: (id: string) => string | null;
  isActive: (id: string) => boolean;
  hrIds: string[];
  mdIds: string[];
  maxDepth?: number;
}): { approverId: string | null; via: ApproverVia | null } {
  const seen = new Set<string>([input.requesterId]);
  let cur = input.managerOf(input.requesterId);
  for (let depth = 1; cur && depth <= (input.maxDepth ?? 8); depth++) {
    if (seen.has(cur)) break; // a loop in the reporting line
    seen.add(cur);
    if (input.isActive(cur)) return { approverId: cur, via: depth === 1 ? "manager" : "upper" };
    cur = input.managerOf(cur);
  }
  const hr = input.hrIds.find((id) => id !== input.requesterId && input.isActive(id));
  if (hr) return { approverId: hr, via: "hr" };
  const md = input.mdIds.find((id) => id !== input.requesterId && input.isActive(id));
  if (md) return { approverId: md, via: "md" };
  return { approverId: null, via: null };
}

const ACTIVE_STATUSES = new Set(["ACTIVE", "ON_NOTICE"]);

export async function resolveTimesheetApprover(tenantId: string, requesterId: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const managers = new Map<string, string | null>();
  const status = new Map<string, string>();
  let cur: string | null = requesterId;
  for (let i = 0; i < 9 && cur && !managers.has(cur); i++) {
    const row: { reportingManagerId: string | null; status: string } | null = await db.employee.findFirst({ where: { tenantId, id: cur }, select: { reportingManagerId: true, status: true } });
    managers.set(cur, row?.reportingManagerId ?? null);
    if (row) status.set(cur, row.status);
    cur = row?.reportingManagerId ?? null;
  }
  const roleRows = await db.userRole.findMany({
    where: { tenantId, role: { in: ["HR_ADMIN", "MD"] }, user: { employeeId: { not: null } } },
    select: { role: true, user: { select: { employeeId: true, employee: { select: { status: true } } } } },
    orderBy: { grantedAt: "asc" },
  });
  for (const r of roleRows) if (r.user.employeeId && r.user.employee) status.set(r.user.employeeId, r.user.employee.status);
  const ids = (k: string) => [...new Set(roleRows.filter((r) => r.role === k).map((r) => r.user.employeeId!))];
  return pickTimesheetApprover({
    requesterId,
    managerOf: (id) => managers.get(id) ?? null,
    isActive: (id) => ACTIVE_STATUSES.has(status.get(id) ?? ""),
    hrIds: ids("HR_ADMIN"),
    mdIds: ids("MD"),
  });
}

async function employeeDept(tenantId: string, employeeId: string) {
  const e = await prisma.employee.findFirst({ where: { tenantId, id: employeeId }, select: { departmentId: true, reportingManagerId: true } });
  if (!e) throw new TaskError("We couldn't find that person.", 404);
  return e;
}

async function ensureTimesheet(tx: Prisma.TransactionClient, tenantId: string, employeeId: string, range: PeriodRange, mode: Timesheet["mode"]) {
  const existing = await tx.timesheet.findUnique({ where: { tenantId_employeeId_periodStart: { tenantId, employeeId, periodStart: dbDate(range.fromKey) } } });
  if (existing) return existing;
  return tx.timesheet.create({ data: { tenantId, employeeId, periodStart: dbDate(range.fromKey), periodEnd: dbDate(range.toKey), mode } });
}

async function recomputeTotal(tx: Prisma.TransactionClient, timesheetId: string) {
  const agg = await tx.timesheetEntry.aggregate({ where: { timesheetId }, _sum: { minutes: true } });
  await tx.timesheet.update({ where: { id: timesheetId }, data: { totalMinutes: agg._sum.minutes ?? 0 } });
}

// ─── Week view ────────────────────────────────────────────────────────────

export type DayView = {
  key: string;
  loggedMinutes: number;
  deviceMinutes: number | null;
  firstIn: string | null;
  lastOut: string | null;
  incomplete: boolean;
  weekOff: boolean;
  future: boolean;
  flag: GapFlag;
};

export async function weekView(ctx: AppContext, opts: { employeeId?: string; dateKey?: string; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const employeeId = opts.employeeId ?? ctx.employee?.id;
  if (!employeeId) throw new TaskError("Your login isn't linked to an employee record yet. Ask HR Admin to link it.", 400);
  const role = timesheetRole(ctx, employeeId);
  if (!role.canView) throw new TaskError("You don't have access to this timesheet.", 403);
  const emp = await employeeDept(ctx.tenant.id, employeeId);
  const policy = await getTimesheetPolicy(ctx.tenant.id, emp.departmentId);
  const today = istDateKey(now);
  const range = await periodFor(ctx.tenant.id, opts.dateKey ?? today, emp.departmentId);

  const [sheet, punches, shift, person] = await Promise.all([
    prisma.timesheet.findUnique({
      where: { tenantId_employeeId_periodStart: { tenantId: ctx.tenant.id, employeeId, periodStart: dbDate(range.fromKey) } },
      include: {
        entries: {
          orderBy: [{ workDate: "asc" }, { createdAt: "asc" }],
          include: { task: { select: { id: true, title: true, status: true, projectId: true } }, activityType: { select: { id: true, name: true, code: true } } },
        },
      },
    }),
    punchesByDay(ctx.tenant.id, [employeeId], range.fromKey, range.toKey),
    shiftInfo(ctx.tenant.id, [employeeId], now),
    peopleByIds(ctx.tenant.id, [employeeId]),
  ]);
  const myPunches = punches.get(employeeId) ?? new Map();
  const weekOffRule = shift.get(employeeId)?.weekOff ?? {};
  // The day timeline is drawn around the person's shift (9:00–18:00 when none is set).
  const myShift = shift.get(employeeId);
  const shiftWindow = { start: myShift?.shiftStart ?? "09:00", end: myShift?.shiftEnd ?? "18:00", assigned: !!myShift?.shiftStart && !!myShift?.shiftEnd };
  const entries = sheet?.entries ?? [];
  const days: DayView[] = range.days.map((key) => {
    const logged = entries.filter((e) => keyOf(e.workDate) === key).reduce((s, e) => s + e.minutes, 0);
    const p = myPunches.get(key);
    const w = workedMinutes(p);
    return {
      key,
      loggedMinutes: logged,
      deviceMinutes: w.minutes,
      firstIn: p ? hhmm(p.first) : null,
      lastOut: p && p.count > 1 ? hhmm(p.last) : null,
      incomplete: w.incomplete,
      weekOff: isWeekOff(key, weekOffRule),
      future: key > today,
      flag: key > today ? "none" : gapFlag(logged, w.minutes, { amberGapMinutes: policy.amberGapMinutes, redOverMinutes: policy.redOverMinutes, incomplete: w.incomplete }),
    };
  });

  // Suggestions: tasks I worked on this period that have no time logged yet.
  const suggestions = role.self
    ? await prisma.task.findMany({
        where: {
          tenantId: ctx.tenant.id,
          assigneeEmployeeId: employeeId,
          status: { not: "CANCELLED" },
          OR: [
            { status: { in: ["IN_PROGRESS", "BLOCKED"] } },
            { doneAt: { gte: dbDate(range.fromKey), lt: dbDate(addDaysKey(range.toKey, 1)) } },
            { startedAt: { gte: dbDate(range.fromKey), lt: dbDate(addDaysKey(range.toKey, 1)) } },
          ],
          timesheetEntries: { none: { workDate: { gte: dbDate(range.fromKey), lte: dbDate(range.toKey) } } },
        },
        select: { id: true, title: true, status: true, projectId: true, doneAt: true, startedAt: true },
        take: 8,
        orderBy: { updatedAt: "desc" },
      })
    : [];

  const projectIds = [...new Set([...entries.map((e) => e.projectId ?? e.task?.projectId ?? null), ...suggestions.map((s) => s.projectId)].filter((x): x is string => !!x))];
  // Before submitting, show who it will go to; after, who it went to.
  const nextApproverId = sheet?.approverEmployeeId ?? (role.self ? (await resolveTimesheetApprover(ctx.tenant.id, employeeId)).approverId : emp.reportingManagerId);
  const [projects, activities, approver] = await Promise.all([
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id, OR: [{ id: { in: projectIds } }, { status: "ACTIVE" }] }, select: { id: true, code: true, name: true, status: true } }),
    prisma.activityType.findMany({ where: { tenantId: ctx.tenant.id, isActive: true }, orderBy: { name: "asc" }, select: { id: true, code: true, name: true, billable: true } }),
    peopleByIds(ctx.tenant.id, [nextApproverId]),
  ]);
  const totalDevice = days.reduce((s, d) => s + (d.deviceMinutes ?? 0), 0);
  const status = (sheet?.status ?? "DRAFT") as TimesheetStatusKey;
  return {
    person: person.get(employeeId) as PersonLite,
    range,
    policy: { mode: policy.mode, period: policy.period, amberGapMinutes: policy.amberGapMinutes, redOverMinutes: policy.redOverMinutes, requireNoteOnRed: policy.requireNoteOnRed },
    sheet: sheet ? { id: sheet.id, status, totalMinutes: sheet.totalMinutes, submittedAt: sheet.submittedAt, approvedAt: sheet.approvedAt, approverComment: sheet.approverComment, employeeNote: sheet.employeeNote, round: sheet.round } : null,
    status,
    shift: shiftWindow,
    editable: role.canEdit && isTimesheetEditable(status),
    role: { ...role, canApprove: timesheetRole(ctx, employeeId, sheet?.approverEmployeeId).canApprove },
    days,
    entries: entries.map((e) => ({
      id: e.id,
      workDate: keyOf(e.workDate),
      minutes: e.minutes,
      startMinute: e.startMinute,
      note: e.note,
      source: e.source,
      approverComment: e.approverComment,
      task: e.task ? { id: e.task.id, title: e.task.title, status: e.task.status } : null,
      projectId: e.projectId ?? e.task?.projectId ?? null,
      activity: e.activityType,
      billable: e.billable,
    })),
    suggestions,
    projects,
    activities,
    approver: approver.get(nextApproverId ?? "") ?? null,
    totals: { logged: days.reduce((s, d) => s + d.loggedMinutes, 0), device: totalDevice, flags: days.filter((d) => d.flag === "amber" || d.flag === "red").length },
    today,
  };
}

function hhmm(d: Date) {
  return new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(11, 16);
}

// ─── Entries ──────────────────────────────────────────────────────────────

export type EntryInput = {
  id?: string | null;
  workDate: string;
  minutes: number;
  taskId?: string | null;
  projectId?: string | null;
  activityTypeId?: string | null;
  note?: string | null;
  billable?: boolean | null;
  employeeId?: string | null; // team entry by a manager
  /** Day timeline: minutes after midnight the block starts. Undefined = keep what's there. */
  startMinute?: number | null;
};

/** Pure: does [start, start+minutes) clash with any of the other timed blocks of the day? */
export function blockClash(start: number, minutes: number, others: { startMinute: number | null; minutes: number }[]) {
  const end = start + minutes;
  return others.some((o) => o.startMinute !== null && o.startMinute < end && start < o.startMinute + o.minutes);
}

export async function saveEntry(ctx: AppContext, input: EntryInput, now = new Date(), source: TimesheetEntrySource = "MANUAL") {
  const employeeId = input.employeeId ?? ctx.employee?.id;
  if (!employeeId) throw new TaskError("Your login isn't linked to an employee record yet.", 400);
  const role = timesheetRole(ctx, employeeId);
  const teamEntry = !role.self;
  if (teamEntry && !role.manager) throw new TaskError("You can log time only for yourself or your team.", 403);
  if (!input.taskId && !input.projectId && !input.activityTypeId && !input.note?.trim()) throw new TaskError("Pick a task, project or activity, or write what you worked on.", 400, "taskId");
  const emp = await employeeDept(ctx.tenant.id, employeeId);
  const policy = await getTimesheetPolicy(ctx.tenant.id, emp.departmentId);
  const range = await periodFor(ctx.tenant.id, input.workDate, emp.departmentId);
  let projectId = input.projectId ?? null;
  if (input.taskId) {
    const task = await prisma.task.findFirst({ where: { id: input.taskId, tenantId: ctx.tenant.id }, select: { assigneeEmployeeId: true, projectId: true } });
    if (!task) throw new TaskError("That task no longer exists.", 404, "taskId");
    if (task.assigneeEmployeeId !== employeeId) throw new TaskError("You can log time only against tasks assigned to this person.", 400, "taskId");
    projectId = projectId ?? task.projectId;
  }
  const today = istDateKey(now);
  let previous: { minutes: number; workDate: Date; taskId: string | null; projectId: string | null; activityTypeId: string | null; note: string | null } | null = null;
  const saved = await prisma.$transaction(async (tx) => {
    const sheet = await ensureTimesheet(tx, ctx.tenant.id, employeeId, range, policy.mode);
    if (!isTimesheetEditable(sheet.status as TimesheetStatusKey)) {
      throw new TaskError(sheet.status === "APPROVED" ? "This week is approved and locked. Ask HR Admin to unlock it." : "This week is waiting for approval. Withdraw it to make changes.", 409);
    }
    const others = await tx.timesheetEntry.aggregate({ where: { timesheetId: sheet.id, workDate: dbDate(input.workDate), NOT: input.id ? { id: input.id } : undefined }, _sum: { minutes: true } });
    const v = validateEntry({ minutes: input.minutes, workDate: input.workDate, today, dayTotalOtherMinutes: others._sum.minutes ?? 0 });
    if (!v.ok) throw new TaskError(v.reason, 400, "minutes");
    if (policy.maxMinutesPerDay && (others._sum.minutes ?? 0) + input.minutes > policy.maxMinutesPerDay) throw new TaskError(`A day can have at most ${formatMinutes(policy.maxMinutesPerDay)}.`, 400, "minutes");
    // Day timeline: a block keeps its start unless a new one is given; it must fit the day and not overlap.
    const cur0 = input.id ? await tx.timesheetEntry.findFirst({ where: { id: input.id, timesheetId: sheet.id }, select: { startMinute: true } }) : null;
    let startMinute: number | null = input.startMinute !== undefined ? input.startMinute : (cur0?.startMinute ?? null);
    if (startMinute !== null) {
      const mins = Math.round(input.minutes);
      const fits = Number.isInteger(startMinute) && startMinute >= 0 && startMinute + mins <= 1440;
      const sameDay = await tx.timesheetEntry.findMany({ where: { timesheetId: sheet.id, workDate: dbDate(input.workDate), startMinute: { not: null }, NOT: input.id ? { id: input.id } : undefined }, select: { startMinute: true, minutes: true } });
      const clash = fits && blockClash(startMinute, mins, sameDay);
      if (input.startMinute !== undefined) {
        if (!fits) throw new TaskError("That block runs past midnight. End it by 12 am.", 400, "startMinute");
        if (clash) throw new TaskError("That time overlaps another block on the same day.", 400, "startMinute");
      } else if (!fits || clash) {
        startMinute = null; // hours changed in the grid: keep the hours, drop the time of day
      }
    }
    const data = {
      workDate: dbDate(input.workDate),
      minutes: Math.round(input.minutes),
      startMinute,
      taskId: input.taskId ?? null,
      projectId,
      activityTypeId: input.activityTypeId ?? null,
      note: input.note?.trim() || null,
      billable: input.billable ?? null,
    };
    let entry;
    if (input.id) {
      const cur = await tx.timesheetEntry.findFirst({ where: { id: input.id, timesheetId: sheet.id } });
      if (!cur) throw new TaskError("That entry no longer exists. Refresh and try again.", 404);
      previous = { minutes: cur.minutes, workDate: cur.workDate, taskId: cur.taskId, projectId: cur.projectId, activityTypeId: cur.activityTypeId, note: cur.note };
      entry = await tx.timesheetEntry.update({ where: { id: cur.id }, data });
    } else {
      entry = await tx.timesheetEntry.create({ data: { ...data, tenantId: ctx.tenant.id, timesheetId: sheet.id, employeeId, source: teamEntry ? "TEAM_ENTRY" : source, enteredById: ctx.user.id } });
    }
    await recomputeTotal(tx, sheet.id);
    if (input.taskId) await refreshTaskLogged(tx, input.taskId);
    return entry;
  });
  await auditSafe(ctx, "timesheet.entry_save", "TimesheetEntry", saved.id, {
    before: previous ?? undefined,
    after: { employeeId, workDate: input.workDate, minutes: saved.minutes, taskId: saved.taskId, projectId: saved.projectId, activityTypeId: saved.activityTypeId, note: saved.note, source: saved.source },
  });
  return saved;
}

async function refreshTaskLogged(tx: Prisma.TransactionClient, taskId: string) {
  const agg = await tx.timesheetEntry.aggregate({ where: { taskId }, _sum: { minutes: true } });
  await tx.task.update({ where: { id: taskId }, data: { loggedMinutes: agg._sum.minutes ?? 0 } });
}

export async function deleteEntry(ctx: AppContext, entryId: string) {
  const e = await prisma.timesheetEntry.findFirst({ where: { id: entryId, tenantId: ctx.tenant.id }, include: { timesheet: true } });
  if (!e) throw new TaskError("That entry no longer exists.", 404);
  const role = timesheetRole(ctx, e.employeeId);
  if (!role.self && !role.manager) throw new TaskError("You can't change this timesheet.", 403);
  if (!isTimesheetEditable(e.timesheet.status as TimesheetStatusKey)) throw new TaskError("This week is locked. Withdraw it first.", 409);
  await prisma.$transaction(async (tx) => {
    await tx.timesheetEntry.delete({ where: { id: e.id } });
    await recomputeTotal(tx, e.timesheetId);
    if (e.taskId) await refreshTaskLogged(tx, e.taskId);
  });
  await auditSafe(ctx, "timesheet.entry_delete", "TimesheetEntry", e.id, { before: { employeeId: e.employeeId, workDate: keyOf(e.workDate), minutes: e.minutes, taskId: e.taskId, projectId: e.projectId, activityTypeId: e.activityTypeId } });
}

/** Called when someone marks a task done with "log time". */
export async function logTaskTime(ctx: AppContext, input: { taskId: string; minutes: number; workDate?: string; source?: TimesheetEntrySource }, now = new Date()) {
  const policy = await getTimesheetPolicy(ctx.tenant.id);
  if (policy.mode === "OFF") return null;
  try {
    return await saveEntry(ctx, { taskId: input.taskId, minutes: input.minutes, workDate: input.workDate ?? istDateKey(now) }, now, input.source ?? "TASK_DONE");
  } catch (e) {
    // Logging time is a convenience on Done; a locked week shouldn't block the status change.
    if (e instanceof TaskError && e.status === 409) return null;
    throw e;
  }
}

/** Copy last period's rows (task/project/activity and minutes) onto the same weekdays. */
export async function copyLastPeriod(ctx: AppContext, dateKey: string, now = new Date()) {
  const me = ctx.employee?.id;
  if (!me) throw new TaskError("Your login isn't linked to an employee record yet.", 400);
  const emp = await employeeDept(ctx.tenant.id, me);
  const range = await periodFor(ctx.tenant.id, dateKey, emp.departmentId);
  const prev = await periodFor(ctx.tenant.id, addDaysKey(range.fromKey, -1), emp.departmentId);
  const prevSheet = await prisma.timesheet.findUnique({ where: { tenantId_employeeId_periodStart: { tenantId: ctx.tenant.id, employeeId: me, periodStart: dbDate(prev.fromKey) } }, include: { entries: { include: { task: { select: { status: true } } } } } });
  if (!prevSheet?.entries.length) throw new TaskError("Nothing to copy: last week has no entries.", 400);
  const offset = range.days.length;
  const today = istDateKey(now);
  let copied = 0;
  for (const e of prevSheet.entries) {
    const key = addDaysKey(keyOf(e.workDate), offset);
    if (key > today) continue;
    const taskId = e.task && e.task.status !== "CANCELLED" && e.task.status !== "VERIFIED" ? e.taskId : null;
    try {
      await saveEntry(ctx, { workDate: key, minutes: e.minutes, taskId, projectId: e.projectId, activityTypeId: e.activityTypeId, note: e.note, startMinute: e.startMinute }, now, "COPIED");
      copied++;
    } catch {
      // skip days that would break a rule (leave, 24 h cap)
    }
  }
  return { copied };
}

// ─── Submit, withdraw, approve, return, unlock ────────────────────────────

export async function submitTimesheet(ctx: AppContext, dateKey: string, note?: string | null, now = new Date()) {
  const me = ctx.employee?.id;
  if (!me) throw new TaskError("Your login isn't linked to an employee record yet.", 400);
  const v = await weekView(ctx, { dateKey, now });
  if (!v.sheet || v.totals.logged === 0) throw new TaskError("Log some time before you submit.", 400);
  if (!v.editable) throw new TaskError("This week is already submitted.", 409);
  const red = v.days.filter((d) => d.flag === "red");
  if (v.policy.requireNoteOnRed && red.length && !note?.trim()) throw new TaskError("Add a note: you logged more than the device hours on some days.", 400, "note");
  // Goes to the next level up, never to the person themselves (see pickTimesheetApprover).
  const { approverId, via } = await resolveTimesheetApprover(ctx.tenant.id, me);
  const flags = { amber: v.days.filter((d) => d.flag === "amber").map((d) => d.key), red: red.map((d) => d.key), incomplete: v.days.filter((d) => d.flag === "incomplete").map((d) => d.key) };
  const sheetId = v.sheet.id;
  await prisma.$transaction(async (tx) => {
    let approvalRequestId: string | null = null;
    if (approverId) {
      const req = await tx.approvalRequest.create({
        data: {
          tenantId: ctx.tenant.id,
          module: "tasks",
          requestType: "TIMESHEET",
          entityType: "Timesheet",
          entityId: sheetId,
          requesterEmployeeId: me,
          summary: {
            title: `Timesheet · ${formatMinutes(v.totals.logged)} logged`,
            when: rangeLabel(v.range),
            reason: note?.trim() || (flags.amber.length || flags.red.length ? `Device hours ${formatMinutes(v.totals.device)}; ${flags.amber.length + flags.red.length} day(s) differ` : null),
          } as Prisma.InputJsonValue,
          steps: { create: [{ tenantId: ctx.tenant.id, order: 1, approverEmployeeId: approverId }] },
        },
      });
      approvalRequestId = req.id;
    }
    await tx.timesheet.update({
      where: { id: sheetId },
      data: {
        status: approverId ? "SUBMITTED" : "APPROVED",
        submittedAt: now,
        approvedAt: approverId ? null : now,
        lockedAt: approverId ? null : now,
        employeeNote: note?.trim() || null,
        approverEmployeeId: approverId,
        approvalRequestId,
        totalMinutes: v.totals.logged,
        deviceMinutes: v.totals.device,
        flags: flags as Prisma.InputJsonValue,
      },
    });
  });
  await auditSafe(ctx, "timesheet.submit", "Timesheet", sheetId, {
    before: { status: v.status },
    after: { status: approverId ? "SUBMITTED" : "APPROVED", totalMinutes: v.totals.logged, deviceMinutes: v.totals.device, approverEmployeeId: approverId, approverVia: via ?? "none", flags },
    reason: note?.trim() || undefined,
  });
  if (approverId) {
    await notify({ tenantId: ctx.tenant.id, to: approverId, kind: "timesheet.submitted", title: `${ctx.employee!.preferredName ?? ctx.employee!.fullName} submitted a timesheet`, body: `${rangeLabel(v.range)} · ${formatMinutes(v.totals.logged)}`, href: `/timesheets/team?week=${v.range.fromKey}`, actorEmployeeId: me, mergeKey: `ts-sub:${approverId}:${v.range.fromKey}` }, now);
  }
  return { status: approverId ? "SUBMITTED" : "APPROVED" };
}

export function rangeLabel(r: PeriodRange) {
  const f = (k: string) => new Date(`${k}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
  return r.fromKey === r.toKey ? f(r.fromKey) : `${f(r.fromKey)} – ${f(r.toKey)}`;
}

export async function withdrawTimesheet(ctx: AppContext, sheetId: string, now = new Date()) {
  const s = await prisma.timesheet.findFirst({ where: { id: sheetId, tenantId: ctx.tenant.id } });
  if (!s || s.employeeId !== ctx.employee?.id) throw new TaskError("We couldn't find that timesheet.", 404);
  if (s.status !== "SUBMITTED") throw new TaskError("Only a submitted timesheet can be withdrawn.", 409);
  await prisma.$transaction(async (tx) => {
    await tx.timesheet.update({ where: { id: s.id }, data: { status: "WITHDRAWN", submittedAt: null } });
    if (s.approvalRequestId) {
      await tx.approvalRequest.updateMany({ where: { id: s.approvalRequestId, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: now } });
      await tx.approvalStep.updateMany({ where: { requestId: s.approvalRequestId, status: "WAITING" }, data: { status: "SKIPPED" } });
    }
  });
  await auditSafe(ctx, "timesheet.withdraw", "Timesheet", s.id, { before: { status: "SUBMITTED" }, after: { status: "WITHDRAWN" } });
}

/** Approve or return from the Timesheets team screen (same effect as the Approvals inbox). */
export async function decideTimesheet(ctx: AppContext, sheetId: string, decision: "approve" | "return", comment?: string | null, now = new Date(), entryComments: Record<string, string> = {}) {
  const s = await prisma.timesheet.findFirst({ where: { id: sheetId, tenantId: ctx.tenant.id } });
  if (!s) throw new TaskError("We couldn't find that timesheet.", 404);
  if (ctx.employee && s.employeeId === ctx.employee.id) throw new TaskError("You can't approve or return your own timesheet. It goes to the person above you.", 403);
  const role = timesheetRole(ctx, s.employeeId, s.approverEmployeeId);
  if (!role.canApprove) throw new TaskError("Only the person's manager can approve this timesheet.", 403);
  if (s.status !== "SUBMITTED") throw new TaskError("This timesheet isn't waiting for approval any more. Refresh to see the latest.", 409);
  if (decision === "return" && !comment?.trim()) throw new TaskError("Say what needs fixing so they can correct it.", 400, "comment");
  await prisma.$transaction(async (tx) => {
    await applyDecision(tx, s, decision, comment ?? null, ctx.employee?.id ?? null, ctx.user.id, now);
    for (const [id, text] of Object.entries(entryComments)) {
      if (text.trim()) await tx.timesheetEntry.updateMany({ where: { id, timesheetId: s.id }, data: { approverComment: text.trim() } });
    }
    if (s.approvalRequestId) {
      const status = decision === "approve" ? "APPROVED" : "REJECTED";
      await tx.approvalRequest.updateMany({ where: { id: s.approvalRequestId, status: "PENDING" }, data: { status, decidedAt: now } });
      await tx.approvalStep.updateMany({ where: { requestId: s.approvalRequestId, status: "WAITING" }, data: { status, decidedAt: now, comment: comment ?? null, actedByUserId: ctx.user.id } });
    }
  });
  await auditSafe(ctx, "timesheet.decide", "Timesheet", s.id, {
    before: { status: "SUBMITTED", round: s.round },
    after: decision === "approve" ? { status: "APPROVED", lockedAt: now } : { status: "RETURNED", round: s.round + 1 },
    reason: comment?.trim() || undefined,
  });
  const r = await periodFor(ctx.tenant.id, keyOf(s.periodStart));
  await notify(
    {
      tenantId: ctx.tenant.id,
      to: s.employeeId,
      kind: decision === "approve" ? "timesheet.approved" : "timesheet.returned",
      title: decision === "approve" ? "Your timesheet was approved" : "Your timesheet needs changes",
      body: decision === "approve" ? rangeLabel(r) : `${rangeLabel(r)} · ${comment}`,
      href: `/timesheets?week=${keyOf(s.periodStart)}`,
      actorEmployeeId: ctx.employee?.id ?? null,
    },
    now,
  );
}

export async function applyDecision(tx: Prisma.TransactionClient, s: Timesheet, decision: "approve" | "return", comment: string | null, approverEmployeeId: string | null, userId: string, now: Date) {
  await tx.timesheet.update({
    where: { id: s.id },
    data:
      decision === "approve"
        ? { status: "APPROVED", approvedAt: now, approvedById: userId, lockedAt: now, approverComment: comment, approverEmployeeId: approverEmployeeId ?? s.approverEmployeeId }
        : { status: "RETURNED", approverComment: comment, round: s.round + 1 },
  });
}

export async function unlockTimesheet(ctx: AppContext, sheetId: string, reason: string, now = new Date()) {
  if (!ctx.roles.includes("HR_ADMIN")) throw new TaskError("Only HR Admin can unlock an approved timesheet.", 403);
  if (!reason.trim()) throw new TaskError("Give a reason for unlocking.", 400, "reason");
  const s = await prisma.timesheet.findFirst({ where: { id: sheetId, tenantId: ctx.tenant.id } });
  if (!s || s.status !== "APPROVED") throw new TaskError("Only an approved timesheet can be unlocked.", 409);
  await prisma.timesheet.update({ where: { id: s.id }, data: { status: "RETURNED", lockedAt: null, unlockedAt: now, unlockReason: reason.trim(), round: s.round + 1 } });
  await auditSafe(ctx, "timesheet.unlock", "Timesheet", s.id, { before: { status: "APPROVED", lockedAt: s.lockedAt }, after: { status: "RETURNED", lockedAt: null, round: s.round + 1 }, reason: reason.trim() });
  await notify({ tenantId: ctx.tenant.id, to: s.employeeId, kind: "timesheet.unlocked", title: "HR unlocked your timesheet", body: reason.trim(), href: `/timesheets?week=${keyOf(s.periodStart)}` }, now);
}

// ─── Team view ────────────────────────────────────────────────────────────

export async function teamTimesheets(ctx: AppContext, opts: { dateKey?: string; scope?: "direct" | "all"; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  if (!can(ctx.roles, "timesheet.team")) throw new TaskError("You don't have access to team timesheets.", 403);
  const today = istDateKey(now);
  const range = await periodFor(ctx.tenant.id, opts.dateKey ?? today);
  const everyone = seesAllTasks(ctx) || ctx.roles.includes("HR_ADMIN");
  let ids: string[];
  if (everyone && opts.scope === "all") {
    ids = (await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, status: { in: ["ACTIVE", "ON_NOTICE"] } }, select: { id: true } })).map((e) => e.id);
  } else {
    ids = [...(opts.scope === "all" ? ctx.actor.teamIds : (ctx.actor.directIds ?? ctx.actor.teamIds))];
  }
  const policy = await getTimesheetPolicy(ctx.tenant.id);
  const [sheets, punches, people] = await Promise.all([
    prisma.timesheet.findMany({ where: { tenantId: ctx.tenant.id, employeeId: { in: ids }, periodStart: dbDate(range.fromKey) } }),
    punchesByDay(ctx.tenant.id, ids, range.fromKey, range.toKey < today ? range.toKey : today),
    peopleByIds(ctx.tenant.id, ids),
  ]);
  const byEmp = new Map(sheets.map((s) => [s.employeeId, s]));
  const rows = ids
    .map((id) => {
      const s = byEmp.get(id);
      const p = punches.get(id) ?? new Map();
      let device = 0;
      for (const d of p.values()) device += workedMinutes(d).minutes ?? 0;
      const logged = s?.totalMinutes ?? 0;
      return {
        person: people.get(id)!,
        sheetId: s?.id ?? null,
        status: (s?.status ?? "NOT_STARTED") as TimesheetStatusKey | "NOT_STARTED",
        logged,
        device,
        flag: gapFlag(logged, device || null, { amberGapMinutes: policy.amberGapMinutes * 5, redOverMinutes: policy.redOverMinutes * 5 }),
        submittedAt: s?.submittedAt ?? null,
        canApprove: s?.status === "SUBMITTED" && timesheetRole(ctx, id, s.approverEmployeeId).canApprove,
      };
    })
    .filter((r) => r.person)
    .sort((a, b) => order(a.status) - order(b.status) || a.person.name.localeCompare(b.person.name));
  return {
    range,
    rows,
    counts: {
      waiting: rows.filter((r) => r.status === "SUBMITTED").length,
      approved: rows.filter((r) => r.status === "APPROVED").length,
      notSubmitted: rows.filter((r) => r.status !== "SUBMITTED" && r.status !== "APPROVED").length,
      logged: rows.reduce((s, r) => s + r.logged, 0),
      device: rows.reduce((s, r) => s + r.device, 0),
    },
    canSeeAll: everyone || ctx.actor.teamIds.size > (ctx.actor.directIds?.size ?? 0),
  };
}

const order = (s: string) => ({ SUBMITTED: 0, RETURNED: 1, DRAFT: 2, WITHDRAWN: 2, NOT_STARTED: 3, APPROVED: 4 })[s] ?? 5;

/** Flat rows for the Excel/CSV export (one row per entry). */
export async function exportEntries(ctx: AppContext, opts: { fromKey: string; toKey: string; scope: "self" | "team" | "all" }) {
  let ids: string[] | undefined;
  if (opts.scope === "self") ids = ctx.employee ? [ctx.employee.id] : [];
  else if (opts.scope === "team") ids = [...ctx.actor.teamIds];
  else if (!(seesAllTasks(ctx) || ctx.roles.includes("HR_ADMIN"))) ids = [...ctx.actor.teamIds];
  const entries = await prisma.timesheetEntry.findMany({
    where: { tenantId: ctx.tenant.id, workDate: { gte: dbDate(opts.fromKey), lte: dbDate(opts.toKey) }, ...(ids ? { employeeId: { in: ids } } : {}) },
    include: { task: { select: { title: true } }, activityType: { select: { name: true } }, timesheet: { select: { status: true } } },
    orderBy: [{ employeeId: "asc" }, { workDate: "asc" }],
    take: 50000,
  });
  const people = await peopleByIds(ctx.tenant.id, entries.map((e) => e.employeeId));
  const projects = new Map((await prisma.project.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, code: true, name: true } })).map((p) => [p.id, p]));
  return entries.map((e) => {
    const p = people.get(e.employeeId);
    const pr = e.projectId ? projects.get(e.projectId) : null;
    return {
      date: keyOf(e.workDate),
      code: p?.code ?? "",
      name: p?.name ?? "",
      department: p?.department ?? "",
      project: pr ? `${pr.code} · ${pr.name}` : "",
      task: e.task?.title ?? "",
      activity: e.activityType?.name ?? "",
      hours: Math.round((e.minutes / 60) * 100) / 100,
      note: e.note ?? "",
      status: e.timesheet.status,
    };
  });
}
