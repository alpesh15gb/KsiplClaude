// QS register (bills, work orders, measurements, programs, reports, meetings),
// the QS board, and project-wise / employee-wise work reports from timesheets.
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { addDaysKey, daysBetweenKeys, istDateKey } from "./core";
import { ACTIVE, peopleByIds, seesAllTasks } from "./people";
import { TaskError } from "./tasks";
import { attachmentsOf, canSeeCost, costOfEntries, costRates, openPoints, pointsOf, workOrderBilling, workOrderOptions } from "./qs-more";
import { auditSafe } from "./audit";
import {
  QS_BILL_KINDS,
  QS_KINDS,
  QS_KIND_DEFS,
  firstStage,
  isDoneStage,
  isOverdue,
  isQsKind,
  isValidStage,
  qsItemLabel,
  qsKindShort,
  stageLabel,
  stuckDays,
  type QsKind,
} from "@/shared/qs";

const keyOf = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (key: string) => new Date(`${key}T00:00:00Z`);
const KEY = /^\d{4}-\d{2}-\d{2}$/;

function requireQsAccess(ctx: AppContext) {
  if (!can(ctx.roles, "timesheet.self") && !can(ctx.roles, "timesheet.team")) throw new TaskError("You don't have access to the QS register.", 403);
}

/** Supervisors, MD and HR Admin see everyone's QS work; others see their own and their team's. */
export function qsSeesAll(ctx: AppContext) {
  return seesAllTasks(ctx) || ctx.roles.includes("HR_ADMIN");
}

function canEditItem(ctx: AppContext, item: { createdById: string; ownerEmployeeId: string | null }) {
  if (ctx.roles.includes("AUDITOR") && !can(ctx.roles, "timesheet.team")) return false;
  if (item.createdById === ctx.user.id) return true;
  if (ctx.employee && item.ownerEmployeeId === ctx.employee.id) return true;
  return can(ctx.roles, "timesheet.team") || ctx.roles.includes("HR_ADMIN") || can(ctx.roles, "tasks.viewAll");
}

/** The employees whose timesheet lines this person may see in reports. Null = everyone. */
function reportScope(ctx: AppContext): Set<string> | null {
  if (qsSeesAll(ctx)) return null;
  const ids = new Set<string>(ctx.actor.teamIds);
  if (ctx.employee) ids.add(ctx.employee.id);
  return ids;
}

const money = (v: bigint | null) => (v === null ? null : Number(v));

// ─── Register ───────────────────────────────────────────────────────────────

export type QsItemInput = {
  projectId: string;
  kind: string;
  refNo?: string | null;
  title: string;
  party?: string | null;
  amountPaise?: bigint | null;
  certifiedPaise?: bigint | null;
  stage?: string | null;
  periodLabel?: string | null;
  dueDate?: string | null;
  meetingAt?: string | null;
  ownerEmployeeId?: string | null;
  notes?: string | null;
  actionPoints?: string | null;
  /** Bills: the work order they are billed against. */
  workOrderId?: string | null;
};

/** Bill kinds that can be billed against a work order (an RA bill against the client's order or LOA). */
export const BILLS_AGAINST_WO = new Set<string>(["RA_BILL", "SUB_BILL", "SUPPLIER_BILL"]);

async function checkWorkOrder(tenantId: string, kind: string, projectId: string, id: string | null | undefined, selfId?: string) {
  if (!id) return null;
  if (!BILLS_AGAINST_WO.has(kind)) throw new TaskError("Only bills can be linked to a work order.", 400, "workOrderId");
  const wo = await prisma.qsItem.findFirst({ where: { id, tenantId, kind: "WORK_ORDER" }, select: { id: true, projectId: true } });
  if (!wo || wo.id === selfId) throw new TaskError("Pick a work order from the register.", 400, "workOrderId");
  if (wo.projectId !== projectId) throw new TaskError("That work order belongs to another project.", 400, "workOrderId");
  return wo.id;
}

const clean = (v: string | null | undefined, max = 200) => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};

async function checkProject(tenantId: string, projectId: string) {
  const p = await prisma.project.findFirst({ where: { id: projectId, tenantId }, select: { id: true } });
  if (!p) throw new TaskError("Pick the project.", 400, "projectId");
}

async function checkOwner(tenantId: string, id: string | null | undefined) {
  if (!id) return null;
  const e = await prisma.employee.findFirst({ where: { id, tenantId }, select: { id: true } });
  if (!e) throw new TaskError("Pick who looks after it.", 400, "ownerEmployeeId");
  return e.id;
}

function parseDateKey(v: string | null | undefined, field: string) {
  if (!v) return null;
  if (!KEY.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new TaskError("Use a date like 2026-12-31.", 400, field);
  return dateOf(v);
}

function parseMeetingAt(v: string | null | undefined) {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new TaskError("Enter the meeting date and time.", 400, "meetingAt");
  return d;
}

export async function createItem(ctx: AppContext, input: QsItemInput, now = new Date()) {
  requireQsAccess(ctx);
  if (!isQsKind(input.kind)) throw new TaskError("Pick the kind: bill, work order, measurement, program, report or meeting.", 400, "kind");
  const kind = input.kind;
  const title = clean(input.title, 200);
  if (!title) throw new TaskError("Give it a name, like “RA bill 7, Block C”.", 400, "title");
  await checkProject(ctx.tenant.id, input.projectId);
  const stage = input.stage?.trim() || firstStage(kind);
  if (!isValidStage(kind, stage)) throw new TaskError("Pick a stage from the list.", 400, "stage");
  const refNo = clean(input.refNo, 60);
  if (refNo) {
    const dup = await prisma.qsItem.findFirst({ where: { tenantId: ctx.tenant.id, projectId: input.projectId, kind, refNo: { equals: refNo, mode: "insensitive" } }, select: { id: true } });
    if (dup) throw new TaskError(`This project already has a ${qsKindShort(kind).toLowerCase()} numbered ${refNo}.`, 409, "refNo");
  }
  const owner = await checkOwner(ctx.tenant.id, input.ownerEmployeeId ?? ctx.employee?.id ?? null);
  const workOrderId = await checkWorkOrder(ctx.tenant.id, kind, input.projectId, input.workOrderId);
  const item = await prisma.$transaction(async (tx) => {
    const row = await tx.qsItem.create({
      data: {
        tenantId: ctx.tenant.id,
        projectId: input.projectId,
        kind,
        refNo,
        title,
        party: clean(input.party, 120),
        amountPaise: QS_KIND_DEFS[kind].hasAmount ? (input.amountPaise ?? null) : null,
        certifiedPaise: QS_KIND_DEFS[kind].hasAmount ? (input.certifiedPaise ?? null) : null,
        stage,
        periodLabel: clean(input.periodLabel, 60),
        dueDate: parseDateKey(input.dueDate, "dueDate"),
        meetingAt: QS_KIND_DEFS[kind].meeting ? parseMeetingAt(input.meetingAt) : null,
        ownerEmployeeId: owner,
        notes: clean(input.notes, 4000),
        actionPoints: QS_KIND_DEFS[kind].meeting ? clean(input.actionPoints, 4000) : null,
        closedAt: isDoneStage(kind, stage) ? now : null,
        stageSince: now,
        workOrderId,
        createdById: ctx.user.id,
      },
    });
    await tx.qsItemEvent.create({ data: { tenantId: ctx.tenant.id, itemId: row.id, fromStage: null, toStage: stage, note: "Added to the register", byEmployeeId: ctx.employee?.id ?? null, byUserId: ctx.user.id, at: now } });
    return row;
  });
  await auditSafe(ctx, "qs.item.create", "QsItem", item.id, { after: { kind, projectId: item.projectId, refNo, title, stage } });
  return item;
}

export async function updateItem(ctx: AppContext, id: string, input: Partial<QsItemInput>, now = new Date()) {
  requireQsAccess(ctx);
  const cur = await prisma.qsItem.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!cur) throw new TaskError("We couldn't find that item.", 404);
  if (!canEditItem(ctx, cur)) throw new TaskError("Only the person who added it, its owner or a supervisor can change it.", 403);
  const kind = cur.kind as QsKind;
  const def = QS_KIND_DEFS[kind];
  const data: Prisma.QsItemUpdateInput = {};
  if (input.projectId !== undefined && input.projectId !== cur.projectId) {
    await checkProject(ctx.tenant.id, input.projectId);
    data.projectId = input.projectId;
  }
  if (input.title !== undefined) {
    const t = clean(input.title, 200);
    if (!t) throw new TaskError("Give it a name.", 400, "title");
    data.title = t;
  }
  if (input.refNo !== undefined) {
    const refNo = clean(input.refNo, 60);
    if (refNo && refNo !== cur.refNo) {
      const dup = await prisma.qsItem.findFirst({ where: { tenantId: ctx.tenant.id, projectId: input.projectId ?? cur.projectId, kind, refNo: { equals: refNo, mode: "insensitive" }, NOT: { id } }, select: { id: true } });
      if (dup) throw new TaskError(`This project already has a ${qsKindShort(kind).toLowerCase()} numbered ${refNo}.`, 409, "refNo");
    }
    data.refNo = refNo;
  }
  if (input.party !== undefined) data.party = clean(input.party, 120);
  if (def.hasAmount && input.amountPaise !== undefined) data.amountPaise = input.amountPaise;
  if (def.hasAmount && input.certifiedPaise !== undefined) data.certifiedPaise = input.certifiedPaise;
  if (input.periodLabel !== undefined) data.periodLabel = clean(input.periodLabel, 60);
  if (input.dueDate !== undefined) data.dueDate = parseDateKey(input.dueDate, "dueDate");
  if (def.meeting && input.meetingAt !== undefined) data.meetingAt = parseMeetingAt(input.meetingAt);
  if (input.ownerEmployeeId !== undefined) data.ownerEmployeeId = await checkOwner(ctx.tenant.id, input.ownerEmployeeId);
  if (input.workOrderId !== undefined || (input.projectId !== undefined && input.projectId !== cur.projectId && cur.workOrderId)) {
    const woId = await checkWorkOrder(ctx.tenant.id, kind, input.projectId ?? cur.projectId, input.workOrderId === undefined ? cur.workOrderId : input.workOrderId, id);
    data.workOrder = woId ? { connect: { id: woId } } : { disconnect: true };
  }
  if (input.notes !== undefined) data.notes = clean(input.notes, 4000);
  if (def.meeting && input.actionPoints !== undefined) data.actionPoints = clean(input.actionPoints, 4000);
  const stage = input.stage?.trim();
  const moved = !!stage && stage !== cur.stage;
  if (moved) {
    if (!isValidStage(kind, stage)) throw new TaskError("Pick a stage from the list.", 400, "stage");
    data.stage = stage;
    data.stageSince = now;
    data.closedAt = isDoneStage(kind, stage) ? now : null;
  }
  const row = await prisma.$transaction(async (tx) => {
    const r = await tx.qsItem.update({ where: { id }, data });
    if (moved) await tx.qsItemEvent.create({ data: { tenantId: ctx.tenant.id, itemId: id, fromStage: cur.stage, toStage: stage!, note: null, byEmployeeId: ctx.employee?.id ?? null, byUserId: ctx.user.id, at: now } });
    return r;
  });
  await auditSafe(ctx, "qs.item.update", "QsItem", id, { before: { stage: cur.stage, title: cur.title, refNo: cur.refNo }, after: { stage: row.stage, title: row.title, refNo: row.refNo } });
  return row;
}

export async function setItemStage(ctx: AppContext, id: string, stage: string, note: string | null, now = new Date()) {
  requireQsAccess(ctx);
  const cur = await prisma.qsItem.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!cur) throw new TaskError("We couldn't find that item.", 404);
  if (!canEditItem(ctx, cur)) throw new TaskError("Only the person who added it, its owner or a supervisor can move it.", 403);
  const kind = cur.kind as QsKind;
  if (!isValidStage(kind, stage)) throw new TaskError("Pick a stage from the list.", 400, "stage");
  if (stage === cur.stage && !note?.trim()) return cur;
  const row = await prisma.$transaction(async (tx) => {
    const r = stage === cur.stage ? cur : await tx.qsItem.update({ where: { id }, data: { stage, stageSince: now, closedAt: isDoneStage(kind, stage) ? now : null } });
    await tx.qsItemEvent.create({ data: { tenantId: ctx.tenant.id, itemId: id, fromStage: cur.stage, toStage: stage, note: clean(note, 1000), byEmployeeId: ctx.employee?.id ?? null, byUserId: ctx.user.id, at: now } });
    return r;
  });
  await auditSafe(ctx, "qs.item.stage", "QsItem", id, { before: { stage: cur.stage }, after: { stage } });
  return row;
}

export type QsListFilter = { projectId?: string | null; kind?: string | null; stage?: string | null; open?: "open" | "closed" | "all"; q?: string | null; ownerId?: string | null; overdue?: boolean };

export async function listItems(ctx: AppContext, f: QsListFilter = {}, now = new Date()) {
  requireQsAccess(ctx);
  const today = istDateKey(now);
  const where: Prisma.QsItemWhereInput = { tenantId: ctx.tenant.id };
  if (f.projectId) where.projectId = f.projectId;
  if (f.kind && isQsKind(f.kind)) where.kind = f.kind;
  if (f.stage) where.stage = f.stage;
  if ((f.open ?? "open") === "open") where.closedAt = null;
  else if (f.open === "closed") where.closedAt = { not: null };
  if (f.ownerId) where.ownerEmployeeId = f.ownerId;
  const q = f.q?.trim();
  if (q) where.OR = [{ title: { contains: q, mode: "insensitive" } }, { refNo: { contains: q, mode: "insensitive" } }, { party: { contains: q, mode: "insensitive" } }];
  const rows = await prisma.qsItem.findMany({ where, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }], take: 500 });
  const ids = rows.map((r) => r.id);
  const [sums, last, projects, people] = await Promise.all([
    ids.length ? prisma.timesheetEntry.groupBy({ by: ["qsItemId"], where: { qsItemId: { in: ids } }, _sum: { minutes: true } }) : [],
    ids.length ? prisma.timesheetEntry.groupBy({ by: ["qsItemId"], where: { qsItemId: { in: ids } }, _max: { workDate: true } }) : [],
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id, id: { in: [...new Set(rows.map((r) => r.projectId))] } }, select: { id: true, code: true, name: true } }),
    peopleByIds(ctx.tenant.id, rows.map((r) => r.ownerEmployeeId)),
  ]);
  const mins = new Map(sums.map((s) => [s.qsItemId, s._sum.minutes ?? 0]));
  const woBilling = await workOrderBilling(ctx.tenant.id, rows.filter((r) => r.kind === "WORK_ORDER").map((r) => r.id));
  const woIds = [...new Set(rows.map((r) => r.workOrderId).filter((x): x is string => !!x))];
  const woLabels = new Map((woIds.length ? await prisma.qsItem.findMany({ where: { id: { in: woIds } }, select: { id: true, refNo: true, title: true } }) : []).map((w) => [w.id, qsItemLabel(w)]));
  const lastAt = new Map(last.map((s) => [s.qsItemId, s._max.workDate]));
  const proj = new Map(projects.map((p) => [p.id, p]));
  const out = rows.map((r) => {
    const kind = r.kind as QsKind;
    const dueKey = r.dueDate ? keyOf(r.dueDate) : null;
    const p = proj.get(r.projectId);
    return {
      id: r.id,
      kind,
      kindLabel: qsKindShort(kind),
      refNo: r.refNo,
      title: r.title,
      label: qsItemLabel(r),
      party: r.party,
      amountPaise: money(r.amountPaise),
      certifiedPaise: money(r.certifiedPaise),
      stage: r.stage,
      stageLabel: stageLabel(kind, r.stage),
      done: isDoneStage(kind, r.stage),
      periodLabel: r.periodLabel,
      dueDate: dueKey,
      meetingAt: r.meetingAt?.toISOString() ?? null,
      overdue: isOverdue({ kind, stage: r.stage, dueDate: dueKey }, today),
      project: p ? { id: p.id, code: p.code, name: p.name } : null,
      owner: r.ownerEmployeeId ? (people.get(r.ownerEmployeeId) ?? null) : null,
      minutes: mins.get(r.id) ?? 0,
      stuckDays: stuckDays({ kind, stage: r.stage, stageSince: istDateKey(r.stageSince) }, today),
      stageSince: istDateKey(r.stageSince),
      workOrder: r.workOrderId ? { id: r.workOrderId, label: woLabels.get(r.workOrderId) ?? "" } : null,
      billing: woBilling.get(r.id) ?? null,
      lastWorked: lastAt.get(r.id) ? keyOf(lastAt.get(r.id)!) : null,
      updatedAt: r.updatedAt.toISOString(),
      canEdit: canEditItem(ctx, r),
    };
  });
  return f.overdue ? out.filter((r) => r.overdue) : out;
}

export type QsListRow = Awaited<ReturnType<typeof listItems>>[number];

export async function itemDetail(ctx: AppContext, id: string, now = new Date()) {
  requireQsAccess(ctx);
  const r = await prisma.qsItem.findFirst({ where: { id, tenantId: ctx.tenant.id }, include: { events: { orderBy: { at: "desc" }, take: 100 } } });
  if (!r) throw new TaskError("We couldn't find that item.", 404);
  const scope = reportScope(ctx);
  const entries = await prisma.timesheetEntry.findMany({
    where: { qsItemId: id, ...(scope ? { employeeId: { in: [...scope] } } : {}) },
    orderBy: [{ workDate: "desc" }, { createdAt: "desc" }],
    take: 300,
    include: { timesheet: { select: { status: true } } },
  });
  const allMinutes = await prisma.timesheetEntry.aggregate({ where: { qsItemId: id }, _sum: { minutes: true } });
  const people = await peopleByIds(ctx.tenant.id, [r.ownerEmployeeId, ...r.events.map((e) => e.byEmployeeId), ...entries.map((e) => e.employeeId)]);
  const project = await prisma.project.findFirst({ where: { id: r.projectId, tenantId: ctx.tenant.id }, select: { id: true, code: true, name: true } });
  const kind = r.kind as QsKind;
  const byPerson = new Map<string, number>();
  for (const e of entries) byPerson.set(e.employeeId, (byPerson.get(e.employeeId) ?? 0) + e.minutes);
  const dueKey = r.dueDate ? keyOf(r.dueDate) : null;
  const today = istDateKey(now);
  const showCost = canSeeCost(ctx);
  const [workOrder, bills, billing, points, attachments, cost] = await Promise.all([
    r.workOrderId ? prisma.qsItem.findFirst({ where: { id: r.workOrderId, tenantId: ctx.tenant.id }, select: { id: true, refNo: true, title: true, amountPaise: true, party: true } }) : null,
    kind === "WORK_ORDER" ? prisma.qsItem.findMany({ where: { tenantId: ctx.tenant.id, workOrderId: r.id }, orderBy: { createdAt: "asc" }, select: { id: true, kind: true, refNo: true, title: true, stage: true, amountPaise: true, certifiedPaise: true, periodLabel: true } }) : [],
    workOrderBilling(ctx.tenant.id, [kind === "WORK_ORDER" ? r.id : r.workOrderId].filter((x): x is string => !!x)),
    pointsOf(ctx.tenant.id, r.id, today),
    attachmentsOf(ctx.tenant.id, r.id),
    showCost ? prisma.timesheetEntry.findMany({ where: { qsItemId: id, timesheet: { status: { not: "WITHDRAWN" } } }, select: { employeeId: true, workDate: true, minutes: true } }).then((rows) => costOfEntries(ctx.tenant.id, rows)) : null,
  ]);
  const woId = kind === "WORK_ORDER" ? r.id : r.workOrderId;
  return {
    workOrder: workOrder ? { id: workOrder.id, label: qsItemLabel(workOrder), party: workOrder.party } : null,
    billing: woId ? (billing.get(woId) ?? null) : null,
    bills: bills.map((b) => ({ id: b.id, kindLabel: qsKindShort(b.kind), label: qsItemLabel(b), stageLabel: stageLabel(b.kind, b.stage), amountPaise: money(b.amountPaise), certifiedPaise: money(b.certifiedPaise), periodLabel: b.periodLabel, cancelled: b.stage === "CANCELLED" })),
    points,
    attachments,
    cost: cost ? { totalPaise: cost.total, missing: cost.missing.length, byPerson: [...cost.byEmployee.entries()].map(([pid, c]) => ({ id: pid, paise: Math.round(c) })) } : null,
    item: {
      id: r.id,
      projectId: r.projectId,
      kind,
      kindLabel: QS_KIND_DEFS[kind].label,
      refNo: r.refNo,
      title: r.title,
      label: qsItemLabel(r),
      party: r.party,
      amountPaise: money(r.amountPaise),
      certifiedPaise: money(r.certifiedPaise),
      stage: r.stage,
      stageLabel: stageLabel(kind, r.stage),
      done: isDoneStage(kind, r.stage),
      periodLabel: r.periodLabel,
      dueDate: dueKey,
      meetingAt: r.meetingAt?.toISOString() ?? null,
      overdue: isOverdue({ kind, stage: r.stage, dueDate: dueKey }, today),
      stuckDays: stuckDays({ kind, stage: r.stage, stageSince: istDateKey(r.stageSince) }, today),
      stageSince: istDateKey(r.stageSince),
      workOrderId: r.workOrderId,
      ownerEmployeeId: r.ownerEmployeeId,
      owner: r.ownerEmployeeId ? (people.get(r.ownerEmployeeId) ?? null) : null,
      notes: r.notes,
      actionPoints: r.actionPoints,
      createdAt: r.createdAt.toISOString(),
      canEdit: canEditItem(ctx, r),
    },
    project,
    totalMinutes: allMinutes._sum.minutes ?? 0,
    events: r.events.map((e) => ({
      id: e.id,
      at: e.at.toISOString(),
      from: e.fromStage ? stageLabel(kind, e.fromStage) : null,
      to: stageLabel(kind, e.toStage),
      note: e.note,
      by: e.byEmployeeId ? (people.get(e.byEmployeeId)?.name ?? null) : null,
      fromTimesheet: !!e.entryId,
    })),
    entries: entries.map((e) => ({
      id: e.id,
      workDate: keyOf(e.workDate),
      person: people.get(e.employeeId)?.name ?? "",
      minutes: e.minutes,
      note: e.note,
      stage: e.qsStage ? stageLabel(kind, e.qsStage) : null,
      status: e.timesheet.status,
    })),
    byPerson: [...byPerson.entries()].map(([pid, minutes]) => ({ id: pid, name: people.get(pid)?.name ?? "", minutes })).sort((a, b) => b.minutes - a.minutes),
  };
}

// ─── Board ──────────────────────────────────────────────────────────────────

export async function qsBoard(ctx: AppContext, opts: { projectId?: string | null } = {}, now = new Date()) {
  requireQsAccess(ctx);
  const today = istDateKey(now);
  const where: Prisma.QsItemWhereInput = { tenantId: ctx.tenant.id, ...(opts.projectId ? { projectId: opts.projectId } : {}) };
  const monthAgo = new Date(now.getTime() - 30 * 86400000);
  const [open, recentlyClosed, events, projects] = await Promise.all([
    prisma.qsItem.findMany({ where: { ...where, closedAt: null }, take: 2000 }),
    prisma.qsItem.findMany({ where: { ...where, closedAt: { gte: monthAgo } }, take: 2000 }),
    prisma.qsItemEvent.findMany({ where: { tenantId: ctx.tenant.id, ...(opts.projectId ? { item: { projectId: opts.projectId } } : {}) }, orderBy: { at: "desc" }, take: 25, include: { item: { select: { id: true, kind: true, refNo: true, title: true, projectId: true } } } }),
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, code: true, name: true, status: true }, orderBy: { name: "asc" } }),
  ]);
  const projName = new Map(projects.map((p) => [p.id, p.name]));

  // Columns per kind: count and amount per stage (open items, plus items finished in the last 30 days).
  const lanes = QS_KINDS.filter((k) => !QS_KIND_DEFS[k].itemOptional).map((kind) => {
    const def = QS_KIND_DEFS[kind];
    const items = [...open, ...recentlyClosed].filter((i) => i.kind === kind);
    const stages = def.stages.map((st) => {
      const at = items.filter((i) => i.stage === st.key);
      return {
        key: st.key,
        label: st.label,
        done: !!st.done,
        count: at.length,
        amountPaise: def.hasAmount ? at.reduce((s, i) => s + Number(i.amountPaise ?? 0), 0) : null,
      };
    });
    return { kind, label: def.label, short: def.short, hasAmount: def.hasAmount, openCount: items.filter((i) => !i.closedAt).length, stages };
  });

  const asRow = (i: (typeof open)[number]) => ({
    id: i.id,
    kind: i.kind as QsKind,
    kindLabel: qsKindShort(i.kind),
    label: qsItemLabel(i),
    project: projName.get(i.projectId) ?? "",
    stageLabel: stageLabel(i.kind, i.stage),
    dueDate: i.dueDate ? keyOf(i.dueDate) : null,
    amountPaise: money(i.amountPaise),
    party: i.party,
  });
  const overdue = open.filter((i) => isOverdue({ kind: i.kind as QsKind, stage: i.stage, dueDate: i.dueDate ? keyOf(i.dueDate) : null }, today)).map(asRow);
  const soonKey = addDaysKey(today, 7);
  const dueSoon = open.filter((i) => i.dueDate && keyOf(i.dueDate) >= today && keyOf(i.dueDate) <= soonKey).map(asRow);
  overdue.sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  dueSoon.sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));

  const stuck = open
    .map((i) => ({ i, days: stuckDays({ kind: i.kind as QsKind, stage: i.stage, stageSince: istDateKey(i.stageSince) }, today) }))
    .filter((x): x is { i: (typeof open)[number]; days: number } => x.days !== null && !QS_KIND_DEFS[x.i.kind as QsKind].itemOptional)
    .sort((a, b) => b.days - a.days)
    .slice(0, 30)
    .map((x) => ({ ...asRow(x.i), days: x.days, since: istDateKey(x.i.stageSince) }));
  const woOpen = open.filter((i) => i.kind === "WORK_ORDER");
  const woBill = await workOrderBilling(ctx.tenant.id, woOpen.map((i) => i.id));
  const workOrders = woOpen
    .map((i) => ({ ...asRow(i), billing: woBill.get(i.id)! }))
    .sort((a, b) => Number(b.billing.overBilled) - Number(a.billing.overBilled) || (a.billing.balancePaise ?? 0) - (b.billing.balancePaise ?? 0))
    .slice(0, 20);
  const points = await openPoints(ctx, opts, now);

  const meetings = [...open, ...recentlyClosed]
    .filter((i) => i.kind === "MEETING")
    .sort((a, b) => (b.meetingAt?.getTime() ?? 0) - (a.meetingAt?.getTime() ?? 0))
    .slice(0, 8)
    .map((i) => ({ ...asRow(i), meetingAt: i.meetingAt?.toISOString() ?? null, actionPoints: i.actionPoints, closed: !!i.closedAt, openPoints: 0 }));
  if (meetings.length) {
    const counts = await prisma.qsActionPoint.groupBy({ by: ["itemId"], where: { tenantId: ctx.tenant.id, itemId: { in: meetings.map((m) => m.id) }, doneAt: null }, _count: { _all: true } });
    for (const c of counts) {
      const m = meetings.find((x) => x.id === c.itemId);
      if (m) m.openPoints = c._count._all;
    }
  }

  // Bills summary: raised vs certified, open only.
  const bills = QS_BILL_KINDS.map((kind) => {
    const items = open.filter((i) => i.kind === kind);
    return { kind, label: QS_KIND_DEFS[kind].short, count: items.length, amountPaise: items.reduce((s, i) => s + Number(i.amountPaise ?? 0), 0), certifiedPaise: items.reduce((s, i) => s + Number(i.certifiedPaise ?? 0), 0) };
  });

  const people = await peopleByIds(ctx.tenant.id, events.map((e) => e.byEmployeeId));
  return {
    today,
    projects: projects.filter((p) => p.status === "ACTIVE" || p.id === opts.projectId).map((p) => ({ id: p.id, code: p.code, name: p.name })),
    lanes,
    bills,
    overdue: overdue.slice(0, 30),
    dueSoon: dueSoon.slice(0, 30),
    stuck,
    workOrders,
    points,
    meetings,
    recent: events.map((e) => ({
      id: e.id,
      at: e.at.toISOString(),
      itemId: e.item.id,
      label: `${qsKindShort(e.item.kind)} · ${qsItemLabel(e.item)}`,
      project: projName.get(e.item.projectId) ?? "",
      from: e.fromStage ? stageLabel(e.item.kind, e.fromStage) : null,
      to: stageLabel(e.item.kind, e.toStage),
      by: e.byEmployeeId ? (people.get(e.byEmployeeId)?.name ?? null) : null,
      note: e.note,
    })),
  };
}

// ─── Reports ────────────────────────────────────────────────────────────────

export type WorkReportFilter = { fromKey: string; toKey: string; projectId?: string | null; employeeId?: string | null; kind?: string | null };

type Bucket = { minutes: number; approved: number; pending: number; draft: number; byKind: Record<string, number> };
const bucket = (): Bucket => ({ minutes: 0, approved: 0, pending: 0, draft: 0, byKind: {} });
function addTo(b: Bucket, minutes: number, status: string, kind: string) {
  b.minutes += minutes;
  if (status === "APPROVED") b.approved += minutes;
  else if (status === "SUBMITTED") b.pending += minutes;
  else b.draft += minutes;
  b.byKind[kind] = (b.byKind[kind] ?? 0) + minutes;
}

/**
 * Hours by project and by employee over a date range, split by work type and by
 * approval state, with the detail lines. Supervisors see their team (and themselves),
 * MD and HR Admin see everyone.
 */
export async function workReport(ctx: AppContext, f: WorkReportFilter) {
  requireQsAccess(ctx);
  let { fromKey, toKey } = f;
  if (!KEY.test(fromKey) || !KEY.test(toKey)) throw new TaskError("Pick the dates.", 400, "from");
  if (toKey < fromKey) [fromKey, toKey] = [toKey, fromKey];
  if (daysBetweenKeys(fromKey, toKey) > 366) throw new TaskError("Pick a range of one year or less.", 400, "from");
  const scope = reportScope(ctx);
  if (f.employeeId && scope && !scope.has(f.employeeId)) throw new TaskError("You can only see your own and your team's work.", 403, "employeeId");
  const where: Prisma.TimesheetEntryWhereInput = {
    tenantId: ctx.tenant.id,
    workDate: { gte: dateOf(fromKey), lte: dateOf(toKey) },
    ...(f.employeeId ? { employeeId: f.employeeId } : scope ? { employeeId: { in: [...scope] } } : {}),
    ...(f.kind && isQsKind(f.kind) ? { qsKind: f.kind } : {}),
    timesheet: { status: { not: "WITHDRAWN" } },
  };
  const entries = await prisma.timesheetEntry.findMany({
    where,
    orderBy: [{ workDate: "asc" }, { createdAt: "asc" }],
    take: 20000,
    include: { timesheet: { select: { status: true } }, task: { select: { title: true, projectId: true } }, activityType: { select: { name: true } }, qsItem: { select: { refNo: true, title: true, party: true } } },
  });
  const projOf = (e: (typeof entries)[number]) => e.projectId ?? e.task?.projectId ?? null;
  const rows = f.projectId ? entries.filter((e) => projOf(e) === f.projectId) : entries;
  const [people, projects] = await Promise.all([
    peopleByIds(ctx.tenant.id, rows.map((e) => e.employeeId)),
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id, id: { in: [...new Set(rows.map(projOf).filter((x): x is string => !!x))] } }, select: { id: true, code: true, name: true } }),
  ]);
  const proj = new Map(projects.map((p) => [p.id, p]));
  const kindOf = (e: (typeof entries)[number]) => e.qsKind ?? (e.taskId ? "TASK" : "OTHER_WORK");
  // Staff cost of the time (salary ÷ standard hours), only for people who may see pay.
  const rates = canSeeCost(ctx) ? await costRates(ctx.tenant.id, rows.map((e) => e.employeeId)) : null;
  const costOf = (e: (typeof entries)[number]) => (rates ? e.minutes * rates.rateOn(e.employeeId, keyOf(e.workDate)) : 0);
  const costByProject = new Map<string, number>();
  const costByEmployee = new Map<string, number>();
  const byItem = new Map<string, { label: string; party: string; project: string; minutes: number; cost: number; people: Set<string> }>();

  const byProject = new Map<string, Bucket & { people: Set<string> }>();
  const byEmployee = new Map<string, Bucket & { projects: Set<string> }>();
  const matrix = new Map<string, Map<string, number>>();
  const total = bucket();
  for (const e of rows) {
    const pid = projOf(e) ?? "";
    const k = kindOf(e);
    const st = e.timesheet.status;
    if (!byProject.has(pid)) byProject.set(pid, { ...bucket(), people: new Set() });
    const bp = byProject.get(pid)!;
    addTo(bp, e.minutes, st, k);
    bp.people.add(e.employeeId);
    if (!byEmployee.has(e.employeeId)) byEmployee.set(e.employeeId, { ...bucket(), projects: new Set() });
    const be = byEmployee.get(e.employeeId)!;
    addTo(be, e.minutes, st, k);
    if (pid) be.projects.add(pid);
    if (!matrix.has(e.employeeId)) matrix.set(e.employeeId, new Map());
    const m = matrix.get(e.employeeId)!;
    m.set(pid, (m.get(pid) ?? 0) + e.minutes);
    addTo(total, e.minutes, st, k);
    const c = costOf(e);
    costByProject.set(pid, (costByProject.get(pid) ?? 0) + c);
    costByEmployee.set(e.employeeId, (costByEmployee.get(e.employeeId) ?? 0) + c);
    if (e.qsItemId && e.qsItem) {
      if (!byItem.has(e.qsItemId)) byItem.set(e.qsItemId, { label: `${qsKindShort(e.qsKind ?? "OTHER")} · ${qsItemLabel(e.qsItem)}`, party: e.qsItem.party ?? "", project: pid, minutes: 0, cost: 0, people: new Set() });
      const bi = byItem.get(e.qsItemId)!;
      bi.minutes += e.minutes;
      bi.cost += c;
      bi.people.add(e.employeeId);
    }
  }
  const projName = (pid: string) => (pid ? (proj.get(pid) ? `${proj.get(pid)!.code} · ${proj.get(pid)!.name}` : "Project") : "No project");
  const kindsUsed = [...new Set(rows.map(kindOf))].sort((a, b) => kindOrder(a) - kindOrder(b));
  const projectRows = [...byProject.entries()].map(([pid, b]) => ({ id: pid || null, name: projName(pid), people: b.people.size, costPaise: Math.round(costByProject.get(pid) ?? 0), minutes: b.minutes, approved: b.approved, pending: b.pending, draft: b.draft, byKind: b.byKind })).sort((a, b) => b.minutes - a.minutes);
  const employeeRows = [...byEmployee.entries()]
    .map(([eid, b]) => ({ id: eid, name: people.get(eid)?.name ?? "", code: people.get(eid)?.code ?? "", department: people.get(eid)?.department ?? "", projects: b.projects.size, costPaise: Math.round(costByEmployee.get(eid) ?? 0), minutes: b.minutes, approved: b.approved, pending: b.pending, draft: b.draft, byKind: b.byKind }))
    .sort((a, b) => b.minutes - a.minutes);
  const matrixProjects = projectRows.map((p) => ({ id: p.id ?? "", name: p.name }));
  const matrixRows = employeeRows.map((e) => ({ id: e.id, name: e.name, cells: matrixProjects.map((p) => matrix.get(e.id)?.get(p.id) ?? 0), minutes: e.minutes }));
  return {
    from: fromKey,
    to: toKey,
    seesAll: !scope,
    total,
    showCost: !!rates,
    costMissing: rates?.missing.map((id) => people.get(id)?.name ?? "").filter(Boolean) ?? [],
    totalCostPaise: Math.round([...costByEmployee.values()].reduce((a, b) => a + b, 0)),
    byItem: [...byItem.entries()].map(([id, b]) => ({ id, label: b.label, party: b.party, project: projName(b.project), people: b.people.size, minutes: b.minutes, costPaise: Math.round(b.cost) })).sort((a, b) => b.minutes - a.minutes),
    kinds: kindsUsed.map((k) => ({ key: k, label: kindLabelForReport(k) })),
    byProject: projectRows,
    byEmployee: employeeRows,
    matrix: { projects: matrixProjects, rows: matrixRows },
    lines: rows.map((e) => ({
      id: e.id,
      date: keyOf(e.workDate),
      employeeId: e.employeeId,
      name: people.get(e.employeeId)?.name ?? "",
      code: people.get(e.employeeId)?.code ?? "",
      project: projName(projOf(e) ?? ""),
      workType: kindLabelForReport(kindOf(e)),
      item: e.qsItem ? qsItemLabel(e.qsItem) : (e.task?.title ?? e.activityType?.name ?? ""),
      party: e.qsItem?.party ?? "",
      stage: e.qsKind && e.qsStage ? stageLabel(e.qsKind, e.qsStage) : "",
      note: e.note ?? "",
      minutes: e.minutes,
      status: e.timesheet.status,
    })),
    truncated: entries.length >= 20000,
  };
}

function kindOrder(k: string) {
  const i = (QS_KINDS as readonly string[]).indexOf(k);
  return i >= 0 ? i : k === "TASK" ? 100 : 101;
}
export function kindLabelForReport(k: string) {
  if (isQsKind(k)) return QS_KIND_DEFS[k].short;
  return k === "TASK" ? "Tasks" : "Other work";
}

/** Projects and people a report can be filtered by. */
export async function reportFilters(ctx: AppContext) {
  requireQsAccess(ctx);
  const scope = reportScope(ctx);
  const [projects, people] = await Promise.all([
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, code: true, name: true, status: true }, orderBy: { name: "asc" } }),
    scope ? peopleByIds(ctx.tenant.id, scope) : prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, status: { in: [...ACTIVE] } }, select: { id: true, fullName: true, preferredName: true, code: true }, orderBy: { fullName: "asc" } }),
  ]);
  const list = people instanceof Map ? [...people.values()].map((p) => ({ id: p.id, name: p.name, code: p.code })) : people.map((p) => ({ id: p.id, name: p.preferredName?.trim() || p.fullName, code: p.code }));
  list.sort((a, b) => a.name.localeCompare(b.name));
  return { projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name, active: p.status === "ACTIVE" })), people: list, seesAll: !scope };
}

/** Project and active-employee lists for the register's add form. */
export async function registerLookups(ctx: AppContext) {
  requireQsAccess(ctx);
  const [projects, people] = await Promise.all([
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id, status: "ACTIVE" }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, status: { in: [...ACTIVE] } }, select: { id: true, fullName: true, preferredName: true, code: true }, orderBy: { fullName: "asc" }, take: 2000 }),
  ]);
  const workOrders = await workOrderOptions(ctx);
  return { projects, people: people.map((p) => ({ id: p.id, name: p.preferredName?.trim() || p.fullName, code: p.code })), me: ctx.employee?.id ?? null, workOrders };
}
