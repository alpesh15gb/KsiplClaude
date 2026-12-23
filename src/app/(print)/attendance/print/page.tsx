// GET /attendance/print?kind=…&period=&date=&from=&to=&branch=&dept=&emp=
// A clean A4 page for an attendance report, to print or save as PDF from the browser. kind=photo gives the
// monthly photo sheet (one page per person). Outside the app's frame on purpose, so no menus print.
// Same access as /attendance/export: HR and payroll see everyone, supervisors their own team.
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { REPORT_KINDS, buildPhotoSheet, buildReport, type ReportKind } from "@/lib/services/attendance/report-kit";
import { PrintBar } from "@/components/attendance/print/print-bar";
import { PhotoSheetPrint, PrintStyles, ReportPrint } from "@/components/attendance/print/print-views";

export const metadata = { title: "Print · Attendance" };

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || null;

function Problem({ message }: { message: string }) {
  return (
    <div className="prt">
      <PrintStyles orientation="portrait" />
      <p className="toomany">{message}</p>
    </div>
  );
}

export default async function AttendancePrintPage({ searchParams }: { searchParams: SP }) {
  const ctx = await requirePermission(["attendance.all", "attendance.team"]);
  if (ctx.user.mustChangePassword) redirect("/");
  const sp = await searchParams;
  const kind = one(sp.kind) ?? "";
  const input = {
    period: one(sp.period), date: one(sp.date), month: one(sp.month), from: one(sp.from), to: one(sp.to),
    branchId: one(sp.branch), departmentId: one(sp.dept), employee: one(sp.emp),
  };

  if (kind === "photo") {
    const r = await buildPhotoSheet(ctx, input);
    if (!r.ok) return <Problem message={r.error} />;
    return (
      <div className="prt">
        <PrintStyles orientation="portrait" />
        <PrintBar note={`${r.data.people.length} ${r.data.people.length === 1 ? "page" : "pages"}, one per person. Photos can take a moment to load.`} />
        <PhotoSheetPrint sheet={r.data} />
      </div>
    );
  }

  if (!(REPORT_KINDS as readonly string[]).includes(kind)) return <Problem message="Pick a report on the Reports page first." />;
  const r = await buildReport(ctx, { kind: kind as ReportKind, ...input });
  if (!r.ok) return <Problem message={r.error} />;
  const dense = kind === "muster" || kind === "weekly";
  return (
    <div className="prt">
      <PrintStyles orientation={r.data.orientation} dense={dense} />
      <PrintBar note={r.data.orientation === "landscape" ? "It's set for A4 landscape." : undefined} />
      <ReportPrint doc={r.data} />
    </div>
  );
}
