// Module registry types. Each module thread describes its nav entries,
// permissions and route guards in ONE file, src/lib/modules/<module>.ts,
// and the integrator registers it once in src/lib/modules/index.ts.
// See MODULES.md at the repo root.
//
// Client-safe: no server imports here or in module files (nav.ts is used by
// client components). Seed code lives in prisma/seed-modules/<module>.ts.
import type { AppRole, CorePermission } from "@/lib/rbac";

/** Sidebar group a nav entry goes into. "main" is the unlabelled top group. */
export type NavGroupKey = "main" | "Team" | "Workforce" | "Insights" | "Setup";

export type ModulePermissionDef<P extends string> = {
  key: P;
  /** Plain-English line shown on Roles & access. */
  label: string;
  /** Roles that get this permission by default. */
  roles: AppRole[];
};

export type ModuleNavItem<P extends string> = {
  group: NavGroupKey;
  href: string;
  label: string;
  icon: string; // lucide name, must exist in components/layout/icons.tsx
  any?: (CorePermission | NoInfer<P>)[];
  roles?: AppRole[];
  /** Insert after the item with this href in the group ("^" = first); appended when absent. */
  after?: string;
  stub?: boolean;
};

export type ModuleDef<P extends string = never> = {
  /** Folder/file name used everywhere: prisma/schema/<key>.prisma, (app)/<key>/ … */
  key: string;
  label: string;
  permissions?: readonly ModulePermissionDef<P>[];
  /** Extra core permissions this module hands to roles (e.g. leave.self to EMPLOYEE). */
  grants?: { role: AppRole; permissions: (CorePermission | NoInfer<P>)[] }[];
  nav?: ModuleNavItem<P>[];
  /** Page guards, merged into ROUTE_PERMISSIONS. Longest prefix wins. */
  routes?: { prefix: string; any: (CorePermission | NoInfer<P>)[] }[];
  quickActions?: {
    href: string;
    label: string;
    icon: string;
    roles?: AppRole[];
    /** Permission the action needs (mobile "+" sheet and web). */
    permission?: CorePermission | NoInfer<P>;
    /** v1 module key the action belongs to (src/shared/schemas ModuleKey). */
    module?: string;
  }[];
  /** v1 API: set true when the module's /api/v1 endpoints ship. */
  apiLive?: boolean;
  /** Web paths whose data the v1 API serves (mobile shows them as live). */
  liveScreens?: string[];
  /** v1 endpoints listed on GET /api/v1, e.g. "GET /api/v1/leave/balances". */
  endpoints?: string[];
};

/** Keeps permission keys as literal types so `can(roles, "leave.policy.edit")` type-checks. */
export function defineModule<const P extends string = never>(m: ModuleDef<P>): ModuleDef<P> {
  return m;
}
