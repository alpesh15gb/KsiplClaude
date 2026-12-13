"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type PickerOption = { id: string; name: string; code: string; designation: string | null };

/** Searchable person picker (name or code). Results show inline, which works well on phones. */
export function EmployeePicker({
  id,
  options,
  value,
  onChange,
  placeholder = "Search by name or code",
  invalid,
  noneLabel,
}: {
  id?: string;
  options: PickerOption[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  invalid?: boolean;
  /** When set, offers an explicit "no one" choice with this label. */
  noneLabel?: string;
}) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [hi, setHi] = React.useState(0);
  const selected = options.find((o) => o.id === value);

  const matches = React.useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return options.slice(0, 6);
    return options.filter((o) => o.name.toLowerCase().includes(s) || o.code.toLowerCase().includes(s)).slice(0, 8);
  }, [q, options]);

  if (selected && !open) {
    return (
      <div className={cn("flex min-h-12 items-center gap-3 rounded-[6px] border border-border bg-surface px-3 py-2 lg:min-h-10", invalid && "border-danger")}>
        <Avatar name={selected.name} size={32} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{selected.name}</div>
          <div className="truncate text-xs text-fg-muted">
            {[selected.designation, selected.code].filter(Boolean).join(" · ")}
          </div>
        </div>
        <button
          type="button"
          className="min-h-9 rounded-md px-2 text-sm font-medium text-primary hover:bg-primary-soft"
          onClick={() => {
            setOpen(true);
            setQ("");
          }}
        >
          Change
        </button>
        {noneLabel !== undefined && (
          <button type="button" className="rounded-md p-2 text-fg-muted hover:bg-subtle" aria-label="Clear" onClick={() => onChange("")}>
            <X className="size-4" />
          </button>
        )}
      </div>
    );
  }

  const pick = (oid: string) => {
    onChange(oid);
    setOpen(false);
    setQ("");
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
        <Input
          id={id}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setHi(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHi((h) => Math.min(h + 1, matches.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setHi((h) => Math.max(h - 1, 0));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (matches[hi]) pick(matches[hi].id);
            } else if (e.key === "Escape") setOpen(false);
          }}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          className="pl-9"
        />
      </div>
      {open && (
        <ul role="listbox" className="max-h-72 overflow-y-auto rounded-[6px] border border-border bg-surface py-1 shadow-sm">
          {noneLabel !== undefined && (
            <li>
              <button type="button" className="flex min-h-11 w-full items-center px-3 text-left text-sm text-fg-muted hover:bg-subtle" onClick={() => pick("")}>
                {noneLabel}
              </button>
            </li>
          )}
          {matches.length === 0 && <li className="px-3 py-3 text-sm text-fg-muted">No one matches “{q}”.</li>}
          {matches.map((o, i) => (
            <li key={o.id} role="option" aria-selected={i === hi}>
              <button
                type="button"
                onMouseEnter={() => setHi(i)}
                onClick={() => pick(o.id)}
                className={cn("flex min-h-12 w-full items-center gap-3 px-3 py-1.5 text-left", i === hi && "bg-subtle")}
              >
                <Avatar name={o.name} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{o.name}</span>
                  <span className="block truncate text-xs text-fg-muted">{[o.designation, o.code].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
            </li>
          ))}
          {selected && (
            <li>
              <button type="button" className="flex min-h-11 w-full items-center px-3 text-left text-sm text-primary hover:bg-subtle" onClick={() => setOpen(false)}>
                Keep {selected.name}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
