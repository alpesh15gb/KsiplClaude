// Sign-in for the API: wraps the auth service, maps its messages to HTTP
// status codes and returns the session payload.
import "server-only";
import { BAD_CREDENTIALS, revokeSession, type LoginResult } from "@/lib/auth/service";
import { buildContext } from "@/lib/auth/session";
import { ApiError } from "./http";
import { loginPayload } from "./me";

/** Turns a failed LoginResult into the right error (messages come from the service). */
export function loginFailure(error: string): ApiError {
  if (error === BAD_CREDENTIALS) return new ApiError(401, "invalid_credentials", error);
  if (/^Too many/i.test(error)) return new ApiError(429, "rate_limited", error);
  if (/switched off|No active account/i.test(error)) return new ApiError(403, "account_disabled", error);
  if (/expired|isn't right/i.test(error)) return new ApiError(401, "invalid_credentials", error);
  // Format problems ("Enter a valid email address...", "Enter the 6-digit code.")
  const field = /code/i.test(error) ? "code" : /^Enter a valid 10-digit/i.test(error) ? "phone" : "identifier";
  return new ApiError(422, "validation_failed", error, { [field]: error });
}

export async function completeLogin(result: LoginResult) {
  if (!result.ok) throw loginFailure(result.error);
  const ctx = await buildContext(result.token);
  if (!ctx) {
    await revokeSession(result.token);
    throw new ApiError(500, "internal", "Something went wrong on our side. Please try again.");
  }
  return loginPayload(result.token, ctx);
}
