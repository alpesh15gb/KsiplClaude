// Downloads for a payroll run: ECR, ESI, PT, LWF, TDS data, salary register and the bank file.
import { getContext } from "@/lib/auth/session";
import { runFile } from "@/lib/services/payroll/outputs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in again.", { status: 401 });
  const { id, kind } = await params;
  const state = new URL(req.url).searchParams.get("state");
  const res = await runFile(ctx, id, kind.toUpperCase(), state);
  if (!res.ok) {
    // A browser download link: go back to the run with the reason, rather than a bare error page.
    if (req.headers.get("accept")?.includes("text/html") && res.status !== 403) {
      const back = new URL(`/payroll/runs/${encodeURIComponent(id)}`, req.url);
      back.searchParams.set("tab", "outputs");
      back.searchParams.set("notice", res.error.slice(0, 300));
      return Response.redirect(back, 303);
    }
    return new Response(res.error, { status: res.status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  }
  return new Response(res.data.body, {
    headers: {
      "content-type": res.data.contentType,
      "content-disposition": `attachment; filename="${res.data.fileName}"`,
      "cache-control": "private, no-store",
    },
  });
}
