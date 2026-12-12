// Download of one report as Excel (.xlsx, every table) or CSV (one table), with the
// same access checks and filters as the screen. Cookie-authenticated, like the page.
// Every download writes a "reports.export" audit entry (spec §11.3).
import { getContext } from "@/lib/auth/session";
import { exportReport } from "@/lib/services/reports";

export async function GET(request: Request, { params }: { params: Promise<{ report: string }> }) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to download reports.", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const { report } = await params;
  const url = new URL(request.url);
  const sp = Object.fromEntries(url.searchParams.entries());
  const res = await exportReport(ctx, report, sp, { format: sp.format ?? "xlsx", table: sp.table ?? null });
  if (!res.ok) return new Response(res.error, { status: res.status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const file = res.data;
  const body = typeof file.body === "string" ? file.body : new Uint8Array(file.body);
  return new Response(body, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
