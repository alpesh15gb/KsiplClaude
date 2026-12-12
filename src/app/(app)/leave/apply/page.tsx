import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { getBalances } from "@/lib/services/leave/balances";
import { todayIST } from "@/lib/services/leave/engine/dates";
import { ApplyForm, type ApplyType } from "./apply-form";

export const metadata = { title: "Apply leave" };

export default async function ApplyPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireRoute("/leave/apply");
  const sp = await searchParams;
  const hr = can(ctx.roles, "leave.manage");
  const employeeId = hr && sp.employee ? sp.employee : ctx.actor.employeeId ?? (hr ? undefined : undefined);
  const people = hr
    ? await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, status: { in: ["ACTIVE", "ON_NOTICE"] } }, select: { id: true, fullName: true, code: true }, orderBy: { fullName: "asc" }, take: 3000 })
    : [];
  const bal = employeeId ? await getBalances(ctx, { employeeId }) : null;
  const types: ApplyType[] = bal?.ok
    ? bal.data.cards.map((c) => ({
        id: c.leaveTypeId, code: c.code, name: c.name, colour: c.colour, kind: c.kind, available: c.available, quota: c.quota,
        perEventDays: c.perEventDays, eligible: c.eligible, ineligibleReason: c.ineligibleReason, halfDayAllowed: c.rules.halfDayAllowed,
        reasonRequired: c.rules.reasonRequired, category: c.category,
      }))
    : [];
  const onBehalf = !!employeeId && employeeId !== ctx.actor.employeeId;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        back={<Link href="/leave" className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> Leave</Link>}
        title={onBehalf && bal?.ok ? `Apply leave for ${bal.data.employee.name}` : "Apply leave"}
        description={onBehalf ? "You're applying as HR. You can approve it straight away." : "Pick the type and dates. We'll show exactly what counts before you send."}
      />
      {!employeeId && !hr ? (
        <Card><EmptyState title="Your login isn't linked to an employee record, so you can't apply for leave." /></Card>
      ) : bal && !bal.ok ? (
        <Card><EmptyState title={bal.error} /></Card>
      ) : (
        <ApplyForm
          key={employeeId ?? "none"}
          types={types}
          defaultTypeId={sp.type}
          defaultFrom={sp.from}
          today={todayIST()}
          employeeId={employeeId ?? null}
          onBehalf={onBehalf}
          people={hr ? people.map((p) => ({ id: p.id, label: `${p.fullName} · ${p.code}` })) : null}
          policyMissing={!!bal?.ok && !bal.data.policyName}
        />
      )}
    </div>
  );
}
