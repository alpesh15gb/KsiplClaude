// GET /attendance/export?kind=muster|summary|daily|late|punches&month=YYYY-MM&branch=&dept=  ->  CSV download.
// Signed in with the web session cookie. HR and payroll (attendance.all) get every report; supervisors
// (attendance.team) get the muster, daily and late reports for their own team.
import { requirePermission } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { exportCsv, type ExportKind } from "@/lib/services/attendance/periods";

const KINDS: ExportKind[] = ["muster", "summary", "daily", "late", "punches"];
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function GET(req: Request) {
  const ctx = await requirePermission(["attendance.all", "attendance.team"]);
  const q = new URL(req.url).searchParams;
  const kind = q.get("kind") ?? "";
  const month = q.get("month") ?? "";
  const branch = q.get("branch") || undefined;
  const dept = q.get("dept") || undefined;
  if (!(KINDS as string[]).includes(kind)) return text(400, "Pick a report: muster, summary, daily, late or punches.");
  if (!can(ctx.roles, "attendance.all") && !["muster", "daily", "late"].includes(kind)) return text(403, "This report is for HR and payroll.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return text(400, "Pick a month as YYYY-MM, for example 2026-11.");
  if ((branch && !ID.test(branch)) || (dept && !ID.test(dept))) return text(400, "That branch or department isn't valid.");

  const r = await exportCsv(ctx, { kind: kind as ExportKind, month, branchId: branch, departmentId: dept });
  if (!r.ok) return text(r.status, r.error);
  const name = r.data.filename.replace(/[^A-Za-z0-9._-]/g, "_");
  return new Response(r.data.csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
