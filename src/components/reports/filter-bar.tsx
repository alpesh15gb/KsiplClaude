// The common filter bar (spec §11.2): period, then legal entity, branch, department,
// employment type and the report's own status. A plain GET form, so it works without
// JavaScript and every filtered view has its own address. Server component.
import Link from "next/link";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import type { FilterOption, FilterOptions, ReportDef, ReportFilters } from "@/lib/services/reports/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type PeriodPreset = { label: string; href: string; active: boolean };

export function ReportFilterBar({
  def,
  filters,
  options,
  path,
  presets,
  monthNav,
  monthLabel,
  locked,
  clearHref,
  activeCount,
}: {
  def: ReportDef;
  filters: ReportFilters;
  options: FilterOptions;
  path: string;
  presets: PeriodPreset[];
  monthNav?: { prev: string; next: string | null };
  monthLabel?: string;
  /** People filters don't apply (auditor payroll totals). */
  locked?: boolean;
  clearHref: string;
  activeCount: number;
}) {
  const selects: { name: string; label: string; all: string; value?: string; list: FilterOption[] }[] = locked
    ? []
    : [
        { name: "entity", label: "Legal entity", all: "All legal entities", value: filters.legalEntityId, list: options.legalEntities },
        { name: "branch", label: "Branch or site", all: "All branches", value: filters.branchId, list: options.branches },
        { name: "dept", label: "Department", all: "All departments", value: filters.departmentId, list: options.departments },
        { name: "type", label: "Employment type", all: "All types", value: filters.employmentTypeId, list: options.employmentTypes },
      ].filter((s) => s.list.length > 1 || s.value);

  return (
    <Card>
      <form method="get" action={path} className="flex flex-col gap-3 p-4">
        {def.period === "range" ? (
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:pb-0" role="group" aria-label="Quick periods">
              {presets.map((p) => (
                <Link
                  key={p.label}
                  href={p.href}
                  aria-current={p.active ? "true" : undefined}
                  className={cn(
                    "inline-flex min-h-10 shrink-0 items-center rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors lg:min-h-9",
                    p.active ? "border-primary bg-primary-soft text-primary" : "border-border text-fg-muted hover:bg-subtle hover:text-fg",
                  )}
                >
                  {p.label}
                </Link>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3 lg:ml-auto lg:w-[22rem]">
              <div className="flex flex-col gap-1">
                <Label htmlFor="r-from">From</Label>
                <Input id="r-from" type="date" name="from" defaultValue={filters.from} required />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="r-to">To</Label>
                <Input id="r-to" type="date" name="to" defaultValue={filters.to} required />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            {monthNav && (
              <div className="flex items-center gap-1">
                <Link href={monthNav.prev} aria-label="Previous month" className="flex size-11 items-center justify-center rounded-[6px] border border-border hover:bg-subtle lg:size-10">
                  <ChevronLeft className="size-4" aria-hidden />
                </Link>
                <div className="min-w-36 px-1 text-center font-semibold">{monthLabel}</div>
                {monthNav.next ? (
                  <Link href={monthNav.next} aria-label="Next month" className="flex size-11 items-center justify-center rounded-[6px] border border-border hover:bg-subtle lg:size-10">
                    <ChevronRight className="size-4" aria-hidden />
                  </Link>
                ) : (
                  <span className="flex size-11 items-center justify-center rounded-[6px] border border-border text-muted lg:size-10" aria-hidden>
                    <ChevronRight className="size-4" />
                  </span>
                )}
              </div>
            )}
            <div className="flex flex-col gap-1">
              <Label htmlFor="r-month">{def.needsPayroll ? "Payroll month" : "Month"}</Label>
              <Input id="r-month" type="month" name="month" defaultValue={filters.month} className="w-44" required />
            </div>
          </div>
        )}

        {(selects.length > 0 || def.statuses) && (
          <details className="group rounded-[6px] border border-border" open={activeCount > 0 || undefined}>
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal className="size-4 text-fg-muted" aria-hidden />
              More filters
              {activeCount > 0 && <span className="rounded-full bg-primary-soft px-2 text-xs text-primary tnum">{activeCount} on</span>}
              <ChevronRight className="ml-auto size-4 text-fg-muted transition-transform group-open:rotate-90" aria-hidden />
            </summary>
            <div className="grid grid-cols-1 gap-3 border-t border-border p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {selects.map((s) => (
                <div key={s.name} className="flex flex-col gap-1">
                  <Label htmlFor={`r-${s.name}`}>{s.label}</Label>
                  <Select id={`r-${s.name}`} name={s.name} defaultValue={s.value ?? ""}>
                    <option value="">{s.all}</option>
                    {s.list.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </div>
              ))}
              {def.statuses && (
                <div className="flex flex-col gap-1">
                  <Label htmlFor="r-status">{def.key === "leave" ? "Requests" : "Show"}</Label>
                  <Select id="r-status" name="status" defaultValue={filters.status}>
                    {def.statuses.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
          </details>
        )}

        {locked && <p className="text-xs text-fg-muted">Totals always cover the whole company for your login, so branch and department filters are off.</p>}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit">Show report</Button>
          {activeCount > 0 && (
            <Button variant="tertiary" asChild>
              <Link href={clearHref}>Clear filters</Link>
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}
