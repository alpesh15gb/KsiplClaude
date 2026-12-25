// Keeping approvals moving (review item 4). Runs from the "approvals" job and from
// three actions on the approval card.
//   - New waiting steps tell their approver (bell, push, and SMS/WhatsApp when set up).
//   - After Tenant.approvalReminderHours an approver gets one reminder.
//   - After Tenant.approvalEscalateHours, or at once when the approver has left or is
//     on approved leave today, the step passes to the approver's own manager, else to
//     an HR Admin. At most two hand-ons per step, so a request can't bounce forever.
//   - HR Admin and the MD can take a request over and decide it, with a reason.
//     HR can't take over payroll runs or salary changes; the MD can take over anything.
//   - The approver (or HR/MD) can pass a step to someone else, with a reason.
import "server-only";
import { z } from "zod";
import type { ApprovalStep, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { fail, ok, parse, type Result } from "@/lib/services/org-common";
import { notify } from "@/lib/services/tasks/notify";
import { canTakeOverType, decideApproval, isMoneyApproval, typeLabel, type DecideResult } from "@/lib/services/approvals";

const MAX_HAND_ONS = 2;
const HOUR = 3600_000;

type ReqWithSteps = Prisma.ApprovalRequestGetPayload<{ include: { steps: true } }>;

function titleOf(r: { summary: Prisma.JsonValue; requestType: string }): string {
  const s = (r.summary ?? {}) as Record<string, unknown>;
  return typeof s.title === "string" && s.title.trim() ? s.title.trim() : typeLabel(r.requestType);
}

/** When this step started waiting: its own start, or when the step before it was decided. */
export function waitingSince(step: Pick<ApprovalStep, "createdAt" | "order">, all: Pick<ApprovalStep, "order" | "decidedAt">[]): Date {
  let t = step.createdAt.getTime();
  for (const s of all) if (s.order < step.order && s.decidedAt && s.decidedAt.getTime() > t) t = s.decidedAt.getTime();
  return new Date(t);
}

/** "2 days" / "5 hours". */
export function waitedText(ms: number): string {
  const h = Math.max(1, Math.floor(ms / HOUR));
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.floor(h / 24);
  return `${d} days`;
}

const istToday = (now: Date) => new Date(`${new Date(now.getTime() + 5.5 * HOUR).toISOString().slice(0, 10)}T00:00:00.000Z`);

async function names(tenantId: string, ids: string[]) {
  const rows = await prisma.employee.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, fullName: true, preferredName: true } });
  return new Map(rows.map((r) => [r.id, r.preferredName ?? r.fullName]));
}

// ─── Job: tell, remind, pass on ────────────────────────────────────────────

export async function runApprovalJobs(now = new Date()) {
  const told = await notifyNewSteps(now);
  const tenants = await prisma.tenant.findMany({ select: { id: true, approvalReminderHours: true, approvalEscalateHours: true } });
  let reminded = 0;
  let passedOn = 0;
  for (const t of tenants) {
    const r = await remindAndEscalate(t, now);
    reminded += r.reminded;
    passedOn += r.passedOn;
  }
  return { told, reminded, passedOn };
}

/** Tells each approver about a request that has just reached them. */
export async function notifyNewSteps(now = new Date(), limit = 500): Promise<number> {
  const steps = await prisma.approvalStep.findMany({
    where: { status: "WAITING", notifiedAt: null, request: { status: "PENDING" } },
    include: { request: { select: { id: true, tenantId: true, currentStepOrder: true, requesterEmployeeId: true, requestType: true, summary: true, module: true } } },
    take: limit,
    orderBy: { createdAt: "asc" },
  });
  const current = steps.filter((s) => s.order === s.request.currentStepOrder);
  if (!current.length) return 0;
  const who = new Map<string, Map<string, string>>();
  for (const s of current) {
    const T = s.request.tenantId;
    if (!who.has(T)) who.set(T, await names(T, [...new Set(current.filter((x) => x.request.tenantId === T).map((x) => x.request.requesterEmployeeId))]));
    const name = who.get(T)!.get(s.request.requesterEmployeeId) ?? "Someone";
    const passed = s.source === "ESCALATION" || s.source === "REASSIGN";
    await notify(
      {
        tenantId: T,
        to: s.approverEmployeeId,
        kind: passed ? "approval.passed_on" : "approval.waiting",
        title: passed ? `${name}'s request was passed to you` : `${name} needs your approval`,
        body: titleOf(s.request),
        href: "/approvals",
        actorEmployeeId: s.request.requesterEmployeeId,
        mergeKey: `approval:${s.approverEmployeeId}`,
        mergedTitle: (n) => `${n} requests need your approval`,
      },
      now,
    );
    await prisma.approvalStep.update({ where: { id: s.id }, data: { notifiedAt: now } });
  }
  return current.length;
}

async function unavailable(tenantId: string, ids: string[], now: Date): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const today = istToday(now);
  const [gone, onLeave] = await Promise.all([
    prisma.employee.findMany({ where: { tenantId, id: { in: ids }, OR: [{ status: "EXITED" }, { user: { isActive: false } }] }, select: { id: true } }),
    prisma.leaveRequest.findMany({ where: { tenantId, employeeId: { in: ids }, status: "APPROVED", fromDate: { lte: today }, toDate: { gte: today } }, select: { employeeId: true } }),
  ]);
  return new Set([...gone.map((g) => g.id), ...onLeave.map((l) => l.employeeId)]);
}

async function hrAdminEmployees(tenantId: string): Promise<string[]> {
  const rows = await prisma.userRole.findMany({
    where: { tenantId, role: "HR_ADMIN", revokedAt: null, user: { isActive: true, employeeId: { not: null }, employee: { status: { not: "EXITED" } } } },
    select: { user: { select: { employeeId: true } } },
    orderBy: { grantedAt: "asc" },
  });
  return rows.map((r) => r.user.employeeId!).filter(Boolean);
}

/** Who a step passes to: the approver's manager if they can act, else the first HR Admin who can. */
async function nextApprover(req: ReqWithSteps, step: ApprovalStep, away: Set<string>): Promise<string | null> {
  const busy = new Set(req.steps.filter((s) => s.order === step.order && s.status === "WAITING").map((s) => s.approverEmployeeId));
  const okay = (id: string | null | undefined) => !!id && id !== req.requesterEmployeeId && !busy.has(id) && !away.has(id);
  const approver = await prisma.employee.findFirst({ where: { tenantId: req.tenantId, id: step.approverEmployeeId }, select: { reportingManager: { select: { id: true, status: true } } } });
  const mgr = approver?.reportingManager;
  if (mgr && mgr.status !== "EXITED" && okay(mgr.id)) return mgr.id;
  for (const hr of await hrAdminEmployees(req.tenantId)) if (okay(hr)) return hr;
  return null;
}

export async function remindAndEscalate(t: { id: string; approvalReminderHours: number; approvalEscalateHours: number }, now = new Date()) {
  const out = { reminded: 0, passedOn: 0 };
  const requests = await prisma.approvalRequest.findMany({ where: { tenantId: t.id, status: "PENDING" }, include: { steps: true }, take: 2000, orderBy: { createdAt: "asc" } });
  const waiting = requests.flatMap((r) => r.steps.filter((s) => s.status === "WAITING" && s.order === r.currentStepOrder).map((s) => ({ r, s })));
  if (!waiting.length) return out;
  const away = await unavailable(t.id, [...new Set(waiting.map((w) => w.s.approverEmployeeId))], now);
  const requesterNames = await names(t.id, [...new Set(waiting.map((w) => w.r.requesterEmployeeId))]);

  for (const { r, s } of waiting) {
    const waited = now.getTime() - waitingSince(s, r.steps).getTime();
    const handOns = r.steps.filter((x) => x.order === s.order && x.status === "ESCALATED").length;
    const isAway = away.has(s.approverEmployeeId);
    const late = t.approvalEscalateHours > 0 && waited >= t.approvalEscalateHours * HOUR;
    if ((isAway || late) && handOns < MAX_HAND_ONS) {
      const to = await nextApprover(r, s, away);
      if (to) {
        const why = isAway ? "The approver has left or is on leave today." : `No decision after ${waitedText(waited)}.`;
        const moved = await passStep(r.tenantId, r.id, s.id, to, "ESCALATION", "ESCALATED", why, null, now);
        if (moved) {
          out.passedOn++;
          await prisma.auditLog.create({
            data: { tenantId: r.tenantId, userId: null, action: "approval.escalate", entityType: "ApprovalRequest", entityId: r.id, afterJson: { from: s.approverEmployeeId, to, why }, channel: "JOB" },
          });
          continue;
        }
      }
    }
    if (!isAway && t.approvalReminderHours > 0 && !s.remindedAt && waited >= t.approvalReminderHours * HOUR) {
      await notify(
        {
          tenantId: r.tenantId,
          to: s.approverEmployeeId,
          kind: "approval.reminder",
          title: `${requesterNames.get(r.requesterEmployeeId) ?? "Someone"} is still waiting for you`,
          body: `${titleOf(r)} · asked ${waitedText(waited)} ago`,
          href: "/approvals",
          actorEmployeeId: r.requesterEmployeeId,
          mergeKey: `approval-reminder:${s.approverEmployeeId}`,
          mergedTitle: (n) => `${n} requests are still waiting for you`,
        },
        now,
      );
      await prisma.approvalStep.update({ where: { id: s.id }, data: { remindedAt: now } });
      out.reminded++;
    }
  }
  return out;
}

/**
 * Closes one waiting step (ESCALATED or REASSIGNED) and adds a waiting step for `to`
 * at the same order. Returns false when the step was decided meanwhile.
 */
async function passStep(
  tenantId: string,
  requestId: string,
  stepId: string,
  to: string,
  source: "ESCALATION" | "REASSIGN",
  closeAs: "ESCALATED" | "REASSIGNED",
  reason: string,
  byUserId: string | null,
  now: Date,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ApprovalRequest" WHERE id = ${requestId} AND "tenantId" = ${tenantId} FOR UPDATE`;
    const req = await tx.approvalRequest.findFirst({ where: { id: requestId, tenantId, status: "PENDING" }, include: { steps: true } });
    const step = req?.steps.find((x) => x.id === stepId && x.status === "WAITING" && x.order === req.currentStepOrder);
    if (!req || !step) return false;
    await tx.approvalStep.update({ where: { id: step.id }, data: { status: closeAs, decidedAt: now, actedByUserId: byUserId, comment: reason.slice(0, 500) } });
    await tx.approvalStep.create({
      data: { tenantId, requestId, order: step.order, approverEmployeeId: to, delegatedFromEmployeeId: step.approverEmployeeId, source, status: "WAITING", createdAt: now },
    });
    return true;
  });
}

// ─── Actions on the card ───────────────────────────────────────────────────

const reasonField = z.preprocess(
  (v) => (typeof v === "string" ? v.trim() : v),
  z.string({ error: "Say why, in a few words." }).min(3, "Say why, in a few words.").max(500, "Keep it under 500 characters."),
);

const takeOverSchema = z.object({ requestId: z.string().trim().min(1).max(40), decision: z.enum(["APPROVE", "REJECT"]), reason: reasonField });

/** HR/MD decide a request that is waiting for someone else. The reason is recorded and shown. */
export async function decideAsAdmin(ctx: AppContext, input: unknown): Promise<Result<DecideResult>> {
  const p = parse(takeOverSchema, input);
  if (!p.ok) return p;
  const { requestId, decision, reason } = p.data;
  const me = ctx.actor.employeeId;
  const T = ctx.tenant.id;
  if (!me) return fail(403, "Only people with an employee record can decide requests.");
  const req = await prisma.approvalRequest.findFirst({ where: { id: requestId, tenantId: T }, include: { steps: true } });
  if (!req) return fail(404, "We couldn't find that request. Refresh and try again.");
  if (!canTakeOverType(ctx, req.requestType))
    return fail(403, isMoneyApproval(req.requestType) ? "Only the MD can step in on payroll and salary approvals." : "Only HR Admin and the MD can step in on someone else's approval.");
  if (req.requesterEmployeeId === me) return fail(403, "You can't decide your own request.");
  if (req.status !== "PENDING") return fail(409, "This request was already decided. Refresh to see the latest.");

  const now = new Date();
  const taken = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "ApprovalRequest" WHERE id = ${requestId} AND "tenantId" = ${T} FOR UPDATE`;
    const fresh = await tx.approvalRequest.findFirst({ where: { id: requestId, tenantId: T, status: "PENDING" }, include: { steps: true } });
    if (!fresh) return null;
    const here = fresh.steps.filter((s) => s.order === fresh.currentStepOrder && s.status === "WAITING");
    const others = here.filter((s) => s.approverEmployeeId !== me);
    if (others.length) {
      await tx.approvalStep.updateMany({
        where: { id: { in: others.map((s) => s.id) }, tenantId: T, status: "WAITING" },
        data: { status: "REASSIGNED", decidedAt: now, actedByUserId: ctx.user.id, comment: `Taken over by ${ctx.user.name}: ${reason}`.slice(0, 500) },
      });
    }
    if (!here.some((s) => s.approverEmployeeId === me)) {
      await tx.approvalStep.create({
        data: { tenantId: T, requestId, order: fresh.currentStepOrder, approverEmployeeId: me, delegatedFromEmployeeId: others[0]?.approverEmployeeId ?? null, source: "REASSIGN", status: "WAITING", createdAt: now, notifiedAt: now },
      });
    }
    return { from: others.map((s) => s.approverEmployeeId) };
  });
  if (!taken) return fail(409, "This request was already decided. Refresh to see the latest.");
  await audit(ctx, "approval.take_over", "ApprovalRequest", requestId, { after: { from: taken.from, decision }, reason });
  return decideApproval(ctx, { requestId, decision, comment: reason });
}

const passSchema = z.object({ requestId: z.string().trim().min(1).max(40), toEmployeeId: z.string().trim().min(1).max(40), reason: reasonField, stepId: z.string().trim().max(40).optional() });

/** Pass a waiting step to someone else: my own step, or (HR/MD) anyone's. */
export async function passApproval(ctx: AppContext, input: unknown): Promise<Result<{ to: string }>> {
  const p = parse(passSchema, input);
  if (!p.ok) return p;
  const { requestId, toEmployeeId, reason, stepId } = p.data;
  const me = ctx.actor.employeeId;
  const T = ctx.tenant.id;
  const req = await prisma.approvalRequest.findFirst({ where: { id: requestId, tenantId: T }, include: { steps: true } });
  if (!req) return fail(404, "We couldn't find that request. Refresh and try again.");
  if (req.status !== "PENDING") return fail(409, "This request was already decided. Refresh to see the latest.");
  const here = req.steps.filter((s) => s.order === req.currentStepOrder && s.status === "WAITING");
  const mine = here.find((s) => s.approverEmployeeId === me);
  const admin = canTakeOverType(ctx, req.requestType);
  const step = stepId ? here.find((s) => s.id === stepId) : (mine ?? (admin && here.length === 1 ? here[0] : undefined));
  if (!step) return fail(admin ? 400 : 403, admin ? "Choose whose step to pass on." : "This request isn't waiting for you, so you can't pass it on.");
  if (step.approverEmployeeId !== me && !admin) return fail(403, "You can only pass on your own approvals.");
  if (toEmployeeId === req.requesterEmployeeId) return fail(400, "A request can't go to the person who asked for it.", { toEmployeeId: ["Pick someone other than the requester."] });
  if (here.some((s) => s.approverEmployeeId === toEmployeeId)) return fail(400, "That person is already an approver on this request.", { toEmployeeId: ["They already have this request."] });
  const target = await prisma.employee.findFirst({ where: { tenantId: T, id: toEmployeeId, status: { not: "EXITED" }, user: { isActive: true } }, select: { id: true, fullName: true } });
  if (!target) return fail(400, "Pick someone who works here and can sign in.", { toEmployeeId: ["Pick someone who works here and can sign in."] });
  if (isMoneyApproval(req.requestType) && !ctx.roles.includes("MD") && step.approverEmployeeId !== me) return fail(403, "Only the MD can move payroll and salary approvals.");

  const moved = await passStep(T, requestId, step.id, target.id, "REASSIGN", "REASSIGNED", `Passed on by ${ctx.user.name}: ${reason}`, ctx.user.id, new Date());
  if (!moved) return fail(409, "This request changed while you were looking. Refresh and try again.");
  await audit(ctx, "approval.pass_on", "ApprovalRequest", requestId, { after: { from: step.approverEmployeeId, to: target.id }, reason });
  return ok({ to: target.id }, `Passed to ${target.fullName}. They'll be told.`);
}

/** Tells the requester about the final decision (called after decideApproval commits). */
export async function notifyRequesterOfDecision(tenantId: string, requestId: string, byEmployeeId: string | null, comment?: string | null) {
  const r = await prisma.approvalRequest.findFirst({ where: { id: requestId, tenantId }, select: { status: true, requesterEmployeeId: true, requestType: true, summary: true } });
  if (!r || (r.status !== "APPROVED" && r.status !== "REJECTED")) return;
  const what = titleOf(r);
  await notify({
    tenantId,
    to: r.requesterEmployeeId,
    kind: "approval.decided",
    title: r.status === "APPROVED" ? `Approved: ${what}` : `Not approved: ${what}`,
    body: comment || null,
    href: "/approvals",
    actorEmployeeId: byEmployeeId,
    urgent: false,
  });
}

export type ApproverOption = { id: string; name: string; code: string; designation: string | null };

/** People who can take an approval: active, with a working login. For the "Pass on" picker. */
export async function searchApprovers(ctx: AppContext, q: string): Promise<Result<ApproverOption[]>> {
  const text = String(q ?? "").trim().slice(0, 60);
  const rows = await prisma.employee.findMany({
    where: {
      tenantId: ctx.tenant.id,
      status: { in: ["ACTIVE", "ON_NOTICE"] },
      user: { isActive: true },
      ...(ctx.actor.employeeId ? { id: { not: ctx.actor.employeeId } } : {}),
      ...(text ? { OR: [{ fullName: { contains: text, mode: "insensitive" } }, { preferredName: { contains: text, mode: "insensitive" } }, { code: { contains: text, mode: "insensitive" } }] } : {}),
    },
    orderBy: { fullName: "asc" },
    take: 10,
    select: { id: true, fullName: true, code: true, designation: { select: { name: true } } },
  });
  return ok(rows.map((r) => ({ id: r.id, name: r.fullName, code: r.code, designation: r.designation?.name ?? null })));
}
