"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarRange, Loader2, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { buildHref, type QueryRecord } from "./report-shared";

type Option = { value: string; label: string };

export const PERIODS: { key: string; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "this_week", label: "This week" },
  { key: "last_week", label: "Last week" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "custom", label: "Custom" },
];

/** Period chips + custom range. Used by the board and the roll-up. */
export function PeriodPicker({ path, query, today, className }: { path: string; query: QueryRecord; today: string; className?: string }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const period = query.period ?? "today";
  const [from, setFrom] = React.useState(query.from ?? today);
  const [to, setTo] = React.useState(query.to ?? today);
  const rangeKey = `${query.from ?? ""}|${query.to ?? ""}|${today}`;
  const [seenRange, setSeenRange] = React.useState(rangeKey);
  if (seenRange !== rangeKey) {
    setSeenRange(rangeKey);
    setFrom(query.from ?? today);
    setTo(query.to ?? today);
  }

  const go = (patch: Record<string, string | null>) => start(() => router.push(buildHref(path, query, patch), { scroll: false }));

  return (
    <div className={cn("flex flex-col gap-2", className)} aria-busy={pending}>
      <div role="group" aria-label="Period" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:flex-wrap sm:px-0">
        {PERIODS.map((p) => {
          const active = p.key === period;
          return (
            <button
              key={p.key}
              type="button"
              aria-pressed={active}
              onClick={() => (p.key === "custom" ? go({ period: "custom", from: query.from ?? today, to: query.to ?? today }) : go({ period: p.key === "today" ? null : p.key, from: null, to: null }))}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors",
                active ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-fg-muted hover:border-primary/40 hover:text-fg",
              )}
            >
              {p.key === "custom" && <CalendarRange className="size-3.5" aria-hidden />}
              {p.label}
            </button>
          );
        })}
        {pending && <Loader2 className="my-auto size-4 shrink-0 animate-spin text-fg-muted" aria-label="Updating" />}
      </div>
      {period === "custom" && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (from && to) go({ period: "custom", from: from <= to ? from : to, to: from <= to ? to : from });
          }}
        >
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
            From
            <Input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} className="h-10 w-[160px] text-sm" required />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-fg-muted">
            To
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-10 w-[160px] text-sm" required />
          </label>
          <Button type="submit" variant="secondary" size="sm" className="h-10">
            Show
          </Button>
        </form>
      )}
    </div>
  );
}

export type FilterSet = {
  projects: Option[];
  categories: Option[];
  people: Option[];
  priorities: Option[];
};

/** Board filters: scope toggle, project, category, priority, person, "Assigned by me". */
export function ReportFilters({
  path,
  query,
  options,
  showScope,
  showMine,
}: {
  path: string;
  query: QueryRecord;
  options: FilterSet;
  showScope: boolean;
  showMine: boolean;
}) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [open, setOpen] = React.useState(false);
  const go = (patch: Record<string, string | null>) => start(() => router.push(buildHref(path, query, patch), { scroll: false }));

  const active: { key: string; label: string }[] = [];
  const label = (list: Option[], v?: string) => list.find((o) => o.value === v)?.label ?? "";
  if (query.project) active.push({ key: "project", label: label(options.projects, query.project) || "Project" });
  if (query.category) active.push({ key: "category", label: label(options.categories, query.category) || "Category" });
  if (query.priority) active.push({ key: "priority", label: `${label(options.priorities, query.priority)} priority` });
  if (query.person) active.push({ key: "person", label: label(options.people, query.person) || "Person" });
  if (query.mine) active.push({ key: "mine", label: "Assigned by me" });

  const selects = (
    <>
      {options.projects.length > 0 && (
        <FilterSelect label="Project or site" value={query.project} options={options.projects} all="All projects" onChange={(v) => go({ project: v })} />
      )}
      {options.categories.length > 0 && (
        <FilterSelect label="Category" value={query.category} options={options.categories} all="All categories" onChange={(v) => go({ category: v })} />
      )}
      <FilterSelect label="Priority" value={query.priority} options={options.priorities} all="Any priority" onChange={(v) => go({ priority: v })} />
      {options.people.length > 1 && <FilterSelect label="Person" value={query.person} options={options.people} all="Everyone" onChange={(v) => go({ person: v })} />}
      {showMine && <Checkbox label="Assigned by me" checked={!!query.mine} onChange={(e) => go({ mine: e.target.checked ? "1" : null })} className="min-h-10 whitespace-nowrap" />}
    </>
  );

  return (
    <div className="flex flex-col gap-2" aria-busy={pending}>
      <div className="flex flex-wrap items-center gap-2">
        {showScope && (
          <Segmented
            label="Whose tasks"
            value={query.scope === "all" ? "all" : "direct"}
            items={[
              { key: "direct", label: "Direct reports", onSelect: () => go({ scope: null, person: null }) },
              { key: "all", label: "Whole team", onSelect: () => go({ scope: "all", person: null }) },
            ]}
          />
        )}
        <div className="hidden flex-wrap items-center gap-2 lg:flex">{selects}</div>
        <Button type="button" variant="secondary" size="sm" className="h-11 lg:hidden" onClick={() => setOpen(true)}>
          <SlidersHorizontal /> Filters
          {active.length ? <span className="tnum rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-white">{active.length}</span> : null}
        </Button>
        {pending && <Loader2 className="size-4 animate-spin text-fg-muted" aria-label="Updating" />}
      </div>

      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {active.map((a) => (
            <button
              key={a.key}
              type="button"
              onClick={() => go({ [a.key]: null })}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-3 text-xs font-medium text-primary hover:border-primary"
              aria-label={`Remove filter ${a.label}`}
            >
              {a.label}
              <X className="size-3.5" aria-hidden />
            </button>
          ))}
          <button type="button" onClick={() => go({ project: null, category: null, priority: null, person: null, mine: null })} className="h-8 px-2 text-xs font-medium text-fg-muted hover:text-fg">
            Clear all
          </button>
        </div>
      )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          title="Filters"
          footer={
            <Button className="w-full" onClick={() => setOpen(false)}>
              Show results
            </Button>
          }
        >
          <div className="flex flex-col gap-4 [&_select]:w-full">{selects}</div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function FilterSelect({ label, value, options, all, onChange }: { label: string; value?: string; options: Option[]; all: string; onChange: (v: string | null) => void }) {
  const id = React.useId();
  return (
    <>
      <Field label={label} htmlFor={id} className="lg:hidden">
        <Select id={id} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">{all}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
      <Select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className={cn("hidden h-10 w-auto max-w-[220px] text-sm lg:block", value && "border-primary text-primary")}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </>
  );
}
