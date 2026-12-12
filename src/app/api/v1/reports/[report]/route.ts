import { ApiError, ok } from "@/lib/api/http";
import { authed } from "@/lib/api/auth";
import { runReport } from "@/lib/services/reports";

// GET /api/v1/reports/{key}?from=&to=&month=&entity=&branch=&dept=&type=&status=
// One report with the same filters, access checks and salary rules as the web page:
// tiles, tables (columns + rows + totals), notes, and the filter choices for pickers.
export const GET = authed<{ report: string }>(["reports.team", "reports.all", "reports.payroll"], async (req, { ctx, params }) => {
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const r = await runReport(ctx, params.report, sp);
  if (!r.ok) throw new ApiError(r.status === 403 ? 403 : r.status === 404 ? 404 : 400, r.status === 403 ? "forbidden" : r.status === 404 ? "not_found" : "validation_failed", r.error);
  const v = r.data;
  return ok({
    report: { key: v.def.key, title: v.def.title, area: v.def.area, period: v.def.period },
    periodLabel: v.data.periodLabel,
    scopeLabel: v.data.scopeLabel,
    filtersUsed: v.data.filtersUsed,
    filtersLocked: v.filtersLocked,
    filters: v.filters,
    options: v.options,
    tiles: v.data.tiles,
    tables: v.data.tables,
    mainTable: v.mainTable,
    notes: v.data.notes,
  });
});
