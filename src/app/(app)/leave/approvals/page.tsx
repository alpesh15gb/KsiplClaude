import { CheckCheck } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { listRequests } from "@/lib/services/leave/requests";
import { employeesFacts } from "@/lib/services/leave/common";
import { toISO } from "@/lib/services/leave/engine/dates";
import { SubNav } from "@/components/leave/bits";
import { leaveTabs } from "../_nav";
import { ApprovalList, type ApprovalItem } from "./approval-list";

export const metadata = { title: "Leave approvals" };

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const ctx = await requireRoute("/leave/approvals");
  const sp = await searchParams;
  const tabs = await leaveTabs(ctx);
  const me = ctx.actor.employeeId;
  const hrView = tabs.hr && sp.view === "all";
  const res = await listRequests(ctx, hrView ? { scope: "all", status: "PENDING", take: 100 } : { scope: "approvals", take: 100 });
  const reqs = res.ok ? res.data.items : [];

  const compSteps = me
    ? await prisma.approvalStep.findMany({
        where: { tenantId: ctx.tenant.id, approverEmployeeId: me, status: "WAITING", request: { module: "leave", status: "PENDING", entityType: "CompOffCredit" } },
        select: { order: true, request: { select: { id: true, entityId: true, currentStepOrder: true, createdAt: true } } },
      })
    : [];
  const open = compSteps.filter((s) => s.order === s.request.currentStepOrder);
  const credits = open.length ? await prisma.compOffCredit.findMany({ where: { tenantId: ctx.tenant.id, id: { in: open.map((s) => s.request.entityId) } } }) : [];
  const names = await employeesFacts(ctx.tenant.id, credits.map((c) => c.employeeId));

  const items: ApprovalItem[] = [
    ...reqs.map((r) => ({
      kind: "leave" as const,
      id: r.id,
      approvalId: r.approval?.id ?? null,
      mineToDecide: !!r.approval?.steps.some((s) => s.approverId === me && s.status === "WAITING"),
      name: r.employee.name,
      photoUrl: r.employee.photoUrl,
      designation: r.employee.designation,
      type: r.type,
      from: r.from,
      to: r.to,
      fromPortion: r.fromPortion,
      toPortion: r.toPortion,
      days: r.days,
      reason: r.reason,
      isCancel: r.kind === "CANCEL",
      appliedOn: r.appliedOn,
      step: r.approval && r.approval.steps.length > 1 ? `Step ${Math.min(...r.approval.steps.filter((s) => s.status === "WAITING").map((s) => s.order))} of ${Math.max(...r.approval.steps.map((s) => s.order))}` : null,
    })),
    ...credits.map((c) => {
      const s = open.find((x) => x.request.entityId === c.id)!;
      const e = names.get(c.employeeId);
      return {
        kind: "compoff" as const,
        id: c.id,
        approvalId: s.request.id,
        mineToDecide: true,
        name: e?.fullName ?? "Employee",
        photoUrl: e?.photoUrl ?? null,
        designation: e?.designation ?? null,
        type: { code: "CO", name: "Comp-off claim", colour: "#0EA5E9" },
        from: toISO(c.workedDate),
        to: toISO(c.workedDate),
        fromPortion: "FULL",
        toPortion: "FULL",
        days: Number(c.days),
        reason: c.note,
        isCancel: false,
        appliedOn: s.request.createdAt.toISOString(),
        step: null,
      };
    }),
  ].sort((a, b) => a.from.localeCompare(b.from));

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Leave" description="Requests waiting for a decision." />
      <SubNav items={tabs.items} active="/leave/approvals" />
      {tabs.hr && (
        <div className="flex gap-2 text-sm">
          <a href="/leave/approvals" aria-current={!hrView ? "page" : undefined} className={`rounded-full px-3 py-1.5 ${!hrView ? "bg-primary text-white" : "bg-subtle text-fg-muted"}`}>Waiting on me</a>
          <a href="/leave/approvals?view=all" aria-current={hrView ? "page" : undefined} className={`rounded-full px-3 py-1.5 ${hrView ? "bg-primary text-white" : "bg-subtle text-fg-muted"}`}>All pending (HR)</a>
        </div>
      )}
      {items.length === 0 ? (
        <Card><EmptyState icon={CheckCheck} title={hrView ? "No leave is waiting for approval anywhere." : "Nothing is waiting for you. You're all caught up."} /></Card>
      ) : (
        <ApprovalList items={items} hrView={hrView} />
      )}
    </div>
  );
}
