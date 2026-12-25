import { ok, readBody } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { unwrap } from "@/lib/api/result";
import { registerPushToken, removePushToken } from "@/lib/services/messaging";
import { PushTokenRequestSchema } from "@/shared/schemas";

// POST /api/v1/me/push-token { token: "ExponentPushToken[...]", platform?: "ios"|"android", deviceName? }
// Call after sign-in and whenever Expo hands the app a new token. A token moves
// to whoever signed in last on that phone.
export const POST = authed(null, async (req, { ctx }) => {
  const body = await readBody(req, PushTokenRequestSchema);
  return ok(unwrap(await registerPushToken(ctx, body)));
});

// DELETE /api/v1/me/push-token { token } — call on sign-out so the phone stops getting alerts.
export const DELETE = authed(null, async (req, { ctx }) => {
  const body = await readBody(req, PushTokenRequestSchema.pick({ token: true }));
  return ok(unwrap(await removePushToken(ctx, body)));
});
