"use client";

import * as React from "react";
import { Check, Search, Ban } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type PickerOption = {
  id: string;
  name: string;
  subtitle?: string | null;
  meta?: string | null;
  /** When set, the option is shown greyed out with this explanation. */
  blockedReason?: string | null;
  tag?: { text: string; tone: "warning" | "danger" | "neutral" } | null;
};

/**
 * Searchable list picker for people. Blocked options are hidden until the
 * user searches, then shown greyed with the reason (e.g. a reporting loop).
 */
export function PersonPicker({
  options,
  value,
  onChange,
  placeholder = "Search by name, designation or department",
  emptyOption,
  hiddenNote,
  autoFocus,
  id,
}: {
  options: PickerOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  placeholder?: string;
  /** Optional "nobody" choice, e.g. "No dotted-line manager". */
  emptyOption?: { label: string; description?: string };
  /** Shown under the list when blocked options are hidden. */
  hiddenNote?: (count: number) => string;
  autoFocus?: boolean;
  id?: string;
}) {
  const [q, setQ] = React.useState("");
  const term = q.trim().toLowerCase();
  const match = (o: PickerOption) =>
    !term || [o.name, o.subtitle, o.meta].some((s) => s?.toLowerCase().includes(term));
  const allowed = options.filter((o) => !o.blockedReason && match(o));
  const blocked = options.filter((o) => o.blockedReason && match(o));
  const hiddenBlocked = term ? 0 : options.filter((o) => o.blockedReason).length;

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
        <input
          id={id}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          className="h-12 w-full rounded-[8px] border border-border bg-surface pr-3 pl-9 text-fg placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none lg:h-10"
          aria-label="Search people"
        />
      </div>
      <div role="listbox" aria-label="People" className="max-h-72 overflow-y-auto rounded-[8px] border border-border">
        {emptyOption && !term && (
          <OptionRow
            selected={value === null}
            onSelect={() => onChange(null)}
            leading={<span className="flex size-9 items-center justify-center rounded-full bg-subtle text-fg-muted"><Ban className="size-4" /></span>}
            title={emptyOption.label}
            subtitle={emptyOption.description}
          />
        )}
        {allowed.map((o) => (
          <OptionRow
            key={o.id}
            selected={value === o.id}
            onSelect={() => onChange(o.id)}
            leading={<Avatar name={o.name} size={36} />}
            title={o.name}
            subtitle={o.subtitle}
            meta={o.meta}
            tag={o.tag}
          />
        ))}
        {blocked.map((o) => (
          <div key={o.id} className="flex min-h-14 items-start gap-3 border-b border-border px-3 py-2.5 opacity-70 last:border-0" aria-disabled>
            <Avatar name={o.name} size={36} className="grayscale" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{o.name}</div>
              <div className="text-xs text-danger">{o.blockedReason}</div>
            </div>
          </div>
        ))}
        {allowed.length === 0 && blocked.length === 0 && (!emptyOption || term) && (
          <p className="px-3 py-6 text-center text-sm text-fg-muted">{term ? `No one matches “${q.trim()}”.` : "No one to pick."}</p>
        )}
      </div>
      {hiddenBlocked > 0 && hiddenNote && <p className="text-xs text-fg-muted">{hiddenNote(hiddenBlocked)}</p>}
    </div>
  );
}

function OptionRow({
  selected,
  onSelect,
  leading,
  title,
  subtitle,
  meta,
  tag,
}: {
  selected: boolean;
  onSelect: () => void;
  leading: React.ReactNode;
  title: string;
  subtitle?: string | null;
  meta?: string | null;
  tag?: PickerOption["tag"];
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        "flex min-h-14 w-full items-center gap-3 border-b border-border px-3 py-2 text-left last:border-0 hover:bg-subtle",
        selected && "bg-primary-soft hover:bg-primary-soft",
      )}
    >
      {leading}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{title}</span>
          {tag && <StatusPill tone={tag.tone}>{tag.text}</StatusPill>}
        </div>
        {subtitle && <div className="truncate text-xs text-fg-muted">{subtitle}</div>}
      </div>
      {meta && <span className="shrink-0 text-xs text-fg-muted">{meta}</span>}
      {selected && <Check className="size-4 shrink-0 text-primary" aria-label="Selected" />}
    </button>
  );
}
