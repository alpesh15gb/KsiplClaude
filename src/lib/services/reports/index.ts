// Company-wide reports: one entry point for the screens, the exports and the API.
// runReport() checks access, reads the common filter bar and builds the report;
// exportReport() does the same and writes the .xlsx or .csv with an audit entry.
import "server-only";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, writeAudit, type Result } from "@/lib/services/org-common";
import { toCsv, type CsvCell } from "@/lib/export/csv";
import { writeXlsx, XLSX_CONTENT_TYPE, type XlsxCell, type XlsxColumn, type XlsxSheet } from "@/lib/export/xlsx";
import { canOpenReport, describeFilters, filterOptions, fmtDate, istToday, parseFilters, reportAccess, reportDenied, type ReportAccess, type SearchParams } from "./common";
import { headcountReport } from "./headcount";
import { attendanceReport } from "./attendance";
import { leaveReport } from "./leave";
import { payrollMonth, payrollReport } from "./payroll";
import { sitesReport } from "./sites";
import { tasksReport } from "./tasks";
import { REPORT_BY_KEY, REPORTS, isReportKey, type FilterOptions, type ReportData, type ReportDef, type ReportFilters, type ReportKey, type ReportTable } from "./types";

export { reportAccess, canOpenReport } from "./common";
export type { ReportAccess } from "./common";

type Builder = (ctx: AppContext, a: ReportAccess, f: ReportFilters) => Promise<Omit<ReportData, "filtersUsed" | "key" | "title">>;

const BUILDERS: Record<ReportKey, Builder> = {
  headcount: headcountReport,
  attendance: attendanceReport,
  leave: leaveReport,
  payroll: payrollReport,
  sites: sitesReport,
  tasks: (ctx, a, f) => tasksReport(ctx, a, f),
};

/** The table a plain "CSV" download gives (Excel gets every table). */
const MAIN_TABLE: Record<ReportKey, string> = { headcount: "branch", attendance: "muster", leave: "usage", payroll: "register", sites: "sites", tasks: "people" };

/** Reports this person can open, for the hub. */
export function availableReports(ctx: AppContext): { access: ReportAccess; reports: ReportDef[]; locked: { def: ReportDef; reason: string }[] } {
  const access = reportAccess(ctx);
  const reports = REPORTS.filter((r) => canOpenReport(access, r));
  // Show the payroll card as closed (with the reason) to HR people who otherwise see reports.
  const locked = REPORTS.filter((r) => !canOpenReport(access, r) && r.needsPayroll && access.scope === "all").map((def) => ({ def, reason: access.payrollBlocked ?? "" }));
  return { access, reports, locked };
}

export type ReportView = {
  def: ReportDef;
  data: ReportData;
  filters: ReportFilters;
  options: FilterOptions;
  access: ReportAccess;
  /** Payroll totals for the auditor: the people filters don't apply. */
  filtersLocked: boolean;
  mainTable: string;
};

export async function runReport(ctx: AppContext, key: string, sp: SearchParams, now = new Date()): Promise<Result<ReportView>> {
  if (!isReportKey(key)) return fail(404, "There's no such report. Pick one from Reports.");
  const def = REPORT_BY_KEY[key];
  const access = reportAccess(ctx);
  if (!canOpenReport(access, def)) return reportDenied(access, def);
  let filters = parseFilters(sp, def, now);
  if (key === "payroll" || key === "sites") filters = { ...filters, month: await payrollMonth(ctx, filters), monthGiven: true };
  const filtersLocked = (key === "payroll" || key === "sites") && access.payroll === "totals";
  if (filtersLocked) filters = { ...filters, legalEntityId: undefined, branchId: undefined, departmentId: undefined, employmentTypeId: undefined };
  const options = await filterOptions(ctx, access);
  const built = key === "tasks" ? await tasksReport(ctx, access, filters, now) : await BUILDERS[key](ctx, access, filters);
  const data: ReportData = { key, title: def.title, ...built, filtersUsed: describeFilters(filters, options, def) };
  const mainTable = data.tables.some((t) => t.key === MAIN_TABLE[key]) ? MAIN_TABLE[key] : (data.tables[0]?.key ?? "");
  return ok({ def, data, filters, options, access, filtersLocked, mainTable });
}

// ─── Export ────────────────────────────────────────────────────────────────

export type ExportFile = { filename: string; contentType: string; body: Buffer | string; rows: number };

type FlatCol = { key: string; label: string; kind?: XlsxColumn["kind"]; isDate: boolean };

/** Table columns with each secondary line (e.g. employee code) as its own column. */
function flatColumns(t: ReportTable): FlatCol[] {
  const out: FlatCol[] = [];
  for (const c of t.columns) {
    const kind = c.kind === "percent" ? "decimal" : c.kind === "date" ? "date" : c.kind;
    out.push({ key: c.key, label: c.kind === "percent" && !c.label.includes("%") ? `${c.label} %` : c.label, kind, isDate: c.kind === "date" });
    if (c.sub) out.push({ key: c.sub.key, label: c.sub.label, kind: "text", isDate: false });
  }
  return out;
}

function cellFor(v: unknown, col: FlatCol): XlsxCell {
  if (v === null || v === undefined) return null;
  if (col.isDate && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00.000Z`);
  return v as XlsxCell;
}

function sheetOf(t: ReportTable, title: string[]): XlsxSheet {
  const cols = flatColumns(t);
  return {
    name: t.title,
    title,
    columns: cols.map((c) => ({ header: c.label, kind: c.kind })),
    rows: t.rows.map((r) => cols.map((c) => cellFor(r[c.key], c))),
    totals: t.totals ? cols.map((c) => cellFor(t.totals![c.key], c)) : undefined,
  };
}

function stamp(def: ReportDef, f: ReportFilters) {
  return def.period === "month" ? f.month : f.from === f.to ? f.from : `${f.from}-to-${f.to}`;
}

export async function exportReport(ctx: AppContext, key: string, sp: SearchParams, input: { format: string; table?: string | null }, now = new Date()): Promise<Result<ExportFile>> {
  const format = input.format === "csv" ? "csv" : input.format === "xlsx" ? "xlsx" : null;
  if (!format) return fail(400, "Pick Excel (xlsx) or CSV.");
  const res = await runReport(ctx, key, sp, now);
  if (!res.ok) return res;
  const { def, data, filters, mainTable } = res.data;
  const header = [
    `${data.title}`,
    `${data.periodLabel} · ${data.scopeLabel}`,
    data.filtersUsed.length ? `Filters: ${data.filtersUsed.join(" · ")}` : "Filters: none",
    `Downloaded ${fmtDate(istToday(now))} by ${ctx.user.name}`,
    ...data.notes,
  ];
  const base = `${def.key}-report-${stamp(def, filters)}`;
  let file: ExportFile;
  let tables: string[];
  if (format === "xlsx") {
    const sheets = data.tables.map((t) => sheetOf(t, header));
    tables = data.tables.map((t) => t.key);
    const body = writeXlsx(sheets, { title: data.title, author: ctx.user.name, when: now });
    file = { filename: `${base}.xlsx`, contentType: XLSX_CONTENT_TYPE, body, rows: data.tables.reduce((s, t) => s + t.rows.length, 0) };
  } else {
    const want = input.table || mainTable;
    const t = data.tables.find((x) => x.key === want);
    if (!t) return fail(404, "That table isn't in this report.");
    tables = [t.key];
    const cols = flatColumns(t);
    const fmt = (v: unknown, c: FlatCol): CsvCell => {
      const x = cellFor(v, c);
      return x as CsvCell;
    };
    const rows: CsvCell[][] = [cols.map((c) => c.label), ...t.rows.map((r) => cols.map((c) => fmt(r[c.key], c)))];
    if (t.totals) rows.push(cols.map((c) => fmt(t.totals![c.key], c)));
    file = { filename: `${base}${t.key === mainTable ? "" : `-${t.key}`}.csv`, contentType: "text/csv; charset=utf-8", body: toCsv(rows), rows: t.rows.length };
  }
  await writeAudit(ctx, "reports.export", "Report", def.key, {
    after: {
      report: def.key,
      format,
      tables,
      period: def.period === "month" ? filters.month : { from: filters.from, to: filters.to },
      filters: data.filtersUsed,
      scope: res.data.access.scope,
      payroll: def.needsPayroll ? res.data.access.payroll : undefined,
      rows: file.rows,
    },
  });
  return ok(file);
}
