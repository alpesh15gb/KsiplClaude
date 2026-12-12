import { ApiError } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { exportReport } from "@/lib/services/reports";

// GET /api/v1/reports/{key}/export?format=xlsx|csv&table=&<filters>: the file, with the
// same checks as the web download. Every download writes a "reports.export" audit entry.
export const GET = authed<{ report: string }>(["reports.team", "reports.all", "reports.payroll"], async (req, { ctx, params }) => {
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const r = await exportReport(ctx, params.report, sp, { format: sp.format ?? "xlsx", table: sp.table ?? null });
  if (!r.ok) throw new ApiError(r.status === 403 ? 403 : r.status === 404 ? 404 : 400, r.status === 403 ? "forbidden" : r.status === 404 ? "not_found" : "validation_failed", r.error);
  const file = r.data;
  const body = typeof file.body === "string" ? file.body : new Uint8Array(file.body);
  return new Response(body, {
    headers: {
      "Content-Type": file.contentType,
      "Content-Disposition": `attachment; filename="${file.filename}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
});
