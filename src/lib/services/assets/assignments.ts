// Issue an asset to an employee, take it back, and the other status changes
// (repair, lost, found, retire). Plus what a person holds and their history.
//
// Rules (spec §10.2, §10.7):
//  - One holder at a time: only an IN_STOCK asset can be issued. The asset row is
//    locked (SELECT … FOR UPDATE) for the whole change, so two HR people issuing the
//    same laptop at once can't both succeed.
//  - Taking back closes the open assignment (returnedAt, condition on return, note);
//    the asset goes to IN_STOCK, or IN_REPAIR when it comes back "Not working".
//  - Assignments are never deleted: they are the per-asset and per-employee history.
//  - Retired assets are read-only. An issued asset must be taken back before it is
//    retired or sent for repair; it can be reported lost while issued.
import "server-only";
import { z } from "zod";
import type { AssetCondition, AssetStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { NO_ACCESS, NOT_FOUND, fail, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import { ASSET_CONDITIONS, ASSET_STATUS_LABEL, type AssetAssignmentView, type AssetPerson, type HeldAsset } from "@/shared/assets";
import { canManageAssets, canSeeEmployeeAssets, canSeeTeamAssets, dateKey, fromKey, people, todayIST, unknownPerson, type Db } from "./common";
import { assignmentViews } from "./register";

class Stop extends Error {
  constructor(
    public status: 400 | 404 | 409,
    message: string,
    public fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
  }
}

async function lockAsset(tx: Db, tenantId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "Asset" WHERE id = ${id} AND "tenantId" = ${tenantId} FOR UPDATE`;
  const a = await tx.asset.findFirst({ where: { id, tenantId } });
  if (!a) throw new Stop(404, NOT_FOUND);
  return a;
}

const optNote = z.preprocess((v) => (typeof v === "string" ? v.trim() || null : (v ?? null)), z.string().max(500, "Keep the note under 500 characters.").nullable());
const optKey = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() || null : (v ?? null)),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-24.").nullable(),
);
const optId = z.preprocess((v) => (typeof v === "string" ? v.trim() || null : (v ?? null)), z.string().max(40).nullable());

// ─── Issue ─────────────────────────────────────────────────────────────────

const issueSchema = z.object({
  employeeId: z.string({ error: "Pick who gets it." }).trim().min(1, "Pick who gets it.").max(40),
  condition: z.enum(ASSET_CONDITIONS).optional(),
  note: optNote,
  expectedReturn: optKey,
  requestId: optId,
});
export type IssueInput = Partial<z.input<typeof issueSchema>>;

function notIssuableMessage(status: AssetStatus, holder: string | null): string {
  switch (status) {
    case "ISSUED":
      return `This asset is already issued to ${holder ?? "someone"}. Take it back first.`;
    case "IN_REPAIR":
      return "This asset is in repair. Mark it back from repair before issuing it.";
    case "LOST":
      return "This asset is marked lost. Mark it found before issuing it.";
    case "RETIRED":
      return "This asset is retired and can't be issued.";
    default:
      return `This asset is ${ASSET_STATUS_LABEL[status].toLowerCase()} and can't be issued.`;
  }
}

export async function issueAsset(ctx: AppContext, assetId: string, input: IssueInput): Promise<Result<{ assignmentId: string }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const p = parse(issueSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  const emp = await prisma.employee.findFirst({ where: { id: d.employeeId, tenantId: T }, select: { id: true, fullName: true, status: true } });
  if (!emp) return fail(400, "Pick who gets it from the list.", { employeeId: ["Pick someone from the list."] });
  if (emp.status === "EXITED") return fail(409, `${emp.fullName} has left, so assets can't be issued to them.`);
  if (d.expectedReturn && d.expectedReturn < todayIST()) return fail(400, "The expected return date can't be in the past.", { expectedReturn: ["Pick today or a later date."] });
  try {
    const out = await prisma.$transaction(async (tx) => {
      const a = await lockAsset(tx, T, assetId);
      if (a.status !== "IN_STOCK") {
        const holder = a.holderEmployeeId ? (await people(T, [a.holderEmployeeId], tx)).get(a.holderEmployeeId)?.name ?? null : null;
        throw new Stop(409, notIssuableMessage(a.status, holder));
      }
      const open = await tx.assetAssignment.count({ where: { tenantId: T, assetId, returnedAt: null } });
      if (open) throw new Stop(409, "This asset still has an open issue record. Take it back first.");
      if (d.requestId) {
        const r = await tx.assetRequest.findFirst({ where: { id: d.requestId, tenantId: T } });
        if (!r) throw new Stop(404, "We couldn't find that request. Refresh and try again.");
        if (r.status !== "APPROVED") throw new Stop(409, r.status === "FULFILLED" ? "That request was already fulfilled." : "That request isn't approved yet, so it can't be fulfilled.");
        if (r.employeeId !== emp.id) throw new Stop(400, "That request is for someone else.");
        if (r.categoryId !== a.categoryId) throw new Stop(400, "This asset isn't in the category that was asked for. Pick another asset.");
      }
      const condition = (d.condition ?? a.condition) as AssetCondition;
      const asg = await tx.assetAssignment.create({
        data: {
          tenantId: T, assetId, employeeId: emp.id, issuedByUserId: ctx.user.id, conditionAtIssue: condition, issueNote: d.note,
          expectedReturn: d.expectedReturn ? fromKey(d.expectedReturn) : null, requestId: d.requestId,
        },
      });
      const moved = await tx.asset.updateMany({ where: { id: assetId, tenantId: T, status: "IN_STOCK" }, data: { status: "ISSUED", holderEmployeeId: emp.id, condition } });
      if (moved.count !== 1) throw new Stop(409, "Someone else changed this asset just now. Refresh and try again.");
      await tx.assetEvent.create({
        data: { tenantId: T, assetId, type: "ISSUED", byUserId: ctx.user.id, employeeId: emp.id, note: d.note, details: { assignmentId: asg.id, condition, requestId: d.requestId, expectedReturn: d.expectedReturn } },
      });
      if (d.requestId) {
        const done = await tx.assetRequest.updateMany({
          where: { id: d.requestId, tenantId: T, status: "APPROVED" },
          data: { status: "FULFILLED", fulfilledAssetId: assetId, fulfilledAt: new Date(), fulfilledByUserId: ctx.user.id },
        });
        if (done.count !== 1) throw new Stop(409, "That request was already fulfilled.");
      }
      return { asg, a, condition };
    });
    await writeAudit(ctx, "assets.issue", "Asset", assetId, {
      before: { status: out.a.status, holderEmployeeId: null },
      after: { status: "ISSUED", holderEmployeeId: emp.id, condition: out.condition, assignmentId: out.asg.id, requestId: d.requestId },
      reason: d.note ?? undefined,
    });
    return ok({ assignmentId: out.asg.id }, `${out.a.tag} issued to ${emp.fullName}.`);
  } catch (e) {
    if (e instanceof Stop) return fail(e.status, e.message, e.fieldErrors);
    throw e;
  }
}

// ─── Take back ─────────────────────────────────────────────────────────────

const returnSchema = z.object({
  condition: z.enum(ASSET_CONDITIONS, { error: "Pick the condition it came back in." }),
  note: optNote,
  branchId: optId,
});
export type ReturnInput = Partial<z.input<typeof returnSchema>>;

export async function returnAsset(ctx: AppContext, assetId: string, input: ReturnInput): Promise<Result<{ assignmentId: string; status: AssetStatus }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const p = parse(returnSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  if (d.branchId && !(await prisma.branch.findFirst({ where: { id: d.branchId, tenantId: T }, select: { id: true } })))
    return fail(400, "Pick a branch from the list.", { branchId: ["Pick a branch from the list."] });
  try {
    const out = await prisma.$transaction(async (tx) => {
      const a = await lockAsset(tx, T, assetId);
      if (a.status !== "ISSUED") throw new Stop(409, `This asset isn't issued to anyone (it's ${ASSET_STATUS_LABEL[a.status].toLowerCase()}), so there's nothing to take back.`);
      const open = await tx.assetAssignment.findFirst({ where: { tenantId: T, assetId, returnedAt: null }, orderBy: { issuedAt: "desc" } });
      if (!open) throw new Stop(409, "We couldn't find who holds this asset. Refresh and try again.");
      const now = new Date();
      await tx.assetAssignment.update({
        where: { id: open.id },
        data: { returnedAt: now, returnedByUserId: ctx.user.id, conditionAtReturn: d.condition, returnNote: d.note },
      });
      const status: AssetStatus = d.condition === "NOT_WORKING" ? "IN_REPAIR" : "IN_STOCK";
      await tx.asset.update({ where: { id: assetId }, data: { status, holderEmployeeId: null, condition: d.condition, ...(d.branchId ? { branchId: d.branchId } : {}) } });
      await tx.assetEvent.create({
        data: { tenantId: T, assetId, type: "RETURNED", at: now, byUserId: ctx.user.id, employeeId: open.employeeId, note: d.note, details: { assignmentId: open.id, condition: d.condition, conditionAtIssue: open.conditionAtIssue } },
      });
      if (status === "IN_REPAIR") {
        await tx.assetEvent.create({ data: { tenantId: T, assetId, type: "SENT_TO_REPAIR", at: new Date(now.getTime() + 1), byUserId: ctx.user.id, note: "Came back not working" } });
      }
      return { a, open, status };
    });
    const who = (await people(T, [out.open.employeeId])).get(out.open.employeeId)?.name ?? "them";
    await writeAudit(ctx, "assets.return", "Asset", assetId, {
      before: { status: "ISSUED", holderEmployeeId: out.open.employeeId, condition: out.open.conditionAtIssue },
      after: { status: out.status, holderEmployeeId: null, condition: d.condition, assignmentId: out.open.id },
      reason: d.note ?? undefined,
    });
    const worse = ASSET_CONDITIONS.indexOf(d.condition) > ASSET_CONDITIONS.indexOf(out.open.conditionAtIssue);
    const msg = out.status === "IN_REPAIR" ? `${out.a.tag} taken back from ${who} and moved to repair.` : `${out.a.tag} taken back from ${who}${worse ? " in worse condition than issued" : ""}.`;
    return ok({ assignmentId: out.open.id, status: out.status }, msg);
  } catch (e) {
    if (e instanceof Stop) return fail(e.status, e.message, e.fieldErrors);
    throw e;
  }
}

// ─── Other status changes ──────────────────────────────────────────────────

export const STATUS_ACTIONS = ["repair", "repaired", "lost", "found", "retire"] as const;
export type StatusAction = (typeof STATUS_ACTIONS)[number];

const actionSchema = z.object({
  action: z.enum(STATUS_ACTIONS),
  note: optNote,
  condition: z.enum(ASSET_CONDITIONS).optional(),
});
export type StatusActionInput = Partial<z.input<typeof actionSchema>>;

const ACTION_RULES: Record<StatusAction, { from: AssetStatus[]; to: AssetStatus; event: Prisma.AssetEventCreateInput["type"]; done: string; noteRequired?: string }> = {
  repair: { from: ["IN_STOCK"], to: "IN_REPAIR", event: "SENT_TO_REPAIR", done: "sent for repair" },
  repaired: { from: ["IN_REPAIR"], to: "IN_STOCK", event: "BACK_FROM_REPAIR", done: "back in stock" },
  lost: { from: ["IN_STOCK", "ISSUED", "IN_REPAIR"], to: "LOST", event: "MARKED_LOST", done: "marked lost", noteRequired: "Say what happened (a few words)." },
  found: { from: ["LOST"], to: "IN_STOCK", event: "FOUND", done: "back in stock" },
  retire: { from: ["IN_STOCK", "IN_REPAIR", "LOST"], to: "RETIRED", event: "RETIRED", done: "retired", noteRequired: "Say why it's retired (sold, scrapped, written off…)." },
};

function blockedMessage(action: StatusAction, status: AssetStatus): string {
  if (status === "RETIRED") return "This asset is retired and can't be changed.";
  if (status === "ISSUED" && (action === "retire" || action === "repair")) return "This asset is issued. Take it back first.";
  return `This can't be done while the asset is ${ASSET_STATUS_LABEL[status].toLowerCase()}.`;
}

export async function changeAssetStatus(ctx: AppContext, assetId: string, input: StatusActionInput): Promise<Result<{ status: AssetStatus }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const p = parse(actionSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const rule = ACTION_RULES[d.action];
  if (rule.noteRequired && (!d.note || d.note.length < 3)) return fail(400, rule.noteRequired, { note: [rule.noteRequired] });
  const T = ctx.tenant.id;
  try {
    const out = await prisma.$transaction(async (tx) => {
      const a = await lockAsset(tx, T, assetId);
      if (!rule.from.includes(a.status)) throw new Stop(409, blockedMessage(d.action, a.status));
      const now = new Date();
      let holder: string | null = null;
      if (a.status === "ISSUED") {
        // Lost while issued: the holder's stretch ends here.
        const open = await tx.assetAssignment.findFirst({ where: { tenantId: T, assetId, returnedAt: null } });
        if (open) {
          holder = open.employeeId;
          await tx.assetAssignment.update({ where: { id: open.id }, data: { returnedAt: now, returnedByUserId: ctx.user.id, returnNote: `Reported lost${d.note ? `: ${d.note}` : ""}` } });
        }
      }
      await tx.asset.update({
        where: { id: assetId },
        data: {
          status: rule.to,
          holderEmployeeId: null,
          ...(d.condition ? { condition: d.condition } : {}),
          ...(rule.to === "RETIRED" ? { retiredAt: now, retiredReason: d.note } : {}),
        },
      });
      await tx.assetEvent.create({ data: { tenantId: T, assetId, type: rule.event, at: now, byUserId: ctx.user.id, employeeId: holder, note: d.note, details: { from: a.status, to: rule.to, condition: d.condition ?? null } } });
      return { a, holder };
    });
    await writeAudit(ctx, `assets.${d.action}`, "Asset", assetId, {
      before: { status: out.a.status, holderEmployeeId: out.a.holderEmployeeId },
      after: { status: rule.to, holderEmployeeId: null, condition: d.condition ?? out.a.condition },
      reason: d.note ?? undefined,
    });
    return ok({ status: rule.to }, `${out.a.tag} ${rule.done}.`);
  } catch (e) {
    if (e instanceof Stop) return fail(e.status, e.message, e.fieldErrors);
    throw e;
  }
}

// ─── Who holds what ────────────────────────────────────────────────────────

async function heldRows(tenantId: string, employeeIds: string[], db: Db = prisma) {
  if (!employeeIds.length) return [];
  return db.assetAssignment.findMany({
    where: { tenantId, employeeId: { in: employeeIds }, returnedAt: null },
    include: { asset: { include: { category: true } } },
    orderBy: { issuedAt: "desc" },
  });
}

function toHeld(r: Awaited<ReturnType<typeof heldRows>>[number]): HeldAsset {
  const mm = [r.asset.make, r.asset.model].filter(Boolean).join(" ");
  return {
    assignmentId: r.id,
    assetId: r.asset.id,
    tag: r.asset.tag,
    name: r.asset.name,
    category: { id: r.asset.category.id, name: r.asset.category.name, icon: r.asset.category.icon },
    serialNumber: r.asset.serialNumber,
    makeModel: mm || null,
    issuedAt: r.issuedAt.toISOString(),
    conditionAtIssue: r.conditionAtIssue,
    expectedReturn: dateKey(r.expectedReturn),
    issueNote: r.issueNote,
  };
}

/**
 * Assets an employee holds right now. For other modules too (e.g. the employee
 * profile, the exit checklist): HR and the MD for anyone, the person themself,
 * and their supervisor for their team.
 */
export async function assetsHeldBy(ctx: AppContext, employeeId: string): Promise<Result<HeldAsset[]>> {
  if (!canSeeEmployeeAssets(ctx, employeeId)) return fail(403, NO_ACCESS);
  const rows = await heldRows(ctx.tenant.id, [employeeId]);
  return ok(rows.map(toHeld));
}

export type EmployeeAssetHistory = { employee: AssetPerson; held: HeldAsset[]; history: AssetAssignmentView[] };

/** Everything a person has held: open and returned, newest first. */
export async function employeeAssetHistory(ctx: AppContext, employeeId: string): Promise<Result<EmployeeAssetHistory>> {
  if (!canSeeEmployeeAssets(ctx, employeeId)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const emp = (await people(T, [employeeId])).get(employeeId);
  if (!emp) return fail(404, NOT_FOUND);
  const rows = await prisma.assetAssignment.findMany({
    where: { tenantId: T, employeeId },
    include: { asset: { include: { category: true } } },
    orderBy: { issuedAt: "desc" },
    take: 500,
  });
  return ok({ employee: emp, held: rows.filter((r) => !r.returnedAt).map(toHeld), history: await assignmentViews(T, rows) });
}

export type TeamHolding = { person: AssetPerson & { direct: boolean }; assets: HeldAsset[] };

/** What a supervisor's team holds. scope "direct" = direct reports, "all" = everyone below. */
export async function teamHoldings(ctx: AppContext, opts: { scope?: "direct" | "all" } = {}): Promise<Result<{ people: TeamHolding[]; scope: "direct" | "all"; canSwitch: boolean }>> {
  if (!canSeeTeamAssets(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const direct = ctx.actor.directIds ?? ctx.actor.teamIds;
  const canSwitch = ctx.actor.teamIds.size > direct.size;
  const scope = opts.scope === "all" && canSwitch ? "all" : "direct";
  const ids = [...(scope === "all" ? ctx.actor.teamIds : direct)];
  const [rows, who] = await Promise.all([heldRows(T, ids), people(T, ids)]);
  const out: TeamHolding[] = ids
    .map((id) => ({ person: { ...(who.get(id) ?? unknownPerson(id)), direct: direct.has(id) }, assets: rows.filter((r) => r.employeeId === id).map(toHeld) }))
    .sort((a, b) => b.assets.length - a.assets.length || a.person.name.localeCompare(b.person.name));
  return ok({ people: out, scope, canSwitch });
}

/** In-stock assets of a category (HR's pick list when issuing or fulfilling a request). */
export async function inStockFor(ctx: AppContext, categoryId?: string | null): Promise<Result<{ id: string; tag: string; name: string; categoryId: string; condition: AssetCondition; branchName: string | null }[]>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const rows = await prisma.asset.findMany({
    where: { tenantId: T, status: "IN_STOCK", ...(categoryId ? { categoryId } : {}) },
    select: { id: true, tag: true, name: true, categoryId: true, condition: true, branchId: true },
    orderBy: { tag: "asc" },
    take: 300,
  });
  const branches = await prisma.branch.findMany({ where: { tenantId: T, id: { in: [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
  const bn = new Map(branches.map((b) => [b.id, b.name]));
  return ok(rows.map((r) => ({ id: r.id, tag: r.tag, name: r.name, categoryId: r.categoryId, condition: r.condition, branchName: r.branchId ? (bn.get(r.branchId) ?? null) : null })));
}

/** Active employees matching a name or code, for the "issue to" picker (20 at most). */
export async function searchIssuees(ctx: AppContext, q: string): Promise<Result<{ id: string; name: string; code: string; designation: string | null; holds: number }[]>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const term = (q ?? "").trim().slice(0, 60);
  const rows = await prisma.employee.findMany({
    where: {
      tenantId: T,
      status: { in: ["ACTIVE", "ON_NOTICE", "INVITED"] },
      ...(term ? { OR: [{ fullName: { contains: term, mode: "insensitive" as const } }, { code: { contains: term, mode: "insensitive" as const } }] } : {}),
    },
    select: { id: true, fullName: true, code: true, designation: { select: { name: true } } },
    orderBy: { fullName: "asc" },
    take: 20,
  });
  const counts = rows.length
    ? await prisma.assetAssignment.groupBy({ by: ["employeeId"], where: { tenantId: T, returnedAt: null, employeeId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
    : [];
  const n = new Map(counts.map((c) => [c.employeeId, c._count._all]));
  return ok(rows.map((r) => ({ id: r.id, name: r.fullName, code: r.code, designation: r.designation?.name ?? null, holds: n.get(r.id) ?? 0 })));
}
