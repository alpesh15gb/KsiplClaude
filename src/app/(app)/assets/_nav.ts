import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { canManageAssets, canSeeTeamAssets, canViewRegister } from "@/lib/services/assets/common";
import { requestCounts } from "@/lib/services/assets/requests";

/** Tabs across the asset screens, by what this person can do. */
export async function assetTabs(ctx: AppContext) {
  const manage = canManageAssets(ctx);
  const register = canViewRegister(ctx);
  const team = canSeeTeamAssets(ctx);
  const self = can(ctx.roles, "assets.self") && !!ctx.actor.employeeId;
  const counts = manage ? await requestCounts(ctx) : { ready: 0, pending: 0 };
  const myHref = register ? "/assets/mine" : "/assets";
  const items: { href: string; label: string; count?: number }[] = [];
  if (register) items.push({ href: "/assets", label: "Register" });
  if (self) items.push({ href: myHref, label: "My assets" });
  if (team) items.push({ href: "/assets/team", label: "My team" });
  if (manage) items.push({ href: "/assets/requests", label: "Requests", count: counts.ready });
  if (manage) items.push({ href: "/assets/categories", label: "Categories" });
  return { items, manage, register, team, self, myHref, counts };
}
