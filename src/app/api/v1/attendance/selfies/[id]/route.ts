import { authed } from "@/lib/api/auth";
import { SelfieError, readSelfie } from "@/lib/services/attendance/selfies";

export const runtime = "nodejs";

// GET /api/v1/attendance/selfies/{id}: the photo, for the employee, their managers, HR and the punch's approvers.
export const GET = authed<{ id: string }>(null, async (_req, { ctx, params }) => {
  try {
    const s = await readSelfie(ctx, params.id);
    return new Response(Buffer.from(s.bytes), {
      status: 200,
      headers: {
        "Content-Type": s.mimeType,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    if (e instanceof SelfieError) return Response.json({ error: { code: e.code, message: e.message } }, { status: e.status });
    throw e;
  }
});
