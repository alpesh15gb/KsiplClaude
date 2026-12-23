// GET /attendance/export?kind=…&period=day|week|month|range&date=YYYY-MM-DD&from=&to=&branch=&dept=&emp=&format=xlsx|csv
// -> an attendance report as a coloured Excel file or a CSV (src/lib/services/attendance/report-kit.ts).
// Older links with ?kind=muster&month=YYYY-MM still work and give a CSV for that month.
// Signed in with the web session cookie. HR and payroll (attendance.all) get every report; supervisors
// (attendance.team) get the attendance reports for their own team, not the payroll summary or raw punches.
import { requirePermission } from "@/lib/auth/session";
import { REPORT_KINDS, buildReport, reportCsv, type ReportKind } from "@/lib/services/attendance/report-kit";
import { XLSX_REPORT_CONTENT_TYPE, writeReportXlsx } from "@/lib/export/xlsx-report";

const text = (status: number, body: string) =>
  new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function GET(req: Request) {
  const ctx = await requirePermission(["attendance.all", "attendance.team"]);
  const q = new URL(req.url).searchParams;
  const kind = q.get("kind") ?? "";
  const format = q.get("format") ?? "csv";
  if (!(REPORT_KINDS as readonly string[]).includes(kind)) return text(400, "Pick a report, for example daily, muster or late.");
  if (format !== "csv" && format !== "xlsx") return text(400, "Pick Excel or CSV.");
  const month = q.get("month");
  if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return text(400, "Pick a month as YYYY-MM, for example 2026-11.");

  const r = await buildReport(ctx, {
    kind: kind as ReportKind,
    period: q.get("period") ?? (month ? "month" : null),
    date: q.get("date"),
    month,
    from: q.get("from"),
    to: q.get("to"),
    branchId: q.get("branch") || null,
    departmentId: q.get("dept") || null,
    employee: q.get("emp") || null,
  });
  if (!r.ok) return text(r.status, r.error);
  const doc = r.data;
  const name = `${doc.filename}.${format}`.replace(/[^A-Za-z0-9._-]/g, "_");
  const body = format === "xlsx"
    ? new Uint8Array(writeReportXlsx(doc.sheets.map((s) => ({ ...s, orientation: doc.orientation })), { title: `${doc.title}, ${doc.period.label}`, when: doc.generatedAt }))
    : reportCsv(doc);
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": format === "xlsx" ? XLSX_REPORT_CONTENT_TYPE : "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
    },
  });
}
