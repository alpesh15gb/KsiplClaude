// Which attendance section tabs a person sees (server side, so badges can count).
import "server-only";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { countOpenAlerts } from "./alerts";

export async function attendanceNavItems(ctx: AppContext) {
  const items: { href: string; label: string; badge?: number }[] = [];
  if (can(ctx.roles, "attendance.self")) items.push({ href: "/attendance", label: "My attendance" });
  if (can(ctx.roles, "attendance.all")) items.push({ href: "/attendance/payroll", label: "Month close" });
  if (can(ctx.roles, "attendance.all") || can(ctx.roles, "attendance.team")) items.push({ href: "/attendance/reports", label: "Reports" });
  if (can(ctx.roles, "attendance.manage") || can(ctx.roles, "devices.manage")) {
    items.push({ href: "/attendance/alerts", label: "Alerts", badge: (await countOpenAlerts(ctx.tenant.id)) || undefined });
  }
  if (can(ctx.roles, "attendance.manage") || can(ctx.roles, "attendance.all")) items.push({ href: "/attendance/punch-checks", label: "Phone punch checks" });
  if (can(ctx.roles, "attendance.manage")) items.push({ href: "/attendance/settings", label: "Settings" });
  return items;
}
