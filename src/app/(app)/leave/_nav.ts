import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { countWaitingByModule } from "@/lib/services/approvals";

/** Tabs across the leave screens, by what this person can do. */
export async function leaveTabs(ctx: AppContext) {
  const hr = can(ctx.roles, "leave.manage");
  const all = can(ctx.roles, "leave.all");
  const team = can(ctx.roles, "leave.team") || ctx.actor.teamIds.size > 0;
  const me = ctx.actor.employeeId;
  // Same count as the Leave chip in the approvals inbox (only requests at your step now).
  const waiting = me ? ((await countWaitingByModule(ctx)).leave ?? 0) : 0;
  const items: { href: string; label: string; count?: number }[] = [];
  if (me) items.push({ href: "/leave", label: "My leave" });
  // Leave decisions happen in the one approvals inbox, filtered to leave.
  if (team || waiting) items.push({ href: "/approvals?type=leave", label: "Approvals", count: waiting });
  if (hr) items.push({ href: "/leave/approvals?view=all", label: "All pending" });
  if (team || all || hr) items.push({ href: "/leave/team", label: "Team calendar" });
  items.push({ href: "/leave/holidays", label: "Holidays" });
  if (hr || all) items.push({ href: "/leave/balances", label: "Balances" });
  if (hr || all || team) items.push({ href: "/leave/reports", label: "Reports" });
  // Leave settings live on the Settings page (/settings), not as a tab here.
  return { items, waiting, hr, all, team };
}
