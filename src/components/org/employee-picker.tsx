"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { fieldBase } from "@/components/ui/input";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { searchEmployeesAction } from "@/app/(app)/organization/actions";
import { useFormState } from "./action-form";

export type PickedEmployee = { id: string; name: string; code: string; designation?: string | null };

/**
 * Search-as-you-type picker over active employees. Submits the chosen id in a
 * hidden input called `name` (empty when cleared).
 */
export function EmployeePicker({
  name,
  defaultValue,
  placeholder = "Search by name or employee code",
  onChange,
  id,
}: {
  name: string;
  defaultValue?: PickedEmployee | null;
  placeholder?: string;
  onChange?: (e: PickedEmployee | null) => void;
  id?: string;
}) {
  const { errors, readOnly } = useFormState();
  const [value, setValue] = React.useState<PickedEmployee | null>(defaultValue ?? null);
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [results, setResults] = React.useState<PickedEmployee[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const listId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await searchEmployeesAction(q);
      if (!cancelled) {
        setResults(r.ok ? r.data : []);
        setActive(0);
        setLoading(false);
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open]);

  const choose = (e: PickedEmployee | null) => {
    setValue(e);
    onChange?.(e);
    setOpen(false);
    setQ("");
  };

  return (
    <div className="relative">
      <input type="hidden" name={name} value={value?.id ?? ""} />
      {value ? (
        <div className={cn(fieldBase, "flex h-12 items-center gap-2 lg:h-10")}>
          <Avatar name={value.name} size={24} />
          <span className="min-w-0 flex-1 truncate">
            {value.name} <span className="text-xs text-fg-muted">{value.code}</span>
          </span>
          {!readOnly && (
            <button type="button" onClick={() => choose(null)} className="-mr-1 rounded p-2 text-fg-muted hover:bg-subtle" aria-label={`Clear ${value.name}`}>
              <X className="size-4" />
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            id={id ?? `f-${name}`}
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-invalid={!!errors[name]}
            autoComplete="off"
            disabled={readOnly}
            className={cn(fieldBase, "h-12 pl-9 lg:h-10")}
            placeholder={placeholder}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                if (results[active]) choose(results[active]);
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
          />
          {open && (
            <ul id={listId} role="listbox" className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-[6px] border border-border bg-surface py-1 shadow-lg">
              {loading && results.length === 0 ? (
                <li className="px-3 py-3 text-sm text-fg-muted">Searching…</li>
              ) : results.length === 0 ? (
                <li className="px-3 py-3 text-sm text-fg-muted">{q ? `No active employee matches "${q}".` : "No active employees yet."}</li>
              ) : (
                results.map((r, i) => (
                  <li
                    key={r.id}
                    role="option"
                    aria-selected={i === active}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(r);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={cn("flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2", i === active && "bg-primary-soft")}
                  >
                    <Avatar name={r.name} size={28} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{r.name}</div>
                      <div className="truncate text-xs text-fg-muted">
                        {r.code}
                        {r.designation ? ` · ${r.designation}` : ""}
                      </div>
                    </div>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
