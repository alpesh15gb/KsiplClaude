// QS module, part two: work orders against their bills, staff cost of QS work,
// meeting action points, files on register items, weekly plans against what
// was logged, the monthly MIS, and the daily due / stuck alerts.
import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { decryptBytes, encryptBytes } from "@/lib/crypto";
import { addDaysKey, istDateKey, weekStartKey } from "./core";
import { peopleByIds } from "./people";
import { TaskError } from "./tasks";
import { auditSafe } from "./audit";
import { notify } from "./notify";
import { qsSeesAll } from "./qs";
import {
  QS_KIND_DEFS,
  costPerMinutePaise,
  isDoneStage,
  isQsKind,
  isValidStage,
  qsItemLabel,
  qsKindShort,
  stageIndex,
  stageLabel,
  stuckDays,
  type QsKind,
} from "@/shared/qs";

const keyOf = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (key: string) => new Date(`${key}T00:00:00Z`);
const KEY = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v: string | null | undefined, max: number) => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};

function requireQsAccess(ctx: AppContext) {
  if (!can(ctx.roles, "timesheet.self") && !can(ctx.roles, "timesheet.team")) throw new TaskError("You don't have access to the QS register.", 403);
}
const isSupervisor = (ctx: AppContext) => can(ctx.roles, "timesheet.team") || ctx.roles.includes("HR_ADMIN") || can(ctx.roles, "tasks.viewAll");

/** People whose QS work this person may see. Null = everyone. */
function scopeIds(ctx: AppContext): Set<string> | null {
  if (qsSeesAll(ctx)) return null;
  const ids = new Set<string>(ctx.actor.teamIds);
  if (ctx.employee) ids.add(ctx.employee.id);
  return ids;
}

// ─── Staff cost ─────────────────────────────────────────────────────────────

/** Salary-based cost is shown only to people who may see pay: MD, HR Admin and payroll viewers. */
export function canSeeCost(ctx: AppContext) {
  return ctx.roles.includes("MD") || ctx.roles.includes("HR_ADMIN") || can(ctx.roles, "payroll.view");
}

/**
 * Cost per minute (paise) of each person's time on a date: their salary in force
 * that day (annual CTC ÷ 12, or monthly gross, as set in timesheet settings) over
 * the standard hours per month. Zero when no salary is on file.
 */
export async function costRates(tenantId: string, employeeIds: Iterable<string>) {
  const ids = [...new Set(employeeIds)];
  const [policy, salaries] = await Promise.all([
    prisma.timesheetPolicy.findFirst({ where: { tenantId, departmentId: null }, select: { costBasis: true, standardHoursPerMonth: true } }),
    ids.length
      ? prisma.payrollEmployeeSalary.findMany({ where: { tenantId, employeeId: { in: ids }, status: "ACTIVE" }, orderBy: { effectiveFrom: "asc" }, select: { employeeId: true, effectiveFrom: true, annualCtcPaise: true, monthlyGrossPaise: true } })
      : Promise.resolve([]),
  ]);
  const basis = policy?.costBasis ?? "CTC";
  const hours = Number(policy?.standardHoursPerMonth ?? 208);
  const byEmp = new Map<string, { from: string; perMinute: number }[]>();
  for (const s of salaries) {
    const monthly = basis === "GROSS" ? Number(s.monthlyGrossPaise) : Number(s.annualCtcPaise) / 12;
    const list = byEmp.get(s.employeeId) ?? [];
    list.push({ from: keyOf(s.effectiveFrom), perMinute: costPerMinutePaise(monthly, hours) });
    byEmp.set(s.employeeId, list);
  }
  const rateOn = (employeeId: string, dateKey: string) => {
    const list = byEmp.get(employeeId);
    if (!list?.length) return 0;
    let r = list[0].perMinute;
    for (const s of list) if (s.from <= dateKey) r = s.perMinute;
    return r;
  };
  return { rateOn, missing: ids.filter((id) => !byEmp.has(id)), basis, hours };
}

/** Staff cost in paise for a set of timesheet lines. */
export async function costOfEntries(tenantId: string, entries: { employeeId: string; workDate: Date; minutes: number }[]) {
  const rates = await costRates(tenantId, entries.map((e) => e.employeeId));
  let total = 0;
  const byEmployee = new Map<string, number>();
  for (const e of entries) {
    const c = e.minutes * rates.rateOn(e.employeeId, keyOf(e.workDate));
    total += c;
    byEmployee.set(e.employeeId, (byEmployee.get(e.employeeId) ?? 0) + c);
  }
  return { total: Math.round(total), byEmployee, missing: rates.missing, rates };
}

// ─── Work orders against bills ──────────────────────────────────────────────

export type WorkOrderBilling = { bills: number; billedPaise: number; certifiedPaise: number; paidPaise: number; valuePaise: number | null; balancePaise: number | null; overBilled: boolean };

/** For each work order: how much has been billed against it, certified and paid, and what's left. */
export async function workOrderBilling(tenantId: string, workOrderIds: string[]): Promise<Map<string, WorkOrderBilling>> {
  const ids = [...new Set(workOrderIds)];
  if (!ids.length) return new Map();
  const [orders, bills] = await Promise.all([
    prisma.qsItem.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, amountPaise: true } }),
    prisma.qsItem.findMany({ where: { tenantId, workOrderId: { in: ids }, NOT: { stage: "CANCELLED" } }, select: { workOrderId: true, amountPaise: true, certifiedPaise: true, stage: true } }),
  ]);
  const out = new Map<string, WorkOrderBilling>();
  for (const o of orders) {
    const mine = bills.filter((b) => b.workOrderId === o.id);
    const billed = mine.reduce((s, b) => s + Number(b.amountPaise ?? 0), 0);
    const certified = mine.reduce((s, b) => s + Number(b.certifiedPaise ?? 0), 0);
    const paid = mine.filter((b) => b.stage === "PAID").reduce((s, b) => s + Number(b.certifiedPaise ?? b.amountPaise ?? 0), 0);
    const value = o.amountPaise === null ? null : Number(o.amountPaise);
    out.set(o.id, { bills: mine.length, billedPaise: billed, certifiedPaise: certified, paidPaise: paid, valuePaise: value, balancePaise: value === null ? null : value - billed, overBilled: value !== null && billed > value });
  }
  return out;
}

/** Open work orders of a project, with what's left to bill, for the bill form. */
export async function workOrderOptions(ctx: AppContext) {
  requireQsAccess(ctx);
  const orders = await prisma.qsItem.findMany({ where: { tenantId: ctx.tenant.id, kind: "WORK_ORDER", NOT: { stage: "CANCELLED" } }, orderBy: [{ projectId: "asc" }, { refNo: "asc" }], take: 1000, select: { id: true, projectId: true, refNo: true, title: true, party: true, amountPaise: true } });
  const billing = await workOrderBilling(ctx.tenant.id, orders.map((o) => o.id));
  return orders.map((o) => ({ id: o.id, projectId: o.projectId, label: qsItemLabel(o), party: o.party, valuePaise: o.amountPaise === null ? null : Number(o.amountPaise), balancePaise: billing.get(o.id)?.balancePaise ?? null }));
}
export type WorkOrderOption = Awaited<ReturnType<typeof workOrderOptions>>[number];

// ─── Action points ──────────────────────────────────────────────────────────

export type PointInput = { text: string; ownerEmployeeId?: string | null; dueDate?: string | null };

async function itemForWrite(ctx: AppContext, itemId: string) {
  requireQsAccess(ctx);
  const item = await prisma.qsItem.findFirst({ where: { id: itemId, tenantId: ctx.tenant.id }, select: { id: true, kind: true, createdById: true, ownerEmployeeId: true, projectId: true, refNo: true, title: true } });
  if (!item) throw new TaskError("We couldn't find that item.", 404);
  return item;
}
const canEdit = (ctx: AppContext, item: { createdById: string; ownerEmployeeId: string | null }) =>
  item.createdById === ctx.user.id || (!!ctx.employee && item.ownerEmployeeId === ctx.employee.id) || isSupervisor(ctx);

async function checkEmployee(tenantId: string, id: string | null | undefined) {
  if (!id) return null;
  const e = await prisma.employee.findFirst({ where: { id, tenantId }, select: { id: true } });
  if (!e) throw new TaskError("Pick who will do it.", 400, "ownerEmployeeId");
  return e.id;
}
function dueOf(v: string | null | undefined) {
  if (!v) return null;
  if (!KEY.test(v)) throw new TaskError("Use a date like 2026-12-31.", 400, "dueDate");
  return dateOf(v);
}

export async function addPoint(ctx: AppContext, itemId: string, input: PointInput) {
  const item = await itemForWrite(ctx, itemId);
  if (!canEdit(ctx, item)) throw new TaskError("Only the person who added it, its owner or a supervisor can add action points.", 403);
  const text = clean(input.text, 500);
  if (!text) throw new TaskError("Say what needs to be done.", 400, "text");
  const owner = await checkEmployee(ctx.tenant.id, input.ownerEmployeeId);
  const p = await prisma.qsActionPoint.create({ data: { tenantId: ctx.tenant.id, itemId, text, ownerEmployeeId: owner, dueDate: dueOf(input.dueDate), createdById: ctx.user.id } });
  if (owner)
    await notify({ tenantId: ctx.tenant.id, to: owner, kind: "qs.action_point", title: "An action point is on you", body: `${text}${input.dueDate ? ` · by ${input.dueDate}` : ""} (${qsItemLabel(item)})`, href: `/timesheets/qs/${itemId}`, actorEmployeeId: ctx.employee?.id ?? null });
  await auditSafe(ctx, "qs.point.create", "QsActionPoint", p.id, { after: { itemId, text, owner } });
  return p;
}

export async function updatePoint(ctx: AppContext, pointId: string, input: Partial<PointInput> & { done?: boolean }, now = new Date(), entryId: string | null = null) {
  requireQsAccess(ctx);
  const p = await prisma.qsActionPoint.findFirst({ where: { id: pointId, tenantId: ctx.tenant.id }, include: { item: { select: { createdById: true, ownerEmployeeId: true } } } });
  if (!p) throw new TaskError("We couldn't find that action point.", 404);
  const mine = !!ctx.employee && p.ownerEmployeeId === ctx.employee.id;
  const editor = canEdit(ctx, p.item);
  if (!editor && !(mine && input.done !== undefined && input.text === undefined && input.ownerEmployeeId === undefined && input.dueDate === undefined)) {
    throw new TaskError("Only the person it's on, the meeting's owner or a supervisor can change this action point.", 403);
  }
  const data: Prisma.QsActionPointUpdateInput = {};
  if (input.text !== undefined) {
    const t = clean(input.text, 500);
    if (!t) throw new TaskError("Say what needs to be done.", 400, "text");
    data.text = t;
  }
  if (input.ownerEmployeeId !== undefined) data.ownerEmployeeId = await checkEmployee(ctx.tenant.id, input.ownerEmployeeId);
  if (input.dueDate !== undefined) data.dueDate = dueOf(input.dueDate);
  if (input.done !== undefined) {
    data.doneAt = input.done ? (p.doneAt ?? now) : null;
    data.doneByEmployeeId = input.done ? (p.doneByEmployeeId ?? ctx.employee?.id ?? null) : null;
    data.doneEntryId = input.done ? (p.doneEntryId ?? entryId) : null;
  }
  const row = await prisma.qsActionPoint.update({ where: { id: pointId }, data });
  await auditSafe(ctx, "qs.point.update", "QsActionPoint", pointId, { before: { done: !!p.doneAt, text: p.text }, after: { done: !!row.doneAt, text: row.text } });
  return row;
}

export async function deletePoint(ctx: AppContext, pointId: string) {
  requireQsAccess(ctx);
  const p = await prisma.qsActionPoint.findFirst({ where: { id: pointId, tenantId: ctx.tenant.id }, include: { item: { select: { createdById: true, ownerEmployeeId: true } } } });
  if (!p) throw new TaskError("We couldn't find that action point.", 404);
  if (!canEdit(ctx, p.item)) throw new TaskError("Only the meeting's owner or a supervisor can remove an action point.", 403);
  await prisma.qsActionPoint.delete({ where: { id: pointId } });
  await auditSafe(ctx, "qs.point.delete", "QsActionPoint", pointId, { before: { text: p.text } });
}

/** Points on a register item, oldest first. */
export async function pointsOf(tenantId: string, itemId: string, todayKey: string) {
  const rows = await prisma.qsActionPoint.findMany({ where: { tenantId, itemId }, orderBy: [{ doneAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }] });
  const people = await peopleByIds(tenantId, rows.flatMap((r) => [r.ownerEmployeeId, r.doneByEmployeeId]));
  return rows.map((r) => pointRow(r, people, todayKey));
}

function pointRow(r: { id: string; itemId: string; text: string; ownerEmployeeId: string | null; dueDate: Date | null; doneAt: Date | null; doneByEmployeeId: string | null; doneEntryId: string | null }, people: Map<string, { name: string }>, todayKey: string) {
  const due = r.dueDate ? keyOf(r.dueDate) : null;
  return {
    id: r.id,
    itemId: r.itemId,
    text: r.text,
    ownerEmployeeId: r.ownerEmployeeId,
    owner: r.ownerEmployeeId ? (people.get(r.ownerEmployeeId)?.name ?? null) : null,
    dueDate: due,
    overdue: !r.doneAt && !!due && due < todayKey,
    done: !!r.doneAt,
    doneAt: r.doneAt?.toISOString() ?? null,
    doneBy: r.doneByEmployeeId ? (people.get(r.doneByEmployeeId)?.name ?? null) : null,
    fromTimesheet: !!r.doneEntryId,
  };
}
export type PointRow = ReturnType<typeof pointRow>;

/** Open points on a person (for their timesheet), plus any that this week's lines closed. */
export async function pointsForTimesheet(tenantId: string, employeeId: string, entryIds: string[], todayKey: string) {
  const rows = await prisma.qsActionPoint.findMany({
    where: { tenantId, OR: [{ ownerEmployeeId: employeeId, doneAt: null }, ...(entryIds.length ? [{ doneEntryId: { in: entryIds } }] : [])] },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: 100,
    include: { item: { select: { id: true, kind: true, refNo: true, title: true, projectId: true } } },
  });
  const people = await peopleByIds(tenantId, rows.flatMap((r) => [r.ownerEmployeeId, r.doneByEmployeeId]));
  return rows.map((r) => ({ ...pointRow(r, people, todayKey), doneEntryId: r.doneEntryId, item: { id: r.item.id, label: `${qsKindShort(r.item.kind)} · ${qsItemLabel(r.item)}`, projectId: r.item.projectId } }));
}
export type TimesheetPoint = Awaited<ReturnType<typeof pointsForTimesheet>>[number];

/**
 * Closes the given points as done by this timesheet line (only points on the line's
 * person). Called from saveEntry in the same request; points already done stay as they are.
 */
export async function closePointsFromEntry(ctx: AppContext, employeeId: string, entryId: string, pointIds: string[], now = new Date()) {
  if (!pointIds.length) return 0;
  const rows = await prisma.qsActionPoint.findMany({ where: { tenantId: ctx.tenant.id, id: { in: pointIds }, ownerEmployeeId: employeeId, doneAt: null }, select: { id: true } });
  if (!rows.length) return 0;
  await prisma.qsActionPoint.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { doneAt: now, doneByEmployeeId: employeeId, doneEntryId: entryId } });
  await auditSafe(ctx, "qs.point.close_from_timesheet", "TimesheetEntry", entryId, { after: { points: rows.map((r) => r.id) } });
  return rows.length;
}

/** Open action points across the register (scoped), oldest due first, for the board. */
export async function openPoints(ctx: AppContext, opts: { projectId?: string | null } = {}, now = new Date()) {
  const scope = scopeIds(ctx);
  const rows = await prisma.qsActionPoint.findMany({
    where: {
      tenantId: ctx.tenant.id,
      doneAt: null,
      ...(opts.projectId ? { item: { projectId: opts.projectId } } : {}),
      ...(scope ? { OR: [{ ownerEmployeeId: { in: [...scope] } }, { item: { ownerEmployeeId: { in: [...scope] } } }] } : {}),
    },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    take: 40,
    include: { item: { select: { id: true, kind: true, refNo: true, title: true } } },
  });
  const people = await peopleByIds(ctx.tenant.id, rows.map((r) => r.ownerEmployeeId));
  const today = istDateKey(now);
  return rows.map((r) => ({ ...pointRow(r, people, today), item: { id: r.item.id, label: qsItemLabel(r.item) } }));
}

// ─── Files on register items ────────────────────────────────────────────────

export const QS_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** PDF, photos, and Excel / Word files (checked by their first bytes and name). */
export function sniffQsFile(b: Uint8Array, name: string): { mime: string; ext: string } | null {
  const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1] ?? "").toLowerCase();
  if (b.length >= 5 && String.fromCharCode(b[0], b[1], b[2], b[3], b[4]) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (b.length >= 12 && String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" && String.fromCharCode(b[8], b[9], b[10], b[11]) === "WEBP") return { mime: "image/webp", ext: "webp" };
  const zip = b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
  if (zip && ext === "xlsx") return { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext };
  if (zip && ext === "docx") return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext };
  const ole = b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
  if (ole && ext === "xls") return { mime: "application/vnd.ms-excel", ext };
  if (ole && ext === "doc") return { mime: "application/msword", ext };
  return null;
}

function safeName(name: string, ext: string) {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[^A-Za-z0-9 ._()-]+/g, "_").trim().slice(0, 80) || "file";
  return `${base}.${ext}`;
}

export async function uploadAttachment(ctx: AppContext, itemId: string, file: { name: string; bytes: Uint8Array }, note?: string | null) {
  const item = await itemForWrite(ctx, itemId);
  if (ctx.roles.includes("AUDITOR") && !can(ctx.roles, "timesheet.team")) throw new TaskError("Auditors can read files but not add them.", 403);
  if (file.bytes.byteLength === 0) throw new TaskError("Choose a file to upload.", 400, "file");
  if (file.bytes.byteLength > QS_FILE_MAX_BYTES) throw new TaskError("The file is too large. It can be at most 10 MB.", 400, "file");
  const kind = sniffQsFile(file.bytes, file.name);
  if (!kind) throw new TaskError("Upload a PDF, a photo, or an Excel or Word file.", 400, "file");
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const dup = await prisma.qsAttachment.findFirst({ where: { tenantId: ctx.tenant.id, itemId, sha256, deletedAt: null }, select: { fileName: true } });
  if (dup) throw new TaskError(`This file is already attached as "${dup.fileName}".`, 409, "file");
  const row = await prisma.qsAttachment.create({
    data: {
      tenantId: ctx.tenant.id,
      itemId: item.id,
      fileName: safeName(file.name, kind.ext),
      mimeType: kind.mime,
      sizeBytes: file.bytes.byteLength,
      sha256,
      dataEnc: new Uint8Array(encryptBytes(file.bytes)),
      note: clean(note, 300),
      uploadedById: ctx.user.id,
      uploadedByEmployeeId: ctx.employee?.id ?? null,
    },
    select: { id: true, fileName: true },
  });
  await auditSafe(ctx, "qs.file.upload", "QsAttachment", row.id, { after: { itemId, fileName: row.fileName, sizeBytes: file.bytes.byteLength } });
  return row;
}

export async function attachmentsOf(tenantId: string, itemId: string) {
  const rows = await prisma.qsAttachment.findMany({ where: { tenantId, itemId, deletedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, fileName: true, mimeType: true, sizeBytes: true, note: true, uploadedById: true, uploadedByEmployeeId: true, createdAt: true } });
  const people = await peopleByIds(tenantId, rows.map((r) => r.uploadedByEmployeeId));
  return rows.map((r) => ({ id: r.id, fileName: r.fileName, mimeType: r.mimeType, sizeBytes: r.sizeBytes, note: r.note, uploadedById: r.uploadedById, by: r.uploadedByEmployeeId ? (people.get(r.uploadedByEmployeeId)?.name ?? null) : null, at: r.createdAt.toISOString() }));
}

export async function attachmentFile(ctx: AppContext, id: string) {
  requireQsAccess(ctx);
  const a = await prisma.qsAttachment.findFirst({ where: { id, tenantId: ctx.tenant.id, deletedAt: null } });
  if (!a) throw new TaskError("We couldn't find that file.", 404);
  const bytes = decryptBytes(a.dataEnc);
  await auditSafe(ctx, "qs.file.download", "QsAttachment", id, { after: { itemId: a.itemId, fileName: a.fileName } });
  return { bytes, mimeType: a.mimeType, fileName: a.fileName };
}

export async function deleteAttachment(ctx: AppContext, id: string, now = new Date()) {
  requireQsAccess(ctx);
  const a = await prisma.qsAttachment.findFirst({ where: { id, tenantId: ctx.tenant.id, deletedAt: null }, include: { item: { select: { createdById: true, ownerEmployeeId: true } } } });
  if (!a) throw new TaskError("We couldn't find that file.", 404);
  if (a.uploadedById !== ctx.user.id && !canEdit(ctx, a.item)) throw new TaskError("Only the person who added the file, the item's owner or a supervisor can remove it.", 403);
  await prisma.qsAttachment.update({ where: { id }, data: { deletedAt: now } });
  await auditSafe(ctx, "qs.file.delete", "QsAttachment", id, { before: { fileName: a.fileName } });
  return { itemId: a.itemId };
}

// ─── Weekly plan against actual ─────────────────────────────────────────────

export type PlanInput = { id?: string | null; weekKey: string; employeeId?: string | null; projectId?: string | null; kind: string; itemId?: string | null; title?: string | null; targetStage?: string | null; plannedHours?: number | null; note?: string | null };

function planScopeCheck(ctx: AppContext, employeeId: string) {
  if (ctx.employee?.id === employeeId) return;
  if (qsSeesAll(ctx) || ctx.actor.teamIds.has(employeeId)) {
    if (!isSupervisor(ctx)) throw new TaskError("You can only plan your own week.", 403);
    return;
  }
  throw new TaskError("You can only plan your own and your team's week.", 403);
}

export async function savePlan(ctx: AppContext, input: PlanInput) {
  requireQsAccess(ctx);
  if (!KEY.test(input.weekKey)) throw new TaskError("Pick the week.", 400, "weekKey");
  const weekKey = weekStartKey(input.weekKey);
  const employeeId = input.employeeId || ctx.employee?.id;
  if (!employeeId) throw new TaskError("Your login isn't linked to an employee, so you can't plan a week.", 400);
  planScopeCheck(ctx, employeeId);
  if (!isQsKind(input.kind)) throw new TaskError("Pick the kind of work.", 400, "kind");
  let kind: QsKind = input.kind;
  let projectId = input.projectId || null;
  let itemId: string | null = null;
  if (input.itemId) {
    const it = await prisma.qsItem.findFirst({ where: { id: input.itemId, tenantId: ctx.tenant.id }, select: { id: true, kind: true, projectId: true } });
    if (!it) throw new TaskError("Pick an item from the register.", 400, "itemId");
    kind = it.kind as QsKind;
    projectId = it.projectId;
    itemId = it.id;
  }
  const title = clean(input.title, 200);
  if (!itemId && !title) throw new TaskError("Pick the bill or item, or say what you plan to do.", 400, "itemId");
  if (!projectId) throw new TaskError("Pick the project.", 400, "projectId");
  const p = await prisma.project.findFirst({ where: { id: projectId, tenantId: ctx.tenant.id }, select: { id: true } });
  if (!p) throw new TaskError("Pick the project.", 400, "projectId");
  const target = input.targetStage?.trim() || null;
  if (target && (!itemId || !isValidStage(kind, target))) throw new TaskError("Pick a stage of this item.", 400, "targetStage");
  const hours = input.plannedHours ?? null;
  if (hours !== null && (!Number.isFinite(hours) || hours < 0 || hours > 80)) throw new TaskError("Planned hours can be 0 to 80.", 400, "plannedHours");
  const data = { projectId, kind, itemId, title, targetStage: target, plannedMinutes: hours === null ? null : Math.round(hours * 60), note: clean(input.note, 500) };
  if (input.id) {
    const cur = await prisma.qsPlan.findFirst({ where: { id: input.id, tenantId: ctx.tenant.id } });
    if (!cur) throw new TaskError("We couldn't find that plan line.", 404);
    planScopeCheck(ctx, cur.employeeId);
    return prisma.qsPlan.update({ where: { id: cur.id }, data });
  }
  return prisma.qsPlan.create({ data: { tenantId: ctx.tenant.id, employeeId, weekStart: dateOf(weekKey), createdById: ctx.user.id, ...data } });
}

export async function deletePlan(ctx: AppContext, id: string) {
  requireQsAccess(ctx);
  const cur = await prisma.qsPlan.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!cur) throw new TaskError("We couldn't find that plan line.", 404);
  planScopeCheck(ctx, cur.employeeId);
  await prisma.qsPlan.delete({ where: { id } });
}

/** Copies last week's open plan lines (items not yet done) into this week. */
export async function carryPlan(ctx: AppContext, weekKeyIn: string, employeeIdIn?: string | null) {
  requireQsAccess(ctx);
  const weekKey = weekStartKey(weekKeyIn);
  const employeeId = employeeIdIn || ctx.employee?.id;
  if (!employeeId) throw new TaskError("Your login isn't linked to an employee.", 400);
  planScopeCheck(ctx, employeeId);
  const prev = await prisma.qsPlan.findMany({ where: { tenantId: ctx.tenant.id, employeeId, weekStart: dateOf(addDaysKey(weekKey, -7)) }, include: { item: { select: { kind: true, stage: true, closedAt: true } } } });
  const have = await prisma.qsPlan.findMany({ where: { tenantId: ctx.tenant.id, employeeId, weekStart: dateOf(weekKey) }, select: { itemId: true, title: true } });
  const seen = new Set(have.map((h) => h.itemId ?? `t:${h.title}`));
  const todo = prev.filter((p) => !(p.item && p.item.closedAt) && !seen.has(p.itemId ?? `t:${p.title}`));
  if (todo.length)
    await prisma.qsPlan.createMany({ data: todo.map((p) => ({ tenantId: ctx.tenant.id, employeeId, weekStart: dateOf(weekKey), projectId: p.projectId, kind: p.kind, itemId: p.itemId, title: p.title, targetStage: p.targetStage, plannedMinutes: p.plannedMinutes, note: p.note, createdById: ctx.user.id })) });
  return todo.length;
}

/**
 * Each person's plan for the week next to what their timesheet shows: hours
 * logged on each planned item, whether it reached the planned stage, and the
 * hours that went to work that wasn't planned.
 */
export async function planView(ctx: AppContext, opts: { weekKey: string; employeeId?: string | null }, now = new Date()) {
  requireQsAccess(ctx);
  const weekKey = weekStartKey(KEY.test(opts.weekKey) ? opts.weekKey : istDateKey(now));
  const endKey = addDaysKey(weekKey, 6);
  const scope = scopeIds(ctx);
  let people: string[];
  if (opts.employeeId) {
    if (scope && !scope.has(opts.employeeId)) throw new TaskError("You can only see your own and your team's plans.", 403);
    people = [opts.employeeId];
  } else if (scope) people = [...scope];
  else {
    const [a, b] = await Promise.all([
      prisma.qsPlan.findMany({ where: { tenantId: ctx.tenant.id, weekStart: dateOf(weekKey) }, select: { employeeId: true }, distinct: ["employeeId"] }),
      prisma.timesheetEntry.findMany({ where: { tenantId: ctx.tenant.id, workDate: { gte: dateOf(weekKey), lte: dateOf(endKey) }, qsKind: { not: null } }, select: { employeeId: true }, distinct: ["employeeId"] }),
    ]);
    people = [...new Set([...a.map((x) => x.employeeId), ...b.map((x) => x.employeeId), ...(ctx.employee ? [ctx.employee.id] : [])])];
  }
  const [plans, entries, persons] = await Promise.all([
    prisma.qsPlan.findMany({ where: { tenantId: ctx.tenant.id, weekStart: dateOf(weekKey), employeeId: { in: people } }, orderBy: { createdAt: "asc" }, include: { item: { select: { id: true, kind: true, refNo: true, title: true, stage: true, projectId: true } } } }),
    prisma.timesheetEntry.findMany({ where: { tenantId: ctx.tenant.id, employeeId: { in: people }, workDate: { gte: dateOf(weekKey), lte: dateOf(endKey) }, timesheet: { status: { not: "WITHDRAWN" } } }, select: { employeeId: true, minutes: true, qsItemId: true, qsKind: true, projectId: true } }),
    peopleByIds(ctx.tenant.id, people),
  ]);
  const itemIds = plans.map((p) => p.itemId).filter((x): x is string => !!x);
  const reachedEvents = itemIds.length
    ? await prisma.qsItemEvent.findMany({ where: { itemId: { in: itemIds }, at: { gte: new Date(`${weekKey}T00:00:00+05:30`), lt: new Date(`${addDaysKey(endKey, 1)}T00:00:00+05:30`) } }, select: { itemId: true, toStage: true } })
    : [];
  const projects = await prisma.project.findMany({ where: { tenantId: ctx.tenant.id, id: { in: [...new Set(plans.map((p) => p.projectId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const projName = new Map(projects.map((p) => [p.id, p.name]));

  const rows = people
    .map((pid) => {
      const mine = plans.filter((p) => p.employeeId === pid);
      const myEntries = entries.filter((e) => e.employeeId === pid);
      const used = new Set<number>();
      const lines = mine.map((p) => {
        let actual = 0;
        myEntries.forEach((e, i) => {
          const match = p.itemId ? e.qsItemId === p.itemId : !e.qsItemId && e.qsKind === p.kind && (!p.projectId || e.projectId === p.projectId);
          if (match && !used.has(i)) {
            actual += e.minutes;
            used.add(i);
          }
        });
        const kind = p.kind as QsKind;
        let reached: boolean | null = null;
        if (p.item && p.targetStage) {
          const ti = stageIndex(kind, p.targetStage);
          reached = stageIndex(kind, p.item.stage) >= ti || isDoneStage(kind, p.item.stage) || reachedEvents.some((e) => e.itemId === p.itemId && e.toStage === p.targetStage);
        }
        const status: "done" | "behind" | "worked" | "not_started" = reached === true ? "done" : actual === 0 ? "not_started" : reached === false ? "behind" : "worked";
        return {
          id: p.id,
          kind,
          kindLabel: qsKindShort(kind),
          itemId: p.itemId,
          label: p.item ? qsItemLabel(p.item) : (p.title ?? ""),
          project: p.projectId ? (projName.get(p.projectId) ?? "") : "",
          projectId: p.projectId,
          targetStage: p.targetStage,
          targetLabel: p.targetStage ? stageLabel(kind, p.targetStage) : null,
          nowLabel: p.item ? stageLabel(kind, p.item.stage) : null,
          plannedMinutes: p.plannedMinutes,
          actualMinutes: actual,
          reached,
          status,
          note: p.note,
          title: p.title,
        };
      });
      const unplanned = myEntries.reduce((s, e, i) => (used.has(i) ? s : s + e.minutes), 0);
      const plannedTotal = lines.reduce((s, l) => s + (l.plannedMinutes ?? 0), 0);
      const actualPlanned = lines.reduce((s, l) => s + l.actualMinutes, 0);
      const done = lines.filter((l) => l.status === "done").length;
      const editable = pid === ctx.employee?.id || (isSupervisor(ctx) && (!scope || scope.has(pid)));
      return { person: persons.get(pid) ?? { id: pid, name: "", code: "" }, lines, plannedTotal, actualPlanned, unplanned, done, total: lines.length, editable };
    })
    .filter((r) => r.lines.length > 0 || r.unplanned > 0 || r.person.id === ctx.employee?.id)
    .sort((a, b) => (a.person.id === ctx.employee?.id ? -1 : b.person.id === ctx.employee?.id ? 1 : a.person.name.localeCompare(b.person.name)));
  return { weekKey, endKey, rows, supervisor: isSupervisor(ctx) };
}

// ─── Monthly MIS ────────────────────────────────────────────────────────────

const MONTH = /^\d{4}-\d{2}$/;
const monthRange = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  const from = `${m}-01`;
  const to = keyOf(new Date(Date.UTC(y, mo, 0)));
  return { from, to };
};

type MisCell = { count: number; amountPaise: number };
const cell = (): MisCell => ({ count: 0, amountPaise: 0 });
const addCell = (c: MisCell, paise: bigint | number | null) => {
  c.count += 1;
  c.amountPaise += Number(paise ?? 0);
};

/**
 * One month per project: RA bills raised, certified and received; contractor and
 * supplier bills received, certified and paid; work orders issued; what's still
 * open; QS hours; and, for people who may see pay, the staff cost of that time.
 */
export async function misReport(ctx: AppContext, opts: { month: string; projectId?: string | null }, now = new Date()) {
  requireQsAccess(ctx);
  if (!isSupervisor(ctx) && !qsSeesAll(ctx)) throw new TaskError("The monthly MIS is for QS supervisors, the MD and HR Admin.", 403);
  const month = MONTH.test(opts.month) ? opts.month : istDateKey(now).slice(0, 7);
  const { from, to } = monthRange(month);
  const start = new Date(`${from}T00:00:00+05:30`);
  const end = new Date(`${addDaysKey(to, 1)}T00:00:00+05:30`);
  const pf = opts.projectId ? { projectId: opts.projectId } : {};
  const [events, openItems, created, entries, projects, points] = await Promise.all([
    prisma.qsItemEvent.findMany({ where: { tenantId: ctx.tenant.id, at: { gte: start, lt: end }, item: pf }, include: { item: { select: { id: true, projectId: true, kind: true, amountPaise: true, certifiedPaise: true } } } }),
    prisma.qsItem.findMany({ where: { tenantId: ctx.tenant.id, closedAt: null, ...pf }, select: { id: true, projectId: true, kind: true, stage: true, amountPaise: true, certifiedPaise: true, dueDate: true, stageSince: true } }),
    prisma.qsItem.findMany({ where: { tenantId: ctx.tenant.id, createdAt: { gte: start, lt: end }, ...pf }, select: { projectId: true, kind: true, amountPaise: true } }),
    prisma.timesheetEntry.findMany({ where: { tenantId: ctx.tenant.id, workDate: { gte: dateOf(from), lte: dateOf(to) }, qsKind: { not: null }, ...pf, timesheet: { status: { not: "WITHDRAWN" } } }, select: { employeeId: true, workDate: true, minutes: true, projectId: true, qsItem: { select: { projectId: true } } } }),
    prisma.project.findMany({ where: { tenantId: ctx.tenant.id, ...(opts.projectId ? { id: opts.projectId } : {}) }, select: { id: true, code: true, name: true, clientName: true, status: true }, orderBy: { name: "asc" } }),
    prisma.qsActionPoint.findMany({ where: { tenantId: ctx.tenant.id, doneAt: null, item: pf }, select: { dueDate: true, item: { select: { projectId: true } } } }),
  ]);
  const showCost = canSeeCost(ctx);
  const cost = showCost ? await costRates(ctx.tenant.id, entries.map((e) => e.employeeId)) : null;
  const today = istDateKey(now);

  const blank = () => ({
    raRaised: cell(),
    raCertified: cell(),
    raReceived: cell(),
    raOpen: cell(),
    subReceived: cell(),
    subCertified: cell(),
    subPaid: cell(),
    subOpen: cell(),
    woIssued: cell(),
    measurementsRecorded: 0,
    reportsSent: 0,
    meetingsHeld: 0,
    openPoints: 0,
    overduePoints: 0,
    overdueItems: 0,
    minutes: 0,
    costPaise: 0,
  });
  type Row = ReturnType<typeof blank>;
  const byProject = new Map<string, Row>();
  const rowOf = (pid: string) => {
    if (!byProject.has(pid)) byProject.set(pid, blank());
    return byProject.get(pid)!;
  };

  for (const e of events) {
    const r = rowOf(e.item.projectId);
    const k = e.item.kind;
    const t = e.toStage;
    if (e.fromStage === t) continue;
    if (k === "RA_BILL") {
      if (t === "SUBMITTED") addCell(r.raRaised, e.item.amountPaise);
      if (t === "CERTIFIED") addCell(r.raCertified, e.item.certifiedPaise ?? e.item.amountPaise);
      if (t === "PAID") addCell(r.raReceived, e.item.certifiedPaise ?? e.item.amountPaise);
    } else if (k === "SUB_BILL" || k === "SUPPLIER_BILL") {
      if (t === "CERTIFIED" || (k === "SUPPLIER_BILL" && t === "VERIFIED")) addCell(r.subCertified, e.item.certifiedPaise ?? e.item.amountPaise);
      if (t === "PAID") addCell(r.subPaid, e.item.certifiedPaise ?? e.item.amountPaise);
    } else if (k === "WORK_ORDER") {
      if (t === "ISSUED") addCell(r.woIssued, e.item.amountPaise);
    } else if (k === "MEASUREMENT" && t === "RECORDED") r.measurementsRecorded++;
    else if (k === "REPORT" && t === "SUBMITTED") r.reportsSent++;
    else if (k === "MEETING" && t === "HELD") r.meetingsHeld++;
  }
  for (const c of created) if (c.kind === "SUB_BILL" || c.kind === "SUPPLIER_BILL") addCell(rowOf(c.projectId).subReceived, c.amountPaise);
  for (const i of openItems) {
    const r = rowOf(i.projectId);
    if (i.kind === "RA_BILL" && i.stage !== "PREPARING") addCell(r.raOpen, i.certifiedPaise ?? i.amountPaise);
    if ((i.kind === "SUB_BILL" || i.kind === "SUPPLIER_BILL") && i.stage !== "ON_HOLD") addCell(r.subOpen, i.certifiedPaise ?? i.amountPaise);
    if (i.dueDate && keyOf(i.dueDate) < today && i.stage !== "ON_HOLD") r.overdueItems++;
  }
  for (const p of points) {
    const r = rowOf(p.item.projectId);
    r.openPoints++;
    if (p.dueDate && keyOf(p.dueDate) < today) r.overduePoints++;
  }
  for (const e of entries) {
    const pid = e.qsItem?.projectId ?? e.projectId;
    if (!pid) continue;
    const r = rowOf(pid);
    r.minutes += e.minutes;
    if (cost) r.costPaise += e.minutes * cost.rateOn(e.employeeId, keyOf(e.workDate));
  }
  const rows = projects
    .filter((p) => byProject.has(p.id))
    .map((p) => {
      const r = byProject.get(p.id)!;
      return { project: { id: p.id, code: p.code, name: p.name, client: p.clientName }, ...r, costPaise: Math.round(r.costPaise) };
    });
  const total = blank();
  for (const r of rows) {
    for (const k of ["raRaised", "raCertified", "raReceived", "raOpen", "subReceived", "subCertified", "subPaid", "subOpen", "woIssued"] as const) {
      total[k].count += r[k].count;
      total[k].amountPaise += r[k].amountPaise;
    }
    for (const k of ["measurementsRecorded", "reportsSent", "meetingsHeld", "openPoints", "overduePoints", "overdueItems", "minutes", "costPaise"] as const) total[k] += r[k];
  }
  return { month, from, to, rows, total, showCost, costMissing: cost?.missing.length ?? 0, costBasis: cost?.basis ?? null };
}
export type MisReport = Awaited<ReturnType<typeof misReport>>;

// ─── Daily alerts ───────────────────────────────────────────────────────────

/** Runs from this time IST, once a day (each alert is keyed, so a repeat sends nothing new). */
export const QS_ALERTS_AT = "09:30";

/**
 * Bell (and phone) alerts for the QS register, once per item per condition:
 *  - due in the next 2 days, to the owner;
 *  - past its due date, to the owner and the owner's manager;
 *  - stuck at one stage for 15 days or more (7 for a meeting's open actions), to the owner and manager;
 *  - an action point past its date, to the person it's on.
 */
export async function runQsAlerts(tenantId: string, now = new Date()) {
  const today = istDateKey(now);
  const soon = addDaysKey(today, 2);
  const items = await prisma.qsItem.findMany({ where: { tenantId, closedAt: null, NOT: { stage: "ON_HOLD" } }, select: { id: true, kind: true, refNo: true, title: true, stage: true, dueDate: true, stageSince: true, ownerEmployeeId: true, createdById: true, projectId: true }, take: 5000 });
  const owners = [...new Set(items.map((i) => i.ownerEmployeeId).filter((x): x is string => !!x))];
  const mgr = new Map((await prisma.employee.findMany({ where: { tenantId, id: { in: owners } }, select: { id: true, reportingManagerId: true } })).map((e) => [e.id, e.reportingManagerId]));
  type Alert = { key: string; to: string; title: string; body: string; href: string; kind: string };
  const alerts: Alert[] = [];
  for (const i of items) {
    if (!i.ownerEmployeeId) continue;
    const kind = i.kind as QsKind;
    const label = `${qsKindShort(kind)} · ${qsItemLabel(i)}`;
    const href = `/timesheets/qs/${i.id}`;
    const due = i.dueDate ? keyOf(i.dueDate) : null;
    const stage = stageLabel(kind, i.stage);
    if (due && due >= today && due <= soon) alerts.push({ key: `qs-due:${i.id}:${due}`, to: i.ownerEmployeeId, kind: "qs.due_soon", title: `Due ${due === today ? "today" : "soon"}: ${label}`, body: `${stage}. Due ${due}.`, href });
    if (due && due < today) {
      const body = `${stage}. It was due on ${due}.`;
      alerts.push({ key: `qs-overdue:${i.id}:${due}`, to: i.ownerEmployeeId, kind: "qs.overdue", title: `Overdue: ${label}`, body, href });
      const m = mgr.get(i.ownerEmployeeId);
      if (m) alerts.push({ key: `qs-overdue:${i.id}:${due}`, to: m, kind: "qs.overdue", title: `Overdue in your team: ${label}`, body, href });
    }
    const days = stuckDays({ kind, stage: i.stage, stageSince: istDateKey(i.stageSince) }, today);
    if (days !== null && QS_KIND_DEFS[kind] && !QS_KIND_DEFS[kind].itemOptional) {
      const since = istDateKey(i.stageSince);
      const body = `At "${stage}" since ${since}.`;
      alerts.push({ key: `qs-stuck:${i.id}:${i.stage}:${since}`, to: i.ownerEmployeeId, kind: "qs.stuck", title: `Stuck for ${days} days: ${label}`, body, href });
      const m = mgr.get(i.ownerEmployeeId);
      if (m) alerts.push({ key: `qs-stuck:${i.id}:${i.stage}:${since}`, to: m, kind: "qs.stuck", title: `Stuck for ${days} days in your team: ${label}`, body, href });
    }
  }
  const pts = await prisma.qsActionPoint.findMany({ where: { tenantId, doneAt: null, ownerEmployeeId: { not: null }, dueDate: { lt: dateOf(today) } }, select: { id: true, text: true, ownerEmployeeId: true, dueDate: true, itemId: true }, take: 2000 });
  for (const p of pts) alerts.push({ key: `qs-point:${p.id}:${keyOf(p.dueDate!)}`, to: p.ownerEmployeeId!, kind: "qs.point_overdue", title: "An action point on you is past its date", body: `${p.text} (was due ${keyOf(p.dueDate!)})`, href: `/timesheets/qs/${p.itemId}` });

  if (!alerts.length) return { sent: 0 };
  const sent = new Set((await prisma.workNotification.findMany({ where: { tenantId, groupKey: { in: alerts.map((a) => `${a.key}:${a.to}`) } }, select: { groupKey: true } })).map((n) => n.groupKey));
  let count = 0;
  const done = new Set<string>();
  for (const a of alerts) {
    const gk = `${a.key}:${a.to}`;
    if (sent.has(gk) || done.has(gk)) continue;
    done.add(gk);
    const n = await notify({ tenantId, to: a.to, kind: a.kind, title: a.title, body: a.body, href: a.href, mergeKey: a.key }, now);
    if (n) count++;
  }
  return { sent: count };
}

/** After a bill is saved: a plain warning when its work order is now billed past its value. */
export async function overBillingWarning(tenantId: string, itemId: string) {
  const it = await prisma.qsItem.findFirst({ where: { id: itemId, tenantId }, select: { kind: true, workOrderId: true } });
  const woId = it?.kind === "WORK_ORDER" ? itemId : it?.workOrderId;
  if (!woId) return null;
  const b = (await workOrderBilling(tenantId, [woId])).get(woId);
  if (!b?.overBilled || b.valuePaise === null) return null;
  const rs = (p: number) => `₹${Math.round(p / 100).toLocaleString("en-IN")}`;
  return `Bills against this work order now total ${rs(b.billedPaise)}, which is ${rs(b.billedPaise - b.valuePaise)} more than its value of ${rs(b.valuePaise)}. Check the bill or amend the work order.`;
}
