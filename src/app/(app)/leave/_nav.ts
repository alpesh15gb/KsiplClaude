import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/db";

/** Tabs across the leave screens, by what this person can do. */
export async function leaveTabs(ctx: AppContext) {
  const hr = can(ctx.roles, "leave.manage");
  const all = can(ctx.roles, "leave.all");
  const team = can(ctx.roles, "leave.team") || ctx.actor.teamIds.size > 0;
  const me = ctx.actor.employeeId;
  const waiting = me
    ? await prisma.approvalStep.count({ where: { tenantId: ctx.tenant.id, approverEmployeeId: me, status: "WAITING", request: { module: "leave", status: "PENDING" } } })
    : 0;
  const items: { href: string; label: string; count?: number }[] = [];
  if (me) items.push({ href: "/leave", label: "My leave" });
  if (team || hr || waiting) items.push({ href: "/leave/approvals", label: "Approvals", count: waiting });
  if (team || all || hr) items.push({ href: "/leave/team", label: "Team calendar" });
  items.push({ href: "/leave/holidays", label: "Holidays" });
  if (hr || all) items.push({ href: "/leave/balances", label: "Balances" });
  if (hr || all || team) items.push({ href: "/leave/reports", label: "Reports" });
  if (hr) items.push({ href: "/leave/settings", label: "Settings" });
  return { items, waiting, hr, all, team };
}
