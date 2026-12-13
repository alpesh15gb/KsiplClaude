// One report table in a card: sticky header and first column, sideways scroll on phones,
// numbers right-aligned in tabular figures, a bold totals row. Server component.
import { Download, FileSearch } from "lucide-react";
import type { ReportTable, ReportTile } from "@/lib/services/reports/types";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { formatCell, isNumeric } from "./format";

/** Rows drawn on screen; the download always has every row. */
export const SCREEN_ROWS = 300;

export function ReportTableCard({ table, csvHref, emptyAction }: { table: ReportTable; csvHref?: string; emptyAction?: React.ReactNode }) {
  const shown = table.rows.slice(0, SCREEN_ROWS);
  const [first, ...rest] = table.columns;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 px-4 pt-4 pb-3">
        <div className="min-w-0">
          <h2 className="text-[16px] leading-6 font-semibold lg:text-[15px]">{table.title}</h2>
          {table.description && <p className="text-xs text-fg-muted">{table.description}</p>}
        </div>
        <div className="flex items-center gap-3">
          {table.rows.length > 0 && <span className="text-xs text-fg-muted tnum">{table.rows.length.toLocaleString("en-IN")} {table.rows.length === 1 ? "row" : "rows"}</span>}
          {csvHref && table.rows.length > 0 && (
            <a href={csvHref} className="inline-flex min-h-9 items-center gap-1 rounded-[6px] px-2 text-xs font-medium text-primary hover:bg-primary-soft" aria-label={`Download ${table.title} as CSV`}>
              <Download className="size-3.5" aria-hidden /> CSV
            </a>
          )}
        </div>
      </div>
      {table.rows.length === 0 ? (
        <EmptyState icon={FileSearch} title={table.empty} action={emptyAction} className="border-t border-border py-10" />
      ) : (
        <>
          <div className="max-h-[70vh] overflow-auto border-t border-border">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th scope="col" className="sticky top-0 left-0 z-20 min-w-44 border-b border-border bg-subtle px-4 py-2.5 text-left text-[13px] font-medium whitespace-nowrap text-fg-muted">
                    {first.label}
                  </th>
                  {rest.map((c) => (
                    <th
                      key={c.key}
                      scope="col"
                      className={cn("sticky top-0 z-10 border-b border-border bg-subtle px-3 py-2.5 text-[13px] font-medium whitespace-nowrap text-fg-muted", isNumeric(c.kind) ? "text-right" : "text-left")}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i} className="group">
                    <th scope="row" className="sticky left-0 z-[5] border-b border-border bg-surface px-4 py-2.5 text-left font-normal group-hover:bg-subtle">
                      <div className="max-w-64 truncate font-medium">{formatCell(r[first.key], first.kind) || "—"}</div>
                      {first.sub && r[first.sub.key] && <div className="truncate text-xs text-fg-muted">{formatCell(r[first.sub.key])}</div>}
                    </th>
                    {rest.map((c) => (
                      <td key={c.key} className={cn("border-b border-border px-3 py-2.5 whitespace-nowrap group-hover:bg-subtle", isNumeric(c.kind) && "text-right tnum", c.wide && "text-fg-muted")}>
                        {formatCell(r[c.key], c.kind)}
                        {c.sub && r[c.sub.key] && <span className="block text-xs text-fg-muted">{formatCell(r[c.sub.key])}</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {table.totals && (
                <tfoot>
                  <tr>
                    <th scope="row" className="sticky bottom-0 left-0 z-20 border-t border-border bg-primary-soft px-4 py-2.5 text-left font-semibold">
                      {formatCell(table.totals[first.key]) || "Total"}
                    </th>
                    {rest.map((c) => (
                      <td key={c.key} className={cn("sticky bottom-0 z-10 border-t border-border bg-primary-soft px-3 py-2.5 font-semibold whitespace-nowrap", isNumeric(c.kind) && "text-right tnum")}>
                        {table.totals![c.key] === undefined ? "" : formatCell(table.totals![c.key], c.kind)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {table.rows.length > SCREEN_ROWS && (
            <p className="border-t border-border px-4 py-2.5 text-xs text-fg-muted">
              Showing the first {SCREEN_ROWS} of {table.rows.length.toLocaleString("en-IN")} rows. Download to Excel for every row.
            </p>
          )}
        </>
      )}
    </Card>
  );
}

const TILE_TONE: Record<string, string> = {
  primary: "border-transparent bg-primary-soft",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
  info: "text-info",
};

/** Summary tiles at the top of a report: the answer first (ui-guide §1.7). */
export function ReportTiles({ tiles }: { tiles: ReportTile[] }) {
  if (!tiles.length) return null;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {tiles.map((t, i) => (
        <div key={t.label} className={cn("rounded-[10px] border border-border bg-surface shadow-card p-4", t.tone === "primary" && TILE_TONE.primary, i === 0 && tiles.length % 2 === 1 && "col-span-2 sm:col-span-1")}>
          <p className="text-xs text-fg-muted">{t.label}</p>
          <p className={cn("mt-1 text-[22px] leading-7 font-semibold tnum", t.tone && t.tone !== "primary" && TILE_TONE[t.tone])}>{t.value}</p>
          {t.hint && <p className="mt-0.5 text-xs text-fg-muted">{t.hint}</p>}
        </div>
      ))}
    </div>
  );
}
