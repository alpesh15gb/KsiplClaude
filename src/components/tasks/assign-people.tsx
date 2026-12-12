"use client";

// People picker for assigning and reassigning (spec §7.4 A–B): Recent chips,
// group chips (Whole team, Department, Site), search, multi or single select.
// Lists only people in the actor's scope; large scopes search on the server.
import * as React from "react";
import { Check, Search, Users, X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { fieldBase } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { PeopleGroup, PersonOption } from "@/lib/services/tasks/ui-tasks";
import { searchPeopleAction } from "@/app/(app)/tasks/actions";
import { ChipRow, TaskChip } from "./task-ui";

export type PeopleSource = {
  people: PersonOption[];
  recentIds: string[];
  groups: PeopleGroup[];
  searchRemote: boolean;
  total: number;
};

const sub = (p: PersonOption) => [p.designation, p.department].filter(Boolean).join(" · ") || p.code;

function matches(p: PersonOption, q: string) {
  const s = q.toLowerCase();
  return p.name.toLowerCase().includes(s) || p.code.toLowerCase().includes(s) || (p.designation ?? "").toLowerCase().includes(s);
}

export function AssignPeople({
  source,
  selected,
  onChange,
  single,
  excludeIds = [],
  error,
  inputId = "assign-people-search",
  extraKnown = [],
}: {
  source: PeopleSource;
  selected: string[];
  onChange: (ids: string[]) => void;
  single?: boolean;
  excludeIds?: string[];
  error?: string;
  inputId?: string;
  /** People that may be selected but aren't in the local list (e.g. from a template). */
  extraKnown?: PersonOption[];
}) {
  const [q, setQ] = React.useState("");
  const [found, setFound] = React.useState<PersonOption[] | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [known, setKnown] = React.useState<Map<string, PersonOption>>(() => new Map([...source.people, ...extraKnown].map((p) => [p.id, p])));
  const exclude = React.useMemo(() => new Set(excludeIds), [excludeIds]);
  const sel = React.useMemo(() => new Set(selected), [selected]);

  // Remote search for company-wide scopes.
  React.useEffect(() => {
    if (!source.searchRemote) return;
    const term = q.trim();
    if (term.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      setSearching(true);
      const r = await searchPeopleAction(term);
      if (!live) return;
      setSearching(false);
      if (r.ok) {
        setFound(r.data);
        setKnown((m) => {
          const n = new Map(m);
          for (const p of r.data) n.set(p.id, p);
          return n;
        });
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, source.searchRemote]);

  const toggle = (id: string) => {
    if (single) onChange(sel.has(id) ? [] : [id]);
    else onChange(sel.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  const toggleGroup = (g: PeopleGroup) => {
    const ids = g.ids.filter((id) => !exclude.has(id));
    const allIn = ids.every((id) => sel.has(id));
    if (allIn) onChange(selected.filter((id) => !ids.includes(id)));
    else onChange([...new Set([...selected, ...ids])].slice(0, 200));
  };

  const term = q.trim();
  const local = source.people.filter((p) => !exclude.has(p.id));
  const list =
    source.searchRemote && term.length >= 2 ? (found ?? []).filter((p) => !exclude.has(p.id)) : term ? local.filter((p) => matches(p, term)) : local;
  const recent = source.recentIds.map((id) => known.get(id)).filter((p): p is PersonOption => !!p && !exclude.has(p.id));
  const chosen = selected.map((id) => known.get(id)).filter((p): p is PersonOption => !!p);

  return (
    <div className="flex flex-col gap-3">
      {chosen.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Picked">
          {chosen.map((p) => (
            <li key={p.id}>
              <span className="inline-flex min-h-10 items-center gap-2 rounded-full border border-primary/40 bg-primary-soft py-1 pr-1 pl-1 text-sm font-medium text-primary">
                <Avatar name={p.name} src={p.photoUrl} size={26} />
                <span className="max-w-[10rem] truncate">{p.name}</span>
                <button type="button" onClick={() => toggle(p.id)} aria-label={`Remove ${p.name}`} className="flex size-8 items-center justify-center rounded-full hover:bg-primary/10">
                  <X className="size-4" />
                </button>
              </span>
            </li>
          ))}
          {!single && chosen.length > 2 && (
            <li>
              <button type="button" onClick={() => onChange([])} className="min-h-10 px-2 text-sm text-fg-muted hover:text-fg">
                Clear all
              </button>
            </li>
          )}
        </ul>
      )}

      {recent.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-fg-muted">Recent</span>
          <ChipRow label="Recent people">
            {recent.map((p) => (
              <TaskChip key={p.id} selected={sel.has(p.id)} onClick={() => toggle(p.id)} className="pl-1.5">
                <Avatar name={p.name} src={p.photoUrl} size={24} />
                {p.name.split(" ")[0]}
                {sel.has(p.id) && <Check className="size-3.5" aria-hidden />}
              </TaskChip>
            ))}
          </ChipRow>
        </div>
      )}

      {!single && source.groups.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-fg-muted">Groups</span>
          <ChipRow label="Groups">
            {source.groups.map((g) => {
              const ids = g.ids.filter((id) => !exclude.has(id));
              const allIn = ids.length > 0 && ids.every((id) => sel.has(id));
              return (
                <TaskChip key={g.key} selected={allIn} onClick={() => toggleGroup(g)}>
                  <Users className="size-4" aria-hidden />
                  {g.label}
                  <span className="text-xs opacity-70 tnum">{ids.length}</span>
                </TaskChip>
              );
            })}
          </ChipRow>
        </div>
      )}

      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
        <input
          id={inputId}
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            if (e.target.value.trim().length < 2) setFound(null);
          }}
          placeholder={source.searchRemote ? `Search ${source.total.toLocaleString("en-IN")} people by name or code` : "Search by name or code"}
          aria-invalid={!!error}
          className={cn(fieldBase, "h-12 pl-9 lg:h-10")}
          autoComplete="off"
        />
      </div>
      {error && <p className="-mt-1 text-xs text-danger">{error}</p>}

      <div className="max-h-72 overflow-y-auto rounded-[10px] border border-border">
        {list.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-fg-muted">
            {searching
              ? "Searching…"
              : source.searchRemote && term.length < 2 && local.length === 0
                ? "Type at least 2 letters to find someone."
                : term
                  ? `No one in your team matches "${term}".`
                  : "Nobody is in your team yet."}
          </p>
        ) : (
          <ul role="listbox" aria-multiselectable={!single} aria-label="People" className="divide-y divide-border">
            {list.slice(0, 200).map((p) => {
              const on = sel.has(p.id);
              return (
                <li key={p.id} role="option" aria-selected={on}>
                  <button type="button" onClick={() => toggle(p.id)} className={cn("flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-subtle", on && "bg-primary-soft/60")}>
                    <Avatar name={p.name} src={p.photoUrl} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-fg-muted">{sub(p)}</span>
                    </span>
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center border-2 transition-colors",
                        single ? "rounded-full" : "rounded-[5px]",
                        on ? "border-primary bg-primary text-white" : "border-border",
                      )}
                    >
                      {on && <Check className="size-3.5" strokeWidth={3} />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {source.searchRemote && term.length < 2 && local.length > 0 && (
          <p className="border-t border-border px-4 py-2 text-xs text-fg-muted">Showing your team. Type 2 or more letters to search everyone.</p>
        )}
      </div>
    </div>
  );
}
