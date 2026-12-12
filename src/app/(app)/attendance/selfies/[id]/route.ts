// GET /attendance/selfies/{id}: a phone punch selfie for the signed-in web user (session cookie).
// Shown to the employee, their managers, HR and the approvers of that punch; anyone else gets 404.
import { getContext } from "@/lib/auth/session";
import { SelfieError, readSelfie } from "@/lib/services/attendance/selfies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to see this photo.", { status: 401, headers: { "cache-control": "no-store" } });
  const { id } = await params;
  try {
    const s = await readSelfie(ctx, id);
    return new Response(Buffer.from(s.bytes), {
      status: 200,
      headers: {
        "content-type": s.mimeType,
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff",
        "content-disposition": "inline",
      },
    });
  } catch (e) {
    if (e instanceof SelfieError) return new Response(e.message, { status: e.status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    throw e;
  }
}
