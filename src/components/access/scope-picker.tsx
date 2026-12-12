"use client";

import * as React from "react";
import type { ScopeType } from "@prisma/client";
import { Search } from "lucide-react";
import { Field, Input, Select } from "@/components/ui/input";
import { SCOPE_TYPE_LABEL } from "@/lib/services/access-shared";
import type { AccessOptions } from "@/lib/services/access";
import { cn } from "@/lib/utils";

export type ScopeValue = { scopeType: ScopeType; scopeIds: string[] };

/** "Whole company / branches / departments / specific employees" with a searchable checklist. */
export function ScopePicker({
  value,
  onChange,
  options,
  label = "Covers",
  hint,
}: {
  value: ScopeValue;
  onChange: (v: ScopeValue) => void;
  options: Pick<AccessOptions, "branches" | "departments" | "employees">;
  label?: string;
  hint?: string;
}) {
  const [q, setQ] = React.useState("");
  const items =
    value.scopeType === "BRANCH"
      ? options.branches.map((b) => ({ id: b.id, label: b.name, sub: "" }))
      : value.scopeType === "DEPARTMENT"
        ? options.departments.map((d) => ({
            id: d.id,
            label: d.name,
            sub: "Includes sub-departments",
          }))
        : value.scopeType === "EMPLOYEES"
          ? options.employees.map((e) => ({
              id: e.id,
              label: e.name,
              sub: e.code,
            }))
          : [];
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? items.filter(
        (i) =>
          i.label.toLowerCase().includes(needle) ||
          i.sub.toLowerCase().includes(needle),
      )
    : items;
  const selected = new Set(value.scopeIds);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange({ ...value, scopeIds: [...next] });
  }

  return (
    <div className="flex flex-col gap-3">
      <Field label={label} htmlFor="scope-type" hint={hint}>
        <Select
          id="scope-type"
          value={value.scopeType}
          onChange={(e) => {
            setQ("");
            onChange({ scopeType: e.target.value as ScopeType, scopeIds: [] });
          }}
        >
          {(Object.keys(SCOPE_TYPE_LABEL) as ScopeType[]).map((t) => (
            <option key={t} value={t}>
              {SCOPE_TYPE_LABEL[t]}
            </option>
          ))}
        </Select>
      </Field>
      {value.scopeType !== "COMPANY" && (
        <div className="rounded-[10px] border border-border">
          <div className="relative border-b border-border p-2">
            <Search
              className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-fg-muted"
              aria-hidden
            />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search"
              aria-label="Search the list"
              className="h-10 pl-9 lg:h-9"
            />
          </div>
          <div
            className="max-h-60 overflow-y-auto py-1"
            role="group"
            aria-label={SCOPE_TYPE_LABEL[value.scopeType]}
          >
            {shown.length === 0 && (
              <p className="px-3 py-4 text-center text-sm text-fg-muted">
                Nothing matches “{q}”.
              </p>
            )}
            {shown.map((i) => (
              <label
                key={i.id}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm hover:bg-subtle",
                  selected.has(i.id) && "bg-primary-soft/60",
                )}
              >
                <input
                  type="checkbox"
                  className="size-5 accent-[var(--primary-600)]"
                  checked={selected.has(i.id)}
                  onChange={() => toggle(i.id)}
                />
                <span className="min-w-0 flex-1 truncate">{i.label}</span>
                {i.sub && (
                  <span className="shrink-0 text-xs text-fg-muted">
                    {i.sub}
                  </span>
                )}
              </label>
            ))}
          </div>
          <p className="border-t border-border px-3 py-2 text-xs text-fg-muted">
            {selected.size} picked
          </p>
        </div>
      )}
    </div>
  );
}
