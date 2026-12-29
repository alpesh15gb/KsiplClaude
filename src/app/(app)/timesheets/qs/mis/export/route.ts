import { getContext, audit } from "@/lib/auth/session";
import { istDateKey } from "@/lib/services/tasks/core";
import { misReport } from "@/lib/services/tasks/qs-more";
import { TaskError } from "@/lib/services/tasks/tasks";
import { writeXlsx, type Cell } from "@/lib/services/tasks/xlsx";

// Monthly QS MIS as Excel, one row per project. /timesheets/qs/mis/export?month=2026-12&project=
const MONTH = /^\d{4}-\d{2}$/;
const rs = (p: number) => Math.round(p) / 100;
const hrs = (m: number) => Math.round((m / 60) * 100) / 100;

export async function GET(request: Request) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to download reports.", { status: 401 });
  const url = new URL(request.url);
  const m = url.searchParams.get("month");
  const month = m && MONTH.test(m) ? m : istDateKey(new Date()).slice(0, 7);
  const projectId = url.searchParams.get("project")?.slice(0, 40) || null;
  let r: Awaited<ReturnType<typeof misReport>>;
  try {
    r = await misReport(ctx, { month, projectId });
  } catch (e) {
    if (e instanceof TaskError) return new Response(e.message, { status: e.status });
    throw e;
  }
  const head = [
    "Project code", "Project", "Client",
    "RA raised (no.)", "RA raised (₹)", "RA certified (no.)", "RA certified (₹)", "Payment received (no.)", "Payment received (₹)", "RA open today (no.)", "RA open today (₹)",
    "Contractor/supplier bills in (no.)", "Bills in (₹)", "Certified (no.)", "Certified (₹)", "Paid (no.)", "Paid (₹)", "Pending today (no.)", "Pending today (₹)",
    "WO issued (no.)", "WO issued (₹)", "Measurements recorded", "Reports sent", "Meetings held", "Action points open", "Action points late", "Items overdue", "QS hours",
    ...(r.showCost ? ["QS staff cost (₹)"] : []),
  ];
  type Row = (typeof r.rows)[number] | (typeof r.total & { project: { code: string; name: string; client: string | null } });
  const line = (p: Row): Cell[] => [
    p.project.code, p.project.name, p.project.client ?? "",
    p.raRaised.count, rs(p.raRaised.amountPaise), p.raCertified.count, rs(p.raCertified.amountPaise), p.raReceived.count, rs(p.raReceived.amountPaise), p.raOpen.count, rs(p.raOpen.amountPaise),
    p.subReceived.count, rs(p.subReceived.amountPaise), p.subCertified.count, rs(p.subCertified.amountPaise), p.subPaid.count, rs(p.subPaid.amountPaise), p.subOpen.count, rs(p.subOpen.amountPaise),
    p.woIssued.count, rs(p.woIssued.amountPaise), p.measurementsRecorded, p.reportsSent, p.meetingsHeld, p.openPoints, p.overduePoints, p.overdueItems, hrs(p.minutes),
    ...(r.showCost ? [rs(p.costPaise)] : []),
  ];
  const rows: Cell[][] = [head, ...r.rows.map(line), line({ ...r.total, project: { code: "", name: "Total", client: null } })];
  try {
    await audit(ctx, "tasks.qs.mis_export", "Timesheet", null, { after: { month, projectId, projects: r.rows.length } });
  } catch {
    // the download still works if the audit write fails
  }
  const buf = writeXlsx([{ name: `MIS ${month}`, rows, widths: [12, 30, 20, ...head.slice(3).map(() => 14)] }]);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="qs-mis-${month}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
