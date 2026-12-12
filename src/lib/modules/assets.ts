// Assets module: asset register, issue and return, history, requests.
// See MODULES.md.
//
// Access:
//  - assets.manage (core, HR Admin): everything: register, categories, issue, take back, requests.
//  - assets.view (MD, HR Admin): the register and history, read-only.
//  - assets.team (Supervisor): what their team holds, read-only.
//  - assets.self (core, every employee): my assets and asking for one.
import { defineModule, type ModulePermissionDef } from "./define";

/**
 * Module permission keys, for services and screens: `can(ctx.roles, ASSETS_VIEW)`.
 * Typed `never` on purpose (same as the tasks module): core typings don't accept
 * module keys yet (src/lib/api/me.ts, src/lib/services/access-shared.ts), so a typed
 * declaration breaks `tsc` in core files. rbac.ts merges them into ROLE_PERMISSIONS
 * at runtime. Drop the cast once core accepts module keys.
 */
export const ASSETS_VIEW = "assets.view" as never;
export const ASSETS_TEAM = "assets.team" as never;

export const assetsModule = defineModule({
  key: "assets",
  label: "Assets",
  permissions: [
    { key: "assets.view", label: "See the asset register and its history (read-only)", roles: ["MD", "HR_ADMIN"] },
    { key: "assets.team", label: "See which assets their team holds", roles: ["MANAGER"] },
  ] satisfies ModulePermissionDef<string>[] as unknown as readonly ModulePermissionDef<never>[],
  nav: [
    { group: "Workforce", href: "/assets", label: "Assets", icon: "laptop", any: ["assets.self", "assets.manage", ASSETS_VIEW], after: "/payroll" },
  ],
  routes: [
    { prefix: "/assets", any: ["assets.self", "assets.manage", ASSETS_VIEW, ASSETS_TEAM] },
    { prefix: "/assets/mine", any: ["assets.self"] },
    { prefix: "/assets/request", any: ["assets.self"] },
    { prefix: "/assets/team", any: [ASSETS_TEAM, "assets.manage", ASSETS_VIEW] },
    { prefix: "/assets/new", any: ["assets.manage"] },
    { prefix: "/assets/requests", any: ["assets.manage"] },
    { prefix: "/assets/categories", any: ["assets.manage"] },
  ],
  quickActions: [{ href: "/assets/request", label: "Request asset", icon: "laptop", permission: "assets.self", module: "assets" }],
  apiLive: true,
  liveScreens: ["/assets", "/assets/mine", "/assets/request"],
  endpoints: [
    "GET /api/v1/assets/mine",
    "GET /api/v1/assets/categories",
    "GET /api/v1/assets/requests",
    "POST /api/v1/assets/requests",
    "POST /api/v1/assets/requests/{id}/withdraw",
    "GET /api/v1/assets",
    "GET /api/v1/assets/{id}",
    "POST /api/v1/assets/{id}/issue",
    "POST /api/v1/assets/{id}/return",
  ],
});
