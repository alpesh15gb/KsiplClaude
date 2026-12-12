import { authed } from "@/lib/api/auth";
import { ok } from "@/lib/api/http";
import { PunchError, getPunchSettings } from "@/lib/attendance/mobile-punch";

// GET /api/v1/attendance/punch-settings: may I punch from the phone, where, is a selfie
// needed, what happens outside the locations, and today's punches so far.
export const GET = authed(null, async (_req, { ctx }) => {
  try {
    return ok(await getPunchSettings(ctx));
  } catch (e) {
    if (e instanceof PunchError) return Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers: { "Cache-Control": "no-store" } });
    throw e;
  }
});
