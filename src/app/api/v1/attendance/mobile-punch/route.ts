import { authed } from "@/lib/api/auth";
import { ok, readBody } from "@/lib/api/http";
import { MobilePunchRequestSchema } from "@/shared/attendance";
import { PunchError, recordMobilePunch } from "@/lib/attendance/mobile-punch";

export const runtime = "nodejs";

const punchError = (e: PunchError) =>
  Response.json({ error: { code: e.code, message: e.message } }, { status: e.status, headers: { "Cache-Control": "no-store" } });

// POST /api/v1/attendance/mobile-punch: selfie + GPS punch from the phone app.
// 201 new punch, 200 retry of a stored one (same clientMutationId), 403 phone punching off,
// 422 refused (outside the allowed locations, missing selfie, bad phone time).
export const POST = authed(null, async (req, { ctx }) => {
  const body = await readBody(req, MobilePunchRequestSchema);
  try {
    const r = await recordMobilePunch(ctx, body);
    return ok(r.data, undefined, { status: r.status });
  } catch (e) {
    if (e instanceof PunchError) return punchError(e);
    throw e;
  }
});
