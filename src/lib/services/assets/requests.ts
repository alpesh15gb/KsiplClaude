// "Request an asset" (spec §10.4): an employee asks for something of a category,
// with a reason. It goes through the core approvals (module "assets",
// requestType "ASSET_REQUEST"): step 1 the requester's reporting manager, step 2
// HR (any one HR Admin). Once approved, HR issues an asset from stock, which marks
// the request FULFILLED (see issueAsset).
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { NO_ACCESS, NOT_FOUND, fail, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import {
  ASSET_REQUEST_REASON_LABEL,
  AssetRequestBodySchema,
  type AssetRequestBody,
  type AssetRequestReasonKey,
  type AssetRequestStatusKey,
  type AssetRequestView,
} from "@/shared/assets";
import { canManageAssets, dateKey, fmtDate, fromKey, people, todayIST, unknownPerson, type Db } from "./common";

export const ASSET_REQUEST_TYPE = "ASSET_REQUEST";

type ChainStep = { order: number; employeeId: string; as: "MANAGER" | "HR_ADMIN" };

/** Manager first, then every HR Admin (any one decides). Never the requester. */
export async function requestChain(tenantId: string, requesterId: string, db: Db = prisma): Promise<ChainStep[]> {
  const me = await db.employee.findFirst({ where: { id: requesterId, tenantId }, select: { reportingManagerId: true } });
  const steps: ChainStep[] = [];
  if (me?.reportingManagerId && me.reportingManagerId !== requesterId) {
    const m = await db.employee.findFirst({ where: { id: me.reportingManagerId, tenantId, status: { in: ["ACTIVE", "ON_NOTICE", "INVITED"] } }, select: { id: true } });
    if (m) steps.push({ order: 1, employeeId: m.id, as: "MANAGER" });
  }
  const hr = await db.userRole.findMany({
    where: { tenantId, role: "HR_ADMIN", revokedAt: null, user: { isActive: true, employeeId: { not: null }, employee: { status: { not: "EXITED" } } } },
    select: { user: { select: { employeeId: true } } },
  });
  let hrIds = [...new Set(hr.map((r) => r.user.employeeId!))].filter((id) => id !== requesterId);
  const mgr = steps[0]?.employeeId;
  // The manager who is also HR shouldn't decide twice, unless they are the only HR Admin.
  if (mgr && hrIds.includes(mgr)) hrIds = hrIds.length > 1 ? hrIds.filter((id) => id !== mgr) : [];
  const order = steps.length + 1;
  for (const id of hrIds) steps.push({ order, employeeId: id, as: "HR_ADMIN" });
  return steps;
}

type RequestRow = Prisma.AssetRequestGetPayload<{ include: { category: true } }>;

async function toViews(tenantId: string, rows: RequestRow[], db: Db = prisma): Promise<AssetRequestView[]> {
  const apprIds = rows.map((r) => r.approvalRequestId).filter((x): x is string => !!x);
  const apprs = apprIds.length ? await db.approvalRequest.findMany({ where: { tenantId, id: { in: apprIds } }, include: { steps: { orderBy: [{ order: "asc" }, { id: "asc" }] } } }) : [];
  const assets = await db.asset.findMany({ where: { tenantId, id: { in: rows.map((r) => r.fulfilledAssetId).filter((x): x is string => !!x) } }, select: { id: true, tag: true, name: true } });
  const who = await people(tenantId, [...rows.map((r) => r.employeeId), ...apprs.flatMap((a) => a.steps.map((s) => s.approverEmployeeId))], db);
  const apprBy = new Map(apprs.map((a) => [a.id, a]));
  const assetBy = new Map(assets.map((a) => [a.id, a]));
  return rows.map((r) => {
    const a = r.approvalRequestId ? apprBy.get(r.approvalRequestId) : undefined;
    const steps = (a?.steps ?? []).filter((s) => s.status !== "SKIPPED" || s.order < (a?.currentStepOrder ?? 1));
    const maxOrder = Math.max(0, ...(a?.steps ?? []).map((s) => s.order));
    let waitingOn: string | null = null;
    if (r.status === "PENDING" && a) {
      const names = a.steps.filter((s) => s.order === a.currentStepOrder && s.status === "WAITING").map((s) => who.get(s.approverEmployeeId)?.name ?? "an approver");
      const label = names.length > 2 ? `${names[0]} or another HR Admin` : names.join(" or ");
      waitingOn = `Step ${a.currentStepOrder} of ${maxOrder}: ${label}`;
    } else if (r.status === "APPROVED") waitingOn = "HR, to issue it from stock";
    const f = r.fulfilledAssetId ? assetBy.get(r.fulfilledAssetId) : undefined;
    return {
      id: r.id,
      employee: who.get(r.employeeId) ?? unknownPerson(r.employeeId),
      category: { id: r.category.id, name: r.category.name, icon: r.category.icon },
      reasonKind: (r.reasonKind in ASSET_REQUEST_REASON_LABEL ? r.reasonKind : "OTHER") as AssetRequestReasonKey,
      reason: r.reason,
      neededBy: dateKey(r.neededBy),
      status: r.status as AssetRequestStatusKey,
      createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionComment: r.decisionComment,
      waitingOn,
      steps: steps.map((s) => ({ order: s.order, name: who.get(s.approverEmployeeId)?.name ?? "Someone who has left", status: s.status, decidedAt: s.decidedAt?.toISOString() ?? null, comment: s.comment })),
      fulfilledAsset: f ? { id: f.id, tag: f.tag, name: f.name } : null,
      fulfilledAt: r.fulfilledAt?.toISOString() ?? null,
    };
  });
}

// ─── Ask ───────────────────────────────────────────────────────────────────

export type CreatedRequest = { id: string; status: AssetRequestStatusKey; approvalRequestId: string | null };

export async function createAssetRequest(ctx: AppContext, input: AssetRequestBody): Promise<Result<CreatedRequest>> {
  if (!can(ctx.roles, "assets.self")) return fail(403, NO_ACCESS);
  const me = ctx.actor.employeeId;
  if (!me) return fail(403, "Your login isn't linked to an employee record, so you can't ask for an asset. Ask HR.");
  const p = parse(AssetRequestBodySchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  if (d.neededBy && d.neededBy < todayIST()) return fail(400, "The 'needed by' date can't be in the past.", { neededBy: ["Pick today or a later date."] });
  const cat = await prisma.assetCategory.findFirst({ where: { id: d.categoryId, tenantId: T, isActive: true } });
  if (!cat || !cat.requestable) return fail(400, "Pick one of the listed asset types.", { categoryId: ["Pick one of the listed asset types."] });
  const open = await prisma.assetRequest.findFirst({ where: { tenantId: T, employeeId: me, categoryId: cat.id, status: { in: ["PENDING", "APPROVED"] } } });
  if (open) return fail(409, `You already asked for a ${cat.name.toLowerCase()} on ${fmtDate(open.createdAt)}. It's ${open.status === "PENDING" ? "waiting for approval" : "approved and waiting for HR to issue it"}.`);

  const [held, inStock, chain] = await Promise.all([
    prisma.assetAssignment.count({ where: { tenantId: T, employeeId: me, returnedAt: null, asset: { categoryId: cat.id } } }),
    prisma.asset.count({ where: { tenantId: T, categoryId: cat.id, status: "IN_STOCK" } }),
    requestChain(T, me),
  ]);
  const reasonText = `${ASSET_REQUEST_REASON_LABEL[d.reasonKind]}: ${d.reason}`;
  const auto = chain.length === 0;

  const created = await prisma.$transaction(async (tx) => {
    const req = await tx.assetRequest.create({
      data: {
        tenantId: T, employeeId: me, categoryId: cat.id, reasonKind: d.reasonKind, reason: d.reason, neededBy: d.neededBy ? fromKey(d.neededBy) : null,
        status: auto ? "APPROVED" : "PENDING", decidedAt: auto ? new Date() : null, decisionComment: auto ? "No approver above you, so this went straight to HR." : null,
      },
    });
    if (auto) return { req, approvalId: null as string | null };
    const appr = await tx.approvalRequest.create({
      data: {
        tenantId: T, module: "assets", requestType: ASSET_REQUEST_TYPE, entityType: "AssetRequest", entityId: req.id, requesterEmployeeId: me,
        chainSnapshot: { steps: chain } as unknown as Prisma.InputJsonValue,
        summary: {
          title: `${cat.name} request`,
          when: d.neededBy ? `Needed by ${fmtDate(d.neededBy)}` : "No date given",
          where: [held ? `Already holds ${held} in this category` : "Holds none in this category", `${inStock} in stock`].join(" · "),
          reason: reasonText,
          categoryId: cat.id,
        },
      },
    });
    await tx.approvalStep.createMany({ data: chain.map((c) => ({ tenantId: T, requestId: appr.id, order: c.order, approverEmployeeId: c.employeeId, source: "RULE" as const })) });
    await tx.assetRequest.update({ where: { id: req.id }, data: { approvalRequestId: appr.id } });
    return { req, approvalId: appr.id };
  });
  await writeAudit(ctx, "assets.request", "AssetRequest", created.req.id, {
    after: { categoryId: cat.id, reasonKind: d.reasonKind, neededBy: d.neededBy ?? null, approvalRequestId: created.approvalId, chain: chain.map((c) => c.employeeId) },
    reason: d.reason,
  });
  const firstNames = (await people(T, chain.filter((c) => c.order === 1).map((c) => c.employeeId))).values();
  const first = [...firstNames].map((x) => x.name.split(" ")[0]);
  const message = auto ? "Request sent to HR to issue." : `Sent to ${first.length > 2 ? "HR" : first.join(" or ")} for approval.`;
  return ok({ id: created.req.id, status: created.req.status as AssetRequestStatusKey, approvalRequestId: created.approvalId }, message);
}

export async function withdrawAssetRequest(ctx: AppContext, id: string): Promise<Result<{ id: string }>> {
  const T = ctx.tenant.id;
  const me = ctx.actor.employeeId;
  const r = await prisma.assetRequest.findFirst({ where: { id, tenantId: T } });
  if (!r) return fail(404, NOT_FOUND);
  if (r.employeeId !== me) return fail(403, "You can only withdraw your own requests.");
  if (r.status !== "PENDING" && r.status !== "APPROVED") return fail(409, "This request is already closed.");
  const now = new Date();
  const done = await prisma.$transaction(async (tx) => {
    const res = await tx.assetRequest.updateMany({ where: { id, tenantId: T, status: { in: ["PENDING", "APPROVED"] } }, data: { status: "WITHDRAWN", decidedAt: r.decidedAt ?? now } });
    if (res.count !== 1) return false;
    if (r.approvalRequestId) {
      await tx.approvalRequest.updateMany({ where: { id: r.approvalRequestId, tenantId: T, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: now } });
      await tx.approvalStep.updateMany({ where: { requestId: r.approvalRequestId, tenantId: T, status: "WAITING" }, data: { status: "SKIPPED", decidedAt: now } });
    }
    return true;
  });
  if (!done) return fail(409, "This request was decided just now. Refresh to see the latest.");
  await writeAudit(ctx, "assets.request.withdraw", "AssetRequest", id, { before: { status: r.status }, after: { status: "WITHDRAWN" } });
  return ok({ id }, "Request withdrawn.");
}

/** HR closes an approved request without issuing (e.g. bought outside, no longer needed). */
export async function closeAssetRequest(ctx: AppContext, id: string, reason: string): Promise<Result<{ id: string }>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const why = (reason ?? "").trim();
  if (why.length < 3) return fail(400, "Say why you're closing it (they'll see this).", { reason: ["Say why you're closing it."] });
  const T = ctx.tenant.id;
  const r = await prisma.assetRequest.findFirst({ where: { id, tenantId: T } });
  if (!r) return fail(404, NOT_FOUND);
  const res = await prisma.assetRequest.updateMany({ where: { id, tenantId: T, status: "APPROVED" }, data: { status: "REJECTED", decisionComment: why.slice(0, 500) } });
  if (res.count !== 1) return fail(409, "Only approved requests waiting for an asset can be closed.");
  await writeAudit(ctx, "assets.request.close", "AssetRequest", id, { before: { status: r.status }, after: { status: "REJECTED" }, reason: why });
  return ok({ id }, "Request closed.");
}

// ─── Read ──────────────────────────────────────────────────────────────────

export async function myAssetRequests(ctx: AppContext, opts: { take?: number } = {}): Promise<Result<AssetRequestView[]>> {
  const me = ctx.actor.employeeId;
  if (!me) return ok([]);
  const rows = await prisma.assetRequest.findMany({ where: { tenantId: ctx.tenant.id, employeeId: me }, include: { category: true }, orderBy: { createdAt: "desc" }, take: Math.min(opts.take ?? 20, 100) });
  return ok(await toViews(ctx.tenant.id, rows));
}

export type RequestQueue = { ready: AssetRequestView[]; pending: AssetRequestView[]; recent: AssetRequestView[] };

/** HR: approved requests to fulfil, those still in approval, and recently closed ones. */
export async function assetRequestQueue(ctx: AppContext): Promise<Result<RequestQueue>> {
  if (!canManageAssets(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const [ready, pending, recent] = await Promise.all([
    prisma.assetRequest.findMany({ where: { tenantId: T, status: "APPROVED" }, include: { category: true }, orderBy: [{ neededBy: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 200 }),
    prisma.assetRequest.findMany({ where: { tenantId: T, status: "PENDING" }, include: { category: true }, orderBy: { createdAt: "asc" }, take: 200 }),
    prisma.assetRequest.findMany({ where: { tenantId: T, status: { in: ["FULFILLED", "REJECTED", "WITHDRAWN"] } }, include: { category: true }, orderBy: { updatedAt: "desc" }, take: 20 }),
  ]);
  const all = await toViews(T, [...ready, ...pending, ...recent]);
  const by = new Map(all.map((v) => [v.id, v]));
  return ok({ ready: ready.map((r) => by.get(r.id)!), pending: pending.map((r) => by.get(r.id)!), recent: recent.map((r) => by.get(r.id)!) });
}

export async function getAssetRequest(ctx: AppContext, id: string): Promise<Result<AssetRequestView>> {
  const T = ctx.tenant.id;
  const r = await prisma.assetRequest.findFirst({ where: { id, tenantId: T }, include: { category: true } });
  if (!r) return fail(404, NOT_FOUND);
  if (!canManageAssets(ctx) && r.employeeId !== ctx.actor.employeeId) return fail(403, NO_ACCESS);
  const [v] = await toViews(T, [r]);
  return ok(v);
}

/** Counts for the tab badges. */
export async function requestCounts(ctx: AppContext): Promise<{ ready: number; pending: number }> {
  if (!canManageAssets(ctx)) return { ready: 0, pending: 0 };
  const T = ctx.tenant.id;
  const [ready, pending] = await Promise.all([
    prisma.assetRequest.count({ where: { tenantId: T, status: "APPROVED" } }),
    prisma.assetRequest.count({ where: { tenantId: T, status: "PENDING" } }),
  ]);
  return { ready, pending };
}
