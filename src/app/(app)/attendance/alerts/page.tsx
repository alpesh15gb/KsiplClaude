import { BellOff, CircleCheckBig } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { listAlerts } from "@/lib/services/attendance/alerts";
import { attendanceNavItems } from "@/lib/services/attendance/nav";
import { AttendanceNav } from "@/components/attendance/attendance-nav";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { AlertItem } from "@/components/attendance/hr/alert-item";

export const metadata = { title: "Alerts · Attendance" };

export default async function AttendanceAlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission(["attendance.manage", "devices.manage"]);
  const sp = await searchParams;
  const show = (Array.isArray(sp.show) ? sp.show[0] : sp.show) === "all" ? "all" : "open";
  const [nav, r, openCount] = await Promise.all([
    attendanceNavItems(ctx),
    listAlerts(ctx, { open: show === "open", take: 200 }),
    prisma.attendanceAlert.count({ where: { tenantId: ctx.tenant.id, resolvedAt: null } }),
  ]);
  const rows = r.ok ? r.data : [];

  // The list doesn't carry who handled an alert; look the names up for the resolved ones.
  const resolvedIds = rows.filter((a) => a.resolvedAt).map((a) => a.id);
  const resolvers = resolvedIds.length
    ? await prisma.attendanceAlert.findMany({ where: { tenantId: ctx.tenant.id, id: { in: resolvedIds } }, select: { id: true, resolvedById: true } })
    : [];
  const userIds = [...new Set(resolvers.map((x) => x.resolvedById).filter((x): x is string => !!x))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const resolvedBy = new Map(resolvers.map((x) => [x.id, x.resolvedById ? userName.get(x.resolvedById) ?? null : null]));
  const now = new Date();

  return (
    <div>
      <PageHeader title="Attendance" />
      <AttendanceNav items={nav} />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-[16px] font-semibold">Alerts</h2>
          <p className="text-sm text-fg-muted">
            {openCount ? `${openCount} open. Faked phone locations, machines that stopped sending, and punches that were turned away.` : "Nothing needs you right now."}
          </p>
        </div>
        <Segmented
          label="Which alerts"
          value={show}
          items={[
            { key: "open", label: <>Open{openCount ? <span className="tnum ml-1.5 text-fg-muted">{openCount}</span> : null}</>, href: "/attendance/alerts" },
            { key: "all", label: "All", href: "/attendance/alerts?show=all" },
          ]}
        />
      </div>

      <Card className="overflow-hidden">
        {!r.ok ? (
          <EmptyState icon={BellOff} title={r.error} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={show === "open" ? CircleCheckBig : BellOff}
            title={show === "open" ? "No open alerts. Faked locations and offline machines will show here." : "No alerts yet."}
          />
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((a) => (
              <AlertItem key={a.id} a={a} resolvedBy={resolvedBy.get(a.id) ?? null} canResolve now={now} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
