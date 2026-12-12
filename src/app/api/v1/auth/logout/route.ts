import { revokeSession } from "@/lib/auth/service";
import { audit } from "@/lib/auth/session";
import { ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import type { SignedOut } from "@/shared/schemas";

// POST /api/v1/auth/logout: revokes the bearer token's session.
export const POST = authed(null, async (_req, { ctx, token }) => {
  await revokeSession(token);
  await audit(ctx, "auth.logout", "Session", ctx.sessionId);
  return ok<SignedOut>({ signedOut: true });
});
