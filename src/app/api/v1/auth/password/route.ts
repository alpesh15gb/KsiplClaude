import { ApiError, ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { changePassword, TOO_MANY_PASSWORD_TRIES } from "@/lib/services/account";
import { ChangePasswordRequestSchema, type ChangePasswordResponse } from "@/shared/schemas";

// POST /api/v1/auth/password {currentPassword, newPassword}
// Changes my password, clears "must change password" and signs out every
// other device. The token that made this call keeps working.
export const POST = authed(null, async (req, { ctx }) => {
  const body = await readBody(req, ChangePasswordRequestSchema);
  const r = await changePassword(ctx, body);
  if (!r.ok) {
    const fields = r.fieldErrors ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, v]) => [k, v[0] ?? r.error])) : undefined;
    if (r.fieldErrors?.currentPassword) throw new ApiError(422, "invalid_credentials", r.error, fields);
    if (r.error === TOO_MANY_PASSWORD_TRIES) throw new ApiError(429, "rate_limited", r.error);
    throw new ApiError(r.status === 404 ? 404 : 422, r.status === 404 ? "not_found" : "validation_failed", r.error, fields);
  }
  return ok<ChangePasswordResponse>({ changed: true, otherSessionsSignedOut: r.data.otherSessionsSignedOut });
});
