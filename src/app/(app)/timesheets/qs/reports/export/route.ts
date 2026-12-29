import { getContext, audit } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { istDateKey, TIMESHEET_STATUS_LABEL, type TimesheetStatusKey } from "@/lib/services/tasks/core";
import { listItems, workReport } from "@/lib/services/tasks/qs";
import { TaskError } from "@/lib/services/tasks/tasks";
import { writeXlsx, type Cell } from "@/lib/services/tasks/xlsx";
import { isQsKind } from "@/shared/qs";

// QS report as Excel: project-wise, employee-wise, employee × project, every line,
// and the QS register. Same filters and the same people as the QS reports screen.
// /timesheets/qs/reports/export?from=&to=&project=&employee=&kind=
const KEY = /^\d{4}-\d{2}-\d{2}$/;
const validKey = (v: string | null) => (v && KEY.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null);
const hrs = (m: number) => Math.round((m / 60) * 100) / 100;
const rupees = (p: number | null) => (p === null ? null : Math.round(p) / 100);

export async function GET(request: Request) {
  const ctx = await getContext();
  if (!ctx) return new Response("Sign in to download reports.", { status: 401 });
  if (!can(ctx.roles, "timesheet.self") && !can(ctx.roles, "timesheet.team")) return new Response("You don't have access to QS reports.", { status: 403 });
  const url = new URL(request.url);
  const today = istDateKey(new Date());
  const from = validKey(url.searchParams.get("from")) ?? `${today.slice(0, 7)}-01`;
  const to = validKey(url.searchParams.get("to")) ?? today;
  const projectId = url.searchParams.get("project")?.slice(0, 40) || null;
  const employeeId = url.searchParams.get("employee")?.slice(0, 40) || null;
  const kindParam = url.searchParams.get("kind");
  const kind = isQsKind(kindParam) ? kindParam : null;

  let r: Awaited<ReturnType<typeof workReport>>;
  try {
    r = await workReport(ctx, { fromKey: from, toKey: to, projectId, employeeId, kind });
  } catch (e) {
    if (e instanceof TaskError) return new Response(e.message, { status: e.status });
    throw e;
  }
  const items = await listItems(ctx, { projectId, kind, open: "all" });

  const kindCols = r.kinds.map((k) => k.label);
  const byProject: Cell[][] = [
    ["Project", "People", ...kindCols, "Approved hours", "Waiting hours", "Not submitted hours", "Total hours", ...(r.showCost ? ["Staff cost (₹)"] : [])],
    ...r.byProject.map((p) => [p.name, p.people, ...r.kinds.map((k) => hrs(p.byKind[k.key] ?? 0)), hrs(p.approved), hrs(p.pending), hrs(p.draft), hrs(p.minutes), ...(r.showCost ? [rupees(p.costPaise)] : [])]),
  ];
  const byEmployee: Cell[][] = [
    ["Employee ID", "Name", "Department", "Projects", ...kindCols, "Approved hours", "Waiting hours", "Not submitted hours", "Total hours", ...(r.showCost ? ["Staff cost (₹)"] : [])],
    ...r.byEmployee.map((p) => [p.code, p.name, p.department, p.projects, ...r.kinds.map((k) => hrs(p.byKind[k.key] ?? 0)), hrs(p.approved), hrs(p.pending), hrs(p.draft), hrs(p.minutes), ...(r.showCost ? [rupees(p.costPaise)] : [])]),
  ];
  const matrix: Cell[][] = [["Name", ...r.matrix.projects.map((p) => p.name), "Total hours"], ...r.matrix.rows.map((row) => [row.name, ...row.cells.map(hrs), hrs(row.minutes)])];
  const lines: Cell[][] = [
    ["Date", "Employee ID", "Name", "Project", "Work type", "Item", "Party", "Stage moved to", "What they did", "Hours", "Status"],
    ...r.lines.map((l) => [new Date(`${l.date}T00:00:00Z`), l.code, l.name, l.project, l.workType, l.item, l.party, l.stage, l.note, hrs(l.minutes), TIMESHEET_STATUS_LABEL[l.status as TimesheetStatusKey] ?? l.status]),
  ];
  const perItem: Cell[][] = [["Bill or item", "Party", "Project", "People", "Hours", ...(r.showCost ? ["QS staff cost (₹)"] : [])], ...r.byItem.map((i) => [i.label, i.party, i.project, i.people, hrs(i.minutes), ...(r.showCost ? [rupees(i.costPaise)] : [])])];
  const register: Cell[][] = [
    ["Type", "Number", "Name", "Project", "Party", "Stage", "Amount (₹)", "Certified (₹)", "Due", "Looks after it", "Hours booked", "Last worked"],
    ...items.map((i) => [
      i.kindLabel,
      i.refNo ?? "",
      i.title,
      i.project?.name ?? "",
      i.party ?? "",
      i.stageLabel + (i.overdue ? " (overdue)" : ""),
      rupees(i.amountPaise),
      rupees(i.certifiedPaise),
      i.dueDate ? new Date(`${i.dueDate}T00:00:00Z`) : null,
      i.owner?.name ?? "",
      hrs(i.minutes),
      i.lastWorked ? new Date(`${i.lastWorked}T00:00:00Z`) : null,
    ]),
  ];

  try {
    await audit(ctx, "tasks.qs.report_export", "Timesheet", null, { after: { from, to, projectId, employeeId, kind, lines: r.lines.length } });
  } catch {
    // the download still works if the audit write fails
  }
  const buf = writeXlsx([
    { name: "Project-wise", rows: byProject, widths: [34, 8, ...kindCols.map(() => 12), 12, 12, 12, 12] },
    { name: "Employee-wise", rows: byEmployee, widths: [12, 24, 18, 9, ...kindCols.map(() => 12), 12, 12, 12, 12] },
    { name: "Employee x project", rows: matrix, widths: [24, ...r.matrix.projects.map(() => 16), 12] },
    { name: r.showCost ? "Cost per item" : "Hours per item", rows: perItem, widths: [36, 20, 28, 8, 10, 14] },
    { name: "Lines", rows: lines, widths: [12, 12, 24, 28, 16, 30, 20, 18, 44, 8, 12] },
    { name: "QS register", rows: register, widths: [16, 12, 30, 26, 20, 22, 14, 14, 12, 20, 10, 12] },
  ]);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="qs-report-${from}-to-${to}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
