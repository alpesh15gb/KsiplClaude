// Helpers shared by the /api/v1/leave routes: turn a service Result into the API envelope.
import "server-only";
import { z } from "zod";
import { ApiError } from "@/lib/api/http";
import type { AppContext } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import type { Result } from "@/lib/services/org-common";
import { decideApproval } from "@/lib/services/approvals";
import { employeesFacts, isHr } from "./common";
import { toISO } from "./engine/dates";
import { hrDecide, listRequests } from "./requests";

const CODES = { 400: "validation_failed", 403: "forbidden", 404: "not_found", 409: "conflict" } as const;

/** Unwraps a service Result, or throws the matching ApiError (validation → 422). */
export function unwrap<T>(r: Result<T>): { data: T; message?: string } {
  if (r.ok) return { data: r.data, message: r.message };
  const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v?.[0] ?? r.error])) : undefined;
  const status = r.status === 400 ? 422 : r.status;
  throw new ApiError(status, CODES[r.status as keyof typeof CODES] ?? "bad_request", r.error, fields);
}

/** Any JSON object; the service validates the fields. */
export const AnyBody = z.record(z.string(), z.unknown());

export const str = (v: string | null) => (v && v.trim() ? v.trim() : undefined);

export type InboxItem = {
  kind: "leave" | "compoff"; id: string; approvalId: string | null; employee: { id: string; name: string; photoUrl: string | null; designation: string | null };
  type: { code: string; name: string; colour: string }; from: string; to: string; fromPortion: string; toPortion: string; days: number; reason: string | null;
  isCancel: boolean; appliedOn: string;
};

/** Leave and comp-off requests waiting for this person's decision. */
export async function approvalsInbox(ctx: AppContext): Promise<InboxItem[]> {
  const res = await listRequests(ctx, { scope: "approvals", take: 200 });
  const reqs = res.ok ? res.data.items : [];
  const me = ctx.actor.employeeId;
  const steps = me
    ? await prisma.approvalStep.findMany({
        where: { tenantId: ctx.tenant.id, approverEmployeeId: me, status: "WAITING", request: { module: "leave", status: "PENDING", entityType: "CompOffCredit" } },
        select: { order: true, request: { select: { id: true, entityId: true, currentStepOrder: true, createdAt: true } } },
      })
    : [];
  const open = steps.filter((s) => s.order === s.request.currentStepOrder);
  const credits = open.length ? await prisma.compOffCredit.findMany({ where: { tenantId: ctx.tenant.id, id: { in: open.map((s) => s.request.entityId) } } }) : [];
  const names = await employeesFacts(ctx.tenant.id, credits.map((c) => c.employeeId));
  return [
    ...reqs.map((r) => ({
      kind: "leave" as const, id: r.id, approvalId: r.approval?.id ?? null,
      employee: { id: r.employee.id, name: r.employee.name, photoUrl: r.employee.photoUrl, designation: r.employee.designation },
      type: { code: r.type.code, name: r.type.name, colour: r.type.colour }, from: r.from, to: r.to, fromPortion: r.fromPortion, toPortion: r.toPortion,
      days: r.days, reason: r.reason, isCancel: r.kind === "CANCEL", appliedOn: r.appliedOn,
    })),
    ...credits.map((c) => {
      const s = open.find((x) => x.request.entityId === c.id)!;
      const e = names.get(c.employeeId);
      return {
        kind: "compoff" as const, id: c.id, approvalId: s.request.id,
        employee: { id: c.employeeId, name: e?.fullName ?? "Employee", photoUrl: e?.photoUrl ?? null, designation: e?.designation ?? null },
        type: { code: "CO", name: "Comp-off claim", colour: "#0EA5E9" }, from: toISO(c.workedDate), to: toISO(c.workedDate), fromPortion: "FULL", toPortion: "FULL",
        days: Number(c.days), reason: c.note, isCancel: false, appliedOn: s.request.createdAt.toISOString(),
      };
    }),
  ].sort((a, b) => a.from.localeCompare(b.from));
}

/** Decide a leave request or comp-off claim by its own id: as the waiting approver, or as HR. */
export async function decideById(ctx: AppContext, id: string, decision: "APPROVE" | "REJECT", comment?: string): Promise<Result<{ status: string }>> {
  const T = ctx.tenant.id;
  const lr = await prisma.leaveRequest.findFirst({ where: { tenantId: T, id }, select: { id: true, approvalRequestId: true } });
  const apprId = lr?.approvalRequestId ?? (await prisma.approvalRequest.findFirst({ where: { tenantId: T, module: "leave", entityId: id }, orderBy: { createdAt: "desc" }, select: { id: true } }))?.id;
  if (!lr && !apprId) return { ok: false, status: 404, error: "We couldn't find that request." };
  const me = ctx.actor.employeeId;
  const appr = apprId ? await prisma.approvalRequest.findFirst({ where: { tenantId: T, id: apprId }, include: { steps: true } }) : null;
  const mine = !!appr && !!me && appr.steps.some((s) => s.order === appr.currentStepOrder && s.status === "WAITING" && s.approverEmployeeId === me);
  if (mine && appr) {
    const r = await decideApproval(ctx, { requestId: appr.id, decision, comment });
    if (!r.ok) return r;
    return { ok: true, data: { status: decision === "APPROVE" ? "APPROVED" : "REJECTED" }, message: r.message };
  }
  if (lr && isHr(ctx)) {
    const r = await hrDecide(ctx, lr.id, { decision, comment });
    if (!r.ok) return r;
    return { ok: true, data: { status: r.data.status }, message: r.message };
  }
  return { ok: false, status: 403, error: "This request isn't waiting for your decision." };
}
