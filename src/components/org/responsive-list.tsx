"use client";

import * as React from "react";
import { ChevronRight, Search } from "lucide-react";
import { fieldBase, Select } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type Column<T> = { key: string; header: React.ReactNode; cell: (row: T) => React.ReactNode; className?: string; headerClassName?: string };

/**
 * Table on desktop (≥1024px), tappable card list on phones and tablets
 * (ui-guide: "Tables become card lists on phones").
 */
export function ResponsiveList<T>({
  rows,
  columns,
  getKey,
  mobile,
  onRowClick,
  rowLabel,
  empty,
  rowClassName,
}: {
  rows: T[];
  columns: Column<T>[];
  getKey: (row: T) => string;
  mobile: (row: T) => { title: React.ReactNode; subtitle?: React.ReactNode; meta?: React.ReactNode; trailing?: React.ReactNode; leading?: React.ReactNode };
  onRowClick?: (row: T) => void;
  /** Screen-reader label for the row's action, e.g. "Edit Pune Head Office". */
  rowLabel?: (row: T) => string;
  empty?: React.ReactNode;
  rowClassName?: (row: T) => string | undefined;
}) {
  if (rows.length === 0) return <Card>{empty}</Card>;
  return (
    <>
      <Card className="hidden overflow-hidden lg:block">
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              {columns.map((c) => (
                <TH key={c.key} className={c.headerClassName}>
                  {c.header}
                </TH>
              ))}
              {onRowClick && <TH className="w-10"><span className="sr-only">Open</span></TH>}
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR
                key={getKey(r)}
                className={cn(onRowClick && "cursor-pointer", rowClassName?.(r))}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
              >
                {columns.map((c) => (
                  <TD key={c.key} className={c.className}>
                    {c.cell(r)}
                  </TD>
                ))}
                {onRowClick && (
                  <TD className="w-10 pr-3">
                    <button
                      type="button"
                      className="rounded p-1.5 text-fg-muted hover:bg-subtle hover:text-fg"
                      aria-label={rowLabel?.(r) ?? "Open"}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRowClick(r);
                      }}
                    >
                      <ChevronRight className="size-4" />
                    </button>
                  </TD>
                )}
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
      <Card className="divide-y divide-border lg:hidden">
        {rows.map((r) => {
          const m = mobile(r);
          const inner = (
            <>
              {m.leading}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{m.title}</div>
                {m.subtitle && <div className="truncate text-xs text-fg-muted">{m.subtitle}</div>}
                {m.meta && <div className="mt-1 flex flex-wrap items-center gap-1.5">{m.meta}</div>}
              </div>
              {m.trailing}
              {onRowClick && <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />}
            </>
          );
          return onRowClick ? (
            <button
              key={getKey(r)}
              type="button"
              onClick={() => onRowClick(r)}
              aria-label={rowLabel?.(r)}
              className={cn("flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-subtle/60", rowClassName?.(r))}
            >
              {inner}
            </button>
          ) : (
            <div key={getKey(r)} className={cn("flex min-h-14 items-center gap-3 px-4 py-3", rowClassName?.(r))}>
              {inner}
            </div>
          );
        })}
      </Card>
    </>
  );
}

export function ActivePill({ active }: { active: boolean }) {
  return active ? <StatusPill tone="success">Active</StatusPill> : <StatusPill tone="neutral">Inactive</StatusPill>;
}

/** "12 people" with a quiet dash for zero. */
export function Headcount({ n, className }: { n: number; className?: string }) {
  return <span className={cn("tnum", n === 0 && "text-fg-muted", className)}>{n === 0 ? "—" : `${n} ${n === 1 ? "person" : "people"}`}</span>;
}

/** Search box + filters row above a list. */
export function ListToolbar({ children, count }: { children: React.ReactNode; count?: string }) {
  return (
    <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      {children}
      {count && <span className="text-sm text-fg-muted sm:ml-auto">{count}</span>}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <div className="relative sm:w-72">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cn(fieldBase, "h-12 pl-9 lg:h-10")}
      />
    </div>
  );
}

export function FilterSelect({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: { value: string; label: string }[] }) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="sm:w-48">
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

/** Case-insensitive match of a query against several strings. */
export function matches(q: string, ...fields: (string | null | undefined)[]) {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return fields.some((f) => f?.toLowerCase().includes(s));
}
