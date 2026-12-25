// Approvals inbox (spec §3.9, ui-guide §8): one list of requests waiting for
// the signed-in person, decided from the card. Functions take `(ctx, input)`,
// scope every query to ctx.tenant.id, write an audit entry on every change and
// return a plain Result so server actions and the JSON API share them.
//
// Decision rules for steps that share an order (parallel approvers):
//   ANY_ONE: the first decision by any approver at that order decides it;
//            the other waiting steps at that order become SKIPPED.
//   BOTH:    everyone at that order must approve; any rejection rejects.
// Phone punches outside the assigned locations follow Tenant.outsidePunchApproval;
// other request types treat parallel approvers as ANY_ONE.
import "server-only";
import { APPROVAL_HOOKS } from "@/lib/approvals/hooks";
import { z } from "zod";
import { Prisma, type ApprovalStatus, type ApprovalStepStatus, type OutsidePunchApproval } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { fail, ok, parse, type Result } from "./org-common";

export const APPROVAL_TABS = ["waiting", "done", "all"] as const;
export type ApprovalTab = (typeof APPROVAL_TABS)[number];
export const APPROVALS_PAGE_SIZE = 25;

const TYPE_LABEL: Record<string, string> = {
  MOBILE_PUNCH_OUTSIDE: "Phone punch outside assigned locations",
};

export const typeLabel = (t: string) => TYPE_LABEL[t] ?? t.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export type ApprovalStepView = {
  id: string;
  order: number;
  approverId: string;
  approverName: string;
  status: ApprovalStepStatus;
  decidedAt: string | null;
  comment: string | null;
  actedByName: string | null;
  isMe: boolean;
};

export type PunchLocationView = {
  lat: number;
  lng: number;
  accuracyM: number | null;
  mockLocation: boolean;
  /** Closest location the person may punch from (assigned, else their branch's fences). */
  nearest: { name: string; distanceM: number; radiusM: number } | null;
  /** Selfie taken with the punch (web route checks who may see it). */
  selfieUrl: string | null;
};

export type ApprovalCard = {
  id: string;
  module: string;
  requestType: string;
  typeLabel: string;
  status: ApprovalStatus;
  createdAt: string;
  decidedAt: string | null;
  requester: { id: string; name: string; code: string; photoUrl: string | null; designation: string | null; department: string | null } | null;
  title: string;
  when: string | null;
  where: string | null;
  reason: string | null;
  location: PunchLocationView | null;
  currentStepOrder: number;
  mode: OutsidePunchApproval;
  steps: ApprovalStepView[];
  /** The viewer has a waiting step at the current order and may decide now. */
  canDecide: boolean;
  /** HR Admin / MD may step in and decide it themselves (with a reason). */
  canStepIn: boolean;
  /** May pass the waiting step to someone else (their own step, or HR/MD). */
  canPassOn: boolean;
  /** The viewer's own decision, if they made one (Done tab). */
  myDecision: { status: ApprovalStepStatus; decidedAt: string | null; comment: string | null } | null;
};

export type ApprovalList = {
  tab: ApprovalTab;
  items: ApprovalCard[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  /** HR Admin / MD see the company-wide "All open" tab. */
  canSeeAll: boolean;
};

/** HR Admin and MD see every open request. */
export function canSeeAllApprovals(ctx: AppContext) {
  return ctx.roles.includes("HR_ADMIN") || ctx.roles.includes("MD");
}

const MONEY_TYPES = new Set(["PAYROLL_RUN", "SALARY_REVISION"]);

/** HR Admin or the MD may take over this request type (HR can't on payroll and salary). */
export function canTakeOverType(ctx: AppContext, requestType: string): boolean {
  if (ctx.roles.includes("MD")) return true;
  return ctx.roles.includes("HR_ADMIN") && !MONEY_TYPES.has(requestType);
}
export const isMoneyApproval = (requestType: string) => MONEY_TYPES.has(requestType);

/** Who may change the company's outside-punch approval rule. */
export function canManageApprovalSettings(ctx: AppContext) {
  return can(ctx.roles, "settings.manage") || can(ctx.roles, "org.manage");
}

function modeFor(ctx: AppContext, requestType: string): OutsidePunchApproval {
  return requestType === "MOBILE_PUNCH_OUTSIDE" ? ctx.tenant.outsidePunchApproval : "ANY_ONE";
}

// ─── Counting (for a badge) ────────────────────────────────────────────────

/** Requests waiting for the signed-in person's decision right now. Cheap: one indexed query. */
export async function countWaiting(ctx: AppContext): Promise<number> {
  const me = ctx.actor.employeeId;
  if (!me) return 0;
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(DISTINCT r.id) AS n
    FROM "ApprovalRequest" r JOIN "ApprovalStep" s ON s."requestId" = r.id
    WHERE r."tenantId" = ${ctx.tenant.id} AND r.status = 'PENDING' AND r."requesterEmployeeId" <> ${me}
      AND s."tenantId" = ${ctx.tenant.id} AND s."approverEmployeeId" = ${me} AND s.status = 'WAITING'
      AND s."order" = r."currentStepOrder"`;
  return Number(rows[0]?.n ?? 0);
}

/** Waiting requests for the signed-in person, counted by module (for the filter chips). */
export async function countWaitingByModule(ctx: AppContext): Promise<Partial<Record<string, number>>> {
  const me = ctx.actor.employeeId;
  if (!me) return {};
  const rows = await prisma.$queryRaw<{ module: string; n: bigint }[]>`
    SELECT r.module AS module, COUNT(DISTINCT r.id) AS n
    FROM "ApprovalRequest" r JOIN "ApprovalStep" s ON s."requestId" = r.id
    WHERE r."tenantId" = ${ctx.tenant.id} AND r.status = 'PENDING' AND r."requesterEmployeeId" <> ${me}
      AND s."tenantId" = ${ctx.tenant.id} AND s."approverEmployeeId" = ${me} AND s.status = 'WAITING'
      AND s."order" = r."currentStepOrder"
    GROUP BY r.module`;
  return Object.fromEntries(rows.map((r) => [r.module, Number(r.n)]));
}

// ─── Listing ───────────────────────────────────────────────────────────────

/** Request types grouped the way people think of them (inbox filter chips). */
export const APPROVAL_MODULES = ["leave", "attendance", "tasks", "assets", "payroll"] as const;
export type ApprovalModule = (typeof APPROVAL_MODULES)[number];
export const APPROVAL_MODULE_LABEL: Record<ApprovalModule, string> = {
  leave: "Leave",
  attendance: "Attendance",
  tasks: "Tasks & timesheets",
  assets: "Assets",
  payroll: "Payroll",
};

const listSchema = z.object({
  tab: z.enum(APPROVAL_TABS).default("waiting"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  module: z.enum(APPROVAL_MODULES).optional(),
});
export type ListApprovalsInput = z.input<typeof listSchema>;

/** Ids (newest first) for a tab, with the total, one page at a time. */
async function idsFor(ctx: AppContext, tab: ApprovalTab, page: number, module?: ApprovalModule): Promise<{ ids: string[]; total: number }> {
  const T = ctx.tenant.id;
  const me = ctx.actor.employeeId;
  const skip = (page - 1) * APPROVALS_PAGE_SIZE;
  const mod = module ? Prisma.sql`AND r.module = ${module}` : Prisma.empty;
  if (tab === "all") {
    const where = { tenantId: T, status: "PENDING" as const, ...(module ? { module } : {}) };
    const [rows, total] = await Promise.all([
      prisma.approvalRequest.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip, take: APPROVALS_PAGE_SIZE, select: { id: true } }),
      prisma.approvalRequest.count({ where }),
    ]);
    return { ids: rows.map((r) => r.id), total };
  }
  if (!me) return { ids: [], total: 0 };
  if (tab === "waiting") {
    const [rows, total] = await Promise.all([
      prisma.$queryRaw<{ id: string }[]>`
        SELECT r.id, MAX(r."createdAt") AS c
        FROM "ApprovalRequest" r JOIN "ApprovalStep" s ON s."requestId" = r.id
        WHERE r."tenantId" = ${T} AND r.status = 'PENDING' AND r."requesterEmployeeId" <> ${me}
          AND s."tenantId" = ${T} AND s."approverEmployeeId" = ${me} AND s.status = 'WAITING' AND s."order" = r."currentStepOrder"
          ${mod}
        GROUP BY r.id ORDER BY c ASC, r.id ASC
        LIMIT ${APPROVALS_PAGE_SIZE} OFFSET ${skip}`,
      module ? countWaitingByModule(ctx).then((c) => c[module] ?? 0) : countWaiting(ctx),
    ]);
    return { ids: rows.map((r) => r.id), total };
  }
  // done: decisions this person made (newest first)
  const doneWhere: Prisma.ApprovalStepWhereInput = {
    tenantId: T,
    status: { in: ["APPROVED", "REJECTED"] },
    OR: [{ actedByUserId: ctx.user.id }, { approverEmployeeId: me }],
    ...(module ? { request: { module } } : {}),
  };
  const [rows, totalRows] = await Promise.all([
    prisma.approvalStep.findMany({
      where: doneWhere,
      orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
      distinct: ["requestId"],
      skip,
      take: APPROVALS_PAGE_SIZE,
      select: { requestId: true },
    }),
    prisma.approvalStep.findMany({ where: doneWhere, distinct: ["requestId"], select: { requestId: true } }),
  ]);
  return { ids: rows.map((r) => r.requestId), total: totalRows.length };
}

export async function listApprovals(ctx: AppContext, input: ListApprovalsInput = {}): Promise<Result<ApprovalList>> {
  const p = parse(listSchema, input);
  if (!p.ok) return p;
  const { tab, page, module } = p.data;
  const canSeeAll = canSeeAllApprovals(ctx);
  if (tab === "all" && !canSeeAll) return fail(403, "Only HR Admin and the MD see every open request.");
  const { ids, total } = await idsFor(ctx, tab, page, module);
  const cards = await loadCards(ctx, ids);
  return ok({ tab, items: cards, page, pageSize: APPROVALS_PAGE_SIZE, total, hasMore: page * APPROVALS_PAGE_SIZE < total, canSeeAll });
}

/** Builds cards for request ids, keeping the given order. Everything is tenant-scoped. */
async function loadCards(ctx: AppContext, ids: string[]): Promise<ApprovalCard[]> {
  if (ids.length === 0) return [];
  const T = ctx.tenant.id;
  const me = ctx.actor.employeeId;
  const requests = await prisma.approvalRequest.findMany({
    where: { tenantId: T, id: { in: ids } },
    include: { steps: { orderBy: [{ order: "asc" }, { id: "asc" }] } },
  });

  const personIds = new Set<string>();
  const userIds = new Set<string>();
  for (const r of requests) {
    personIds.add(r.requesterEmployeeId);
    for (const s of r.steps) {
      personIds.add(s.approverEmployeeId);
      if (s.actedByUserId) userIds.add(s.actedByUserId);
    }
  }
  const [people, users, locations] = await Promise.all([
    prisma.employee.findMany({
      where: { tenantId: T, id: { in: [...personIds] } },
      select: { id: true, code: true, fullName: true, preferredName: true, photoUrl: true, designation: { select: { name: true } }, department: { select: { name: true } } },
    }),
    userIds.size
      ? prisma.user.findMany({ where: { tenantId: T, id: { in: [...userIds] } }, select: { id: true, name: true } })
      : Promise.resolve([] as { id: string; name: string }[]),
    punchLocations(T, requests.filter((r) => r.requestType === "MOBILE_PUNCH_OUTSIDE" && r.entityType === "RawPunch")),
  ]);
  const personById = new Map(people.map((p) => [p.id, p]));
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const byId = new Map(requests.map((r) => [r.id, r]));

  return ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const s = (r.summary ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof s[k] === "string" && (s[k] as string).trim() ? (s[k] as string) : null);
    const req = personById.get(r.requesterEmployeeId);
    const mine = me ? r.steps.filter((x) => x.approverEmployeeId === me) : [];
    const decided = mine.filter((x) => x.status === "APPROVED" || x.status === "REJECTED")[0];
    const canDecide =
      r.status === "PENDING" &&
      !!me &&
      r.requesterEmployeeId !== me &&
      mine.some((x) => x.status === "WAITING" && x.order === r.currentStepOrder);
    const canStepIn = r.status === "PENDING" && !!me && r.requesterEmployeeId !== me && !canDecide && canTakeOverType(ctx, r.requestType);
    const canPassOn = r.status === "PENDING" && !!me && r.requesterEmployeeId !== me && (canDecide || canStepIn);
    const card: ApprovalCard = {
      id: r.id,
      module: r.module,
      requestType: r.requestType,
      typeLabel: typeLabel(r.requestType),
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
      requester: req
        ? {
            id: req.id,
            name: req.fullName,
            code: req.code,
            photoUrl: req.photoUrl,
            designation: req.designation?.name ?? null,
            department: req.department?.name ?? null,
          }
        : null,
      title: str("title") ?? typeLabel(r.requestType),
      when: str("when"),
      where: str("where"),
      reason: str("reason"),
      location: locations.get(r.id) ?? null,
      currentStepOrder: r.currentStepOrder,
      mode: modeFor(ctx, r.requestType),
      steps: r.steps.map((x) => ({
        id: x.id,
        order: x.order,
        approverId: x.approverEmployeeId,
        approverName: personById.get(x.approverEmployeeId)?.fullName ?? "Someone who has left",
        status: x.status,
        decidedAt: x.decidedAt?.toISOString() ?? null,
        comment: x.comment,
        actedByName: x.actedByUserId ? (userName.get(x.actedByUserId) ?? null) : null,
        isMe: x.approverEmployeeId === me,
      })),
      canDecide,
      canStepIn,
      canPassOn,
      myDecision: decided ? { status: decided.status, decidedAt: decided.decidedAt?.toISOString() ?? null, comment: decided.comment } : null,
    };
    return [card];
  });
}

// ─── Phone punch location context ──────────────────────────────────────────

/** Great-circle distance in metres. */
export function distanceMetres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

type ReqLite = { id: string; entityId: string; requesterEmployeeId: string };

/** Where the punch was made and how far it is from the nearest allowed location. */
async function punchLocations(tenantId: string, requests: ReqLite[]): Promise<Map<string, PunchLocationView>> {
  const out = new Map<string, PunchLocationView>();
  if (requests.length === 0) return out;
  const rawIds = requests.map((r) => r.entityId);
  const empIds = [...new Set(requests.map((r) => r.requesterEmployeeId))];
  const [details, raws, assigned, emps] = await Promise.all([
    prisma.mobilePunchDetail.findMany({ where: { tenantId, rawPunchId: { in: rawIds } } }),
    prisma.rawPunch.findMany({ where: { tenantId, id: { in: rawIds } }, select: { id: true, gpsLat: true, gpsLng: true, punchLocal: true } }),
    prisma.employeePunchLocation.findMany({
      where: { tenantId, employeeId: { in: empIds }, geofence: { isActive: true } },
      select: { employeeId: true, validFrom: true, validTo: true, geofence: { select: { name: true, lat: true, lng: true, radiusM: true } } },
    }),
    prisma.employee.findMany({ where: { tenantId, id: { in: empIds } }, select: { id: true, branchId: true } }),
  ]);
  const branchIds = [...new Set(emps.map((e) => e.branchId).filter((x): x is string => !!x))];
  const branchFences = branchIds.length
    ? await prisma.geofence.findMany({ where: { tenantId, branchId: { in: branchIds }, isActive: true }, select: { branchId: true, name: true, lat: true, lng: true, radiusM: true } })
    : [];
  const detailBy = new Map(details.map((d) => [d.rawPunchId, d]));
  const rawBy = new Map(raws.map((r) => [r.id, r]));
  const branchOf = new Map(emps.map((e) => [e.id, e.branchId]));

  for (const r of requests) {
    const d = detailBy.get(r.entityId);
    const raw = rawBy.get(r.entityId);
    const lat = d ? Number(d.lat) : raw?.gpsLat != null ? Number(raw.gpsLat) : null;
    const lng = d ? Number(d.lng) : raw?.gpsLng != null ? Number(raw.gpsLng) : null;
    if (lat === null || lng === null) continue;
    const day = raw ? new Date(Date.UTC(raw.punchLocal.getUTCFullYear(), raw.punchLocal.getUTCMonth(), raw.punchLocal.getUTCDate())) : new Date();
    const mine = assigned.filter((a) => a.employeeId === r.requesterEmployeeId && a.validFrom <= day && (!a.validTo || a.validTo >= day));
    const fences = mine.length
      ? mine.map((a) => a.geofence)
      : branchFences.filter((f) => f.branchId && f.branchId === branchOf.get(r.requesterEmployeeId));
    let nearest: PunchLocationView["nearest"] = null;
    for (const f of fences) {
      const m = distanceMetres(lat, lng, Number(f.lat), Number(f.lng));
      if (!nearest || m < nearest.distanceM) nearest = { name: f.name, distanceM: m, radiusM: f.radiusM };
    }
    out.set(r.id, { lat, lng, accuracyM: d?.accuracyM ?? null, mockLocation: d?.isMockLocation ?? false, nearest, selfieUrl: d?.selfieDocumentId ? `/attendance/selfies/${d.selfieDocumentId}` : null });
  }
  return out;
}

// ─── Deciding ──────────────────────────────────────────────────────────────

const decisionSchema = z
  .object({
    requestId: z.string().trim().min(1).max(40),
    decision: z.enum(["APPROVE", "REJECT"], { message: "Choose approve or reject." }),
    comment: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), z.string().max(500, "Keep the comment under 500 characters.").optional()),
  })
  .superRefine((v, c) => {
    if (v.decision === "REJECT" && (!v.comment || v.comment.length < 3))
      c.addIssue({ code: "custom", path: ["comment"], message: "Tell them why you're rejecting it (at least a few words)." });
  });
export type DecideInput = z.input<typeof decisionSchema>;

export type DecideResult = { id: string; status: ApprovalStatus; stepStatus: ApprovalStepStatus };

class Conflict extends Error {}

export async function decideApproval(ctx: AppContext, input: DecideInput): Promise<Result<DecideResult>> {
  const p = parse(decisionSchema, input);
  if (!p.ok) return p;
  const { requestId, decision, comment } = p.data;
  const me = ctx.actor.employeeId;
  const T = ctx.tenant.id;
  if (!me) return fail(403, "Only people with an employee record can approve requests.");

  const head = await prisma.approvalRequest.findFirst({ where: { id: requestId, tenantId: T }, select: { id: true, requesterEmployeeId: true } });
  if (!head) return fail(404, "We couldn't find that request. It may have been withdrawn; refresh and try again.");
  if (head.requesterEmployeeId === me) return fail(403, "You can't approve or reject your own request.");

  const now = new Date();
  const stepStatus: ApprovalStepStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      // Lock the request so two approvers deciding at once can't both finish (or both miss) it.
      await tx.$queryRaw`SELECT id FROM "ApprovalRequest" WHERE id = ${requestId} AND "tenantId" = ${T} FOR UPDATE`;
      const req = await tx.approvalRequest.findFirst({ where: { id: requestId, tenantId: T }, include: { steps: true } });
      if (!req) throw new Conflict("We couldn't find that request. Refresh and try again.");
      if (req.status !== "PENDING") throw new Conflict("This request was already decided. Refresh to see the latest.");
      const order = req.currentStepOrder;
      const mine = req.steps.filter((s) => s.order === order && s.approverEmployeeId === me && s.status === "WAITING");
      if (mine.length === 0) throw new Conflict("This request isn't waiting for you any more. Refresh to see the latest.");
      const mineIds = new Set(mine.map((s) => s.id));
      const mode = modeFor(ctx, req.requestType);

      await tx.approvalStep.updateMany({
        where: { id: { in: [...mineIds] }, tenantId: T, status: "WAITING" },
        data: { status: stepStatus, actedByUserId: ctx.user.id, decidedAt: now, comment: comment || null },
      });
      const othersHere = req.steps.filter((s) => s.order === order && s.status === "WAITING" && !mineIds.has(s.id));
      const later = req.steps.filter((s) => s.order > order && s.status === "WAITING");
      const skip = async (ids: string[]) => {
        if (ids.length) await tx.approvalStep.updateMany({ where: { id: { in: ids }, tenantId: T, status: "WAITING" }, data: { status: "SKIPPED", decidedAt: now } });
      };

      let finalStatus: ApprovalStatus | null = null;
      let nextOrder: number | null = null;
      if (stepStatus === "REJECTED") {
        await skip([...othersHere, ...later].map((s) => s.id));
        finalStatus = "REJECTED";
      } else if (mode === "ANY_ONE" || othersHere.length === 0) {
        if (mode === "ANY_ONE") await skip(othersHere.map((s) => s.id));
        if (later.length) nextOrder = Math.min(...later.map((s) => s.order));
        else finalStatus = "APPROVED";
      }

      if (finalStatus || nextOrder !== null) {
        const res = await tx.approvalRequest.updateMany({
          where: { id: req.id, tenantId: T, status: "PENDING" },
          data: finalStatus ? { status: finalStatus, decidedAt: now } : { currentStepOrder: nextOrder! },
        });
        if (res.count !== 1) throw new Conflict("This request was already decided. Refresh to see the latest.");
      }

      // Module side effects (leave balance, timesheet status, …) in the same transaction.
      const hooks = APPROVAL_HOOKS[req.module];
      if (finalStatus && hooks?.onDecided) {
        await hooks.onDecided(tx, {
          id: req.id, tenantId: T, module: req.module, requestType: req.requestType, entityType: req.entityType,
          entityId: req.entityId, requesterEmployeeId: req.requesterEmployeeId, status: finalStatus,
          decidedByUserId: ctx.user.id, comment: comment || undefined,
        });
      }
      return { before: req.status, finalStatus, nextOrder, mode, skipped: stepStatus === "REJECTED" ? othersHere.length + later.length : mode === "ANY_ONE" ? othersHere.length : 0, requestType: req.requestType, module: req.module };
    });

    await audit(ctx, decision === "APPROVE" ? "approval.approve" : "approval.reject", "ApprovalRequest", requestId, {
      before: { status: outcome.before },
      after: {
        status: outcome.finalStatus ?? "PENDING",
        requestType: outcome.requestType,
        rule: outcome.mode,
        stepStatus,
        otherStepsSkipped: outcome.skipped,
        nextStepOrder: outcome.nextOrder,
      },
      reason: comment || undefined,
    });

    const status = outcome.finalStatus ?? "PENDING";
    if (outcome.finalStatus) {
      // Tell the requester (bell, push, SMS/WhatsApp when set up). Never fails the decision.
      const { notifyRequesterOfDecision } = await import("./approval-flow");
      await notifyRequesterOfDecision(T, requestId, me, comment).catch((e) => console.error("[approvals] couldn't tell the requester", e));
    }
    const hookMessage = APPROVAL_HOOKS[outcome.module]?.message?.(outcome.requestType, status as "APPROVED" | "REJECTED" | "PENDING");
    const message = hookMessage ??
      (status === "APPROVED"
        ? "Approved."
        : status === "REJECTED"
          ? "Rejected. They'll see your reason."
          : "Your approval is recorded. It's waiting for the other approver.");
    return ok({ id: requestId, status, stepStatus }, message);
  } catch (e) {
    if (e instanceof Conflict) return fail(409, e.message);
    throw e;
  }
}

// ─── Company rule ──────────────────────────────────────────────────────────

const ruleSchema = z.object({ outsidePunchApproval: z.enum(["ANY_ONE", "BOTH"], { message: "Pick who must approve." }) });

export async function saveOutsidePunchRule(ctx: AppContext, input: unknown): Promise<Result<{ outsidePunchApproval: OutsidePunchApproval }>> {
  if (!canManageApprovalSettings(ctx)) return fail(403, "Only HR Admin can change this rule.");
  const p = parse(ruleSchema, input);
  if (!p.ok) return p;
  const before = ctx.tenant.outsidePunchApproval;
  const value = p.data.outsidePunchApproval;
  if (before === value) return ok({ outsidePunchApproval: value }, "No change.");
  await prisma.tenant.update({ where: { id: ctx.tenant.id }, data: { outsidePunchApproval: value } });
  await audit(ctx, "tenant.outsidePunchApproval.update", "Tenant", ctx.tenant.id, { before: { outsidePunchApproval: before }, after: { outsidePunchApproval: value } });
  return ok(
    { outsidePunchApproval: value },
    value === "BOTH" ? "Saved. Both the manager and HR must now approve." : "Saved. Either the manager or HR can now approve.",
  );
}


// ─── Approve several at once ───────────────────────────────────────────────

/** Requests that always need a look one by one: money, or a punch from outside the allowed places. */
const timingSchema = z.object({
  approvalReminderHours: z.coerce.number({ message: "Enter a number of hours." }).int("Use whole hours.").min(0, "Use 0 to turn reminders off.").max(720, "Use 720 hours (30 days) or less."),
  approvalEscalateHours: z.coerce.number({ message: "Enter a number of hours." }).int("Use whole hours.").min(0, "Use 0 to turn this off.").max(720, "Use 720 hours (30 days) or less."),
}).superRefine((v, c) => {
  if (v.approvalEscalateHours > 0 && v.approvalReminderHours > 0 && v.approvalEscalateHours <= v.approvalReminderHours)
    c.addIssue({ code: "custom", path: ["approvalEscalateHours"], message: "Pass it on later than the reminder, so the approver gets a chance first." });
});

/** When approvers are reminded, and when a request passes to their manager or HR. */
export async function saveApprovalTiming(ctx: AppContext, input: unknown): Promise<Result<{ approvalReminderHours: number; approvalEscalateHours: number }>> {
  if (!canManageApprovalSettings(ctx)) return fail(403, "Only HR Admin can change this rule.");
  const p = parse(timingSchema, input);
  if (!p.ok) return p;
  const before = { approvalReminderHours: ctx.tenant.approvalReminderHours, approvalEscalateHours: ctx.tenant.approvalEscalateHours };
  await prisma.tenant.update({ where: { id: ctx.tenant.id }, data: p.data });
  await audit(ctx, "tenant.approvalTiming.update", "Tenant", ctx.tenant.id, { before, after: p.data });
  return ok(p.data, "Saved.");
}

export const ONE_BY_ONE_TYPES = ["MOBILE_PUNCH_OUTSIDE", "PAYROLL_RUN", "SALARY_REVISION"] as const;

export function canApproveInBulk(card: Pick<ApprovalCard, "requestType" | "canDecide">): boolean {
  return card.canDecide && !(ONE_BY_ONE_TYPES as readonly string[]).includes(card.requestType);
}

const bulkSchema = z.object({ requestIds: z.array(z.string().trim().min(1).max(40)).min(1, "Pick at least one request.").max(50) });

export type BulkApproveResult = { approved: number; skipped: number; failed: { id: string; error: string }[] };

/**
 * Approves each request the person may decide now. Requests that need a look
 * one by one are skipped, never approved. Each request is decided on its own,
 * so one failure doesn't undo the others.
 */
export async function approveMany(ctx: AppContext, input: z.input<typeof bulkSchema>): Promise<Result<BulkApproveResult>> {
  const p = parse(bulkSchema, input);
  if (!p.ok) return p;
  const ids = [...new Set(p.data.requestIds)];
  const cards = await loadCards(ctx, ids);
  const result: BulkApproveResult = { approved: 0, skipped: 0, failed: [] };
  for (const card of cards) {
    if (!canApproveInBulk(card)) {
      result.skipped++;
      continue;
    }
    const r = await decideApproval(ctx, { requestId: card.id, decision: "APPROVE" });
    if (r.ok) result.approved++;
    else result.failed.push({ id: card.id, error: r.error });
  }
  result.skipped += ids.length - cards.length;
  return ok(result);
}
