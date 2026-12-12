import { getContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { exportEmployeesCsv } from "@/lib/services/employees";
import { parseDirectoryParams } from "@/lib/services/employee-schemas";

// CSV of the filtered directory (same filters as /people). PAN, Aadhaar and
// bank numbers are always masked; access is logged as "employee.export".
export async function GET(request: Request) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to export.", { status: 401 });
  if (!can(ctx.roles, "employee.view.all")) return new Response("You don't have access to export people.", { status: 403 });
  const url = new URL(request.url);
  const params = parseDirectoryParams(Object.fromEntries(url.searchParams.entries()));
  const { csv } = await exportEmployeesCsv(ctx, params);
  const stamp = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="people-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
