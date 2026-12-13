"use client";

import * as React from "react";
import { Search } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

export type SearchPerson = { id: string; name: string; designation: string | null; department: string | null; photoUrl: string | null };

/**
 * Type-ahead person finder used by the org chart (desktop and phone). Asks the
 * server (the chart loads lazily, so not everyone is on the page).
 */
export function PersonSearch({
  search,
  onPick,
  className,
}: {
  search: (q: string) => Promise<SearchPerson[]>;
  onPick: (id: string) => void;
  className?: string;
}) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const [results, setResults] = React.useState<SearchPerson[]>([]);
  const [loading, setLoading] = React.useState(false);
  const listId = React.useId();
  const term = q.trim();
  const reqId = React.useRef(0);

  React.useEffect(() => {
    const id = ++reqId.current;
    if (!term) return;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await search(term);
        if (id === reqId.current) setResults(r);
      } catch {
        if (id === reqId.current) setResults([]);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [term, search]);

  const pick = (id: string) => {
    onPick(id);
    setQ("");
    setOpen(false);
    setActive(0);
  };

  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
      <input
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="Find a person"
        value={q}
        placeholder="Find a person"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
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
          } else if (e.key === "Enter" && results[active]) {
            e.preventDefault();
            pick(results[active].id);
          } else if (e.key === "Escape") setOpen(false);
        }}
        className="h-12 w-full rounded-[6px] border border-border bg-surface pr-3 pl-9 placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none lg:h-10"
      />
      {open && term && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-[10px] border border-border bg-surface p-1 shadow-lg">
          {results.length === 0 && <li className="px-3 py-4 text-center text-sm text-fg-muted">{loading ? "Searching…" : `No one matches “${term}”.`}</li>}
          {results.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p.id)}
                onMouseEnter={() => setActive(i)}
                className={cn("flex min-h-12 w-full items-center gap-3 rounded-md px-2 text-left", i === active && "bg-subtle")}
              >
                <Avatar name={p.name} src={p.photoUrl} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block truncate text-xs text-fg-muted">{[p.designation, p.department].filter(Boolean).join(" · ") || "—"}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
