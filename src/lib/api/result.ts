// Turns a service Result into data or an ApiError, the same way every v1 route does.
import "server-only";
import type { Result } from "@/lib/services/org-common";
import { ApiError } from "./http";

const CODE = { 400: "validation_failed", 403: "forbidden", 404: "not_found", 409: "conflict" } as const;

export function unwrap<T>(r: Result<T>): T {
  if (r.ok) return r.data;
  const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v[0] ?? r.error])) : undefined;
  throw new ApiError(r.status === 400 ? 422 : r.status, CODE[r.status], r.error, fields);
}
