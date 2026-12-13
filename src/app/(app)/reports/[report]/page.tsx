// One report (ui-guide §7.12): the common filter bar, summary tiles, then the tables,
// with Excel (every table) and CSV (one table) downloads that use the same filters.
import Link from "next/link";
import { notFound, forbidden } from "next/navigation";
import { FileSpreadsheet, FileText, Info } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { runReport } from "@/lib/services/reports";
import { addMonthsIso, filtersToQuery, fmtMonth, istToday, monthEndIso, type SearchParams } from "@/lib/services/reports/common";
import { REPORT_BY_KEY, isReportKey, type ReportDef, type ReportFilters } from "@/lib/services/reports/types";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/misc";
import { ReportFilterBar, type PeriodPreset } from "@/components/reports/filter-bar";
import { ReportTableCard, ReportTiles } from "@/components/reports/report-table";

type Props = { params: Promise<{ report: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata({ params }: Props) {
  const { report } = await params;
  return { title: isReportKey(report) ? REPORT_BY_KEY[report].title : "Reports" };
}

/** Quick periods for date-range reports: this month, last month, this and last financial year. */
function presets(def: ReportDef, f: ReportFilters, path: string): PeriodPreset[] {
  const today = istToday();
  const month = today.slice(0, 7);
  const last = addMonthsIso(month, -1);
  const fyStartYear = Number(today.slice(5, 7)) >= 4 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;
  const list = [
    { label: "This month", from: `${month}-01`, to: today },
    { label: "Last month", from: `${last}-01`, to: monthEndIso(last) },
    { label: "Last 3 months", from: `${addMonthsIso(month, -2)}-01`, to: today },
    { label: "This financial year", from: `${fyStartYear}-04-01`, to: today },
    { label: "Last financial year", from: `${fyStartYear - 1}-04-01`, to: `${fyStartYear}-03-31` },
  ];
  return list.map((p) => ({
    label: p.label,
    href: `${path}${filtersToQuery({ ...f, from: p.from, to: p.to }, def)}`,
    active: f.from === p.from && f.to === p.to,
  }));
}

export default async function ReportPage({ params, searchParams }: Props) {
  const { report } = await params;
  const ctx = await requireRoute(`/reports/${report}`);
  const sp = await searchParams;
  const res = await runReport(ctx, report, sp);
  if (!res.ok) {
    if (res.status === 404) notFound();
    forbidden();
  }
  const { def, data, filters, options, filtersLocked, mainTable } = res.data;
  const path = `/reports/${def.key}`;
  const periodOnly: ReportFilters = { ...filters, legalEntityId: undefined, branchId: undefined, departmentId: undefined, employmentTypeId: undefined, status: def.statuses?.[0].value };
  const clearHref = `${path}${filtersToQuery(periodOnly, def)}`;
  const activeCount =
    [filters.legalEntityId, filters.branchId, filters.departmentId, filters.employmentTypeId].filter(Boolean).length +
    (def.statuses && filters.status && filters.status !== def.statuses[0].value ? 1 : 0);

  const thisMonth = istToday().slice(0, 7);
  const monthNav =
    def.period === "month"
      ? {
          prev: `${path}${filtersToQuery({ ...filters, month: addMonthsIso(filters.month, -1), monthGiven: true }, def)}`,
          next: filters.month < thisMonth ? `${path}${filtersToQuery({ ...filters, month: addMonthsIso(filters.month, 1), monthGiven: true }, def)}` : null,
        }
      : undefined;

  const exportHref = (format: "xlsx" | "csv", table?: string) => `${path}/export${filtersToQuery(filters, def, table ? { format, table } : { format })}`;
  const hasRows = data.tables.some((t) => t.rows.length > 0);
  const clearAction =
    activeCount > 0 ? (
      <Button variant="secondary" size="sm" asChild>
        <Link href={clearHref}>Clear filters</Link>
      </Button>
    ) : undefined;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        className="mb-0 lg:mb-0"
        back={
          <Link href="/reports" className="mb-1 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-primary">
            <span aria-hidden>‹</span> Reports
          </Link>
        }
        title={data.title}
        description={
          <>
            {data.periodLabel} · {data.scopeLabel}
          </>
        }
        actions={
          hasRows ? (
            <>
              <Button variant="secondary" asChild>
                <a href={exportHref("xlsx")} download>
                  <FileSpreadsheet aria-hidden /> Excel
                </a>
              </Button>
              <Button variant="secondary" asChild>
                <a href={exportHref("csv")} download>
                  <FileText aria-hidden /> CSV
                </a>
              </Button>
            </>
          ) : undefined
        }
      />

      <ReportFilterBar
        def={def}
        filters={filters}
        options={options}
        path={path}
        presets={def.period === "range" ? presets(def, filters, path) : []}
        monthNav={monthNav}
        monthLabel={fmtMonth(filters.month)}
        locked={filtersLocked}
        clearHref={clearHref}
        activeCount={activeCount}
      />

      {data.filtersUsed.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Filters in use">
          {data.filtersUsed.map((f) => (
            <li key={f} className="rounded-full bg-subtle px-2.5 py-1 text-xs text-fg-muted">
              {f}
            </li>
          ))}
        </ul>
      )}

      {data.tiles.length > 0 && <ReportTiles tiles={data.tiles} />}

      {data.notes.length > 0 && (
        <div className="flex gap-2 rounded-[6px] border border-border bg-info-soft/40 px-3 py-2.5 text-sm text-fg-muted">
          <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          <div className="flex flex-col gap-1">
            {data.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </div>
        </div>
      )}

      {data.tables.map((t) => (
        <ReportTableCard key={t.key} table={t} csvHref={data.tables.length > 1 || t.key !== mainTable ? exportHref("csv", t.key) : undefined} emptyAction={clearAction} />
      ))}
    </div>
  );
}
