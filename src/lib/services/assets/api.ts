// Helpers shared by the /api/v1/assets routes: service Result → API envelope.
import "server-only";
import { ApiError } from "@/lib/api/http";
import type { Permission } from "@/lib/rbac";
import { ASSETS_TEAM, ASSETS_VIEW } from "@/lib/modules/assets";
import type { Result } from "@/lib/services/org-common";

const CODES = { 400: "validation_failed", 403: "forbidden", 404: "not_found", 409: "conflict" } as const;

/** Unwraps a service Result, or throws the matching ApiError (validation → 422). */
export function unwrap<T>(r: Result<T>): { data: T; message?: string } {
  if (r.ok) return { data: r.data, message: r.message };
  const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v?.[0] ?? r.error])) : undefined;
  const status = r.status === 400 ? 422 : r.status;
  throw new ApiError(status, CODES[r.status], r.error, fields);
}

/** Anyone who can open an asset screen. Services narrow it further. */
export const ASSETS_ANY: Permission[] = ["assets.self", "assets.manage", ASSETS_VIEW, ASSETS_TEAM];
/** The register (list, detail with cost). */
export const ASSETS_REGISTER: Permission[] = ["assets.manage", ASSETS_VIEW];
