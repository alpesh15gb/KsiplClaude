"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Loader2, UserRound } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { OrgNode } from "@/lib/services/hierarchy-core";

/**
 * Phone layout: an indented drill-down list instead of the wide tree.
 * Tap a person to see their team; the breadcrumb walks back up the chain.
 */
export function OrgDrill({
  forest,
  byId,
  parentOf,
  focus,
  onFocus,
  onLoad,
}: {
  forest: OrgNode[];
  byId: Map<string, OrgNode>;
  parentOf: Map<string, string | null>;
  focus: { id: string; n: number } | null;
  onFocus: (id: string) => void;
  /** Fetch a person's team when it isn't on the page yet; resolves true when ready. */
  onLoad: (id: string) => Promise<boolean>;
}) {
  // A single top person opens straight into their team.
  const [currentId, setCurrentId] = React.useState<string | null>(forest.length === 1 ? forest[0].id : null);
  const listRef = React.useRef<HTMLDivElement>(null);

  const [seenFocus, setSeenFocus] = React.useState<typeof focus>(null);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus && byId.has(focus.id)) setCurrentId(parentOf.get(focus.id) ?? null);
  }
  React.useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(focus.id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    return () => clearTimeout(t);
  }, [focus]);

  const current = currentId ? byId.get(currentId) ?? null : null;
  const chain: OrgNode[] = [];
  {
    const seen = new Set<string>();
    let cur = current;
    while (cur && !seen.has(cur.id)) {
      chain.unshift(cur);
      seen.add(cur.id);
      const p = parentOf.get(cur.id);
      cur = p ? byId.get(p) ?? null : null;
    }
  }
  const list = current ? current.children : forest;
  const parent = current ? (parentOf.get(current.id) ?? null) : null;
  const [loadingId, setLoadingId] = React.useState<string | null>(null);
  const go = async (id: string | null) => {
    const n = id ? byId.get(id) : null;
    if (n && n.children.length < n.directCount) {
      setLoadingId(id);
      const ready = await onLoad(n.id);
      setLoadingId(null);
      if (!ready) return;
    }
    setCurrentId(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div ref={listRef} className="flex flex-col gap-3">
      <nav aria-label="Reporting chain" className="-mx-4 overflow-x-auto px-4">
        <ol className="flex items-center gap-1 text-sm whitespace-nowrap">
          <li>
            <button type="button" onClick={() => go(null)} className={cn("min-h-11 rounded-md px-2", !current ? "font-semibold text-fg" : "text-primary")}>
              Top
            </button>
          </li>
          {chain.map((n, i) => (
            <li key={n.id} className="flex items-center gap-1">
              <ChevronRight className="size-4 text-fg-muted" aria-hidden />
              <button
                type="button"
                onClick={() => go(n.id)}
                aria-current={i === chain.length - 1 ? "page" : undefined}
                className={cn("min-h-11 rounded-md px-2", i === chain.length - 1 ? "font-semibold text-fg" : "text-primary")}
              >
                {n.shortName}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {current && (
        <Card className={cn("p-4", focus?.id === current.id && "border-primary ring-2 ring-primary")}>
          <div className="flex items-start gap-3">
            <Avatar name={current.name} src={current.photoUrl} size={48} />
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{current.name}</div>
              <div className="text-sm text-fg-muted">{current.designation ?? "—"}</div>
              {current.department && <div className="text-xs text-fg-muted">{current.department}</div>}
              {current.status === "ON_NOTICE" && (
                <StatusPill tone="warning" className="mt-1">
                  On notice
                </StatusPill>
              )}
            </div>
          </div>
          {current.dottedManager && <DottedNote name={current.dottedManager.name} onClick={() => onFocus(current.dottedManager!.id)} />}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link href={`/people/${current.id}`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[8px] border border-border text-sm font-medium hover:bg-subtle">
              <UserRound className="size-4" aria-hidden /> View profile
            </Link>
            <button
              type="button"
              onClick={() => go(parent)}
              className="inline-flex min-h-11 items-center justify-center gap-1 rounded-[8px] text-sm font-medium text-primary hover:bg-primary-soft"
            >
              <ChevronLeft className="size-4" aria-hidden />
              {parent ? `Up to ${byId.get(parent)?.shortName ?? "manager"}` : "Back to top"}
            </button>
          </div>
        </Card>
      )}

      <div className="px-1 text-xs font-semibold tracking-wide text-fg-muted uppercase">
        {current ? (current.directCount ? `Reports to ${current.shortName} · ${current.directCount}` : `Nobody reports to ${current.shortName}`) : "Top of the organisation"}
      </div>

      {list.length > 0 && (
        <Card className="divide-y divide-border overflow-hidden">
          {list.map((n) => {
            const highlighted = focus?.id === n.id;
            const body = (
              <>
                <Avatar name={n.name} src={n.photoUrl} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{n.name}</span>
                  <span className="block truncate text-xs text-fg-muted">{[n.designation, n.department].filter(Boolean).join(" · ") || "—"}</span>
                  {n.dottedManager && <span className="block truncate text-xs text-fg-muted">Also works with {n.dottedManager.name}</span>}
                </span>
              </>
            );
            return (
              <div key={n.id} data-row-id={n.id} className={cn("flex items-center", highlighted && "bg-primary-soft")}>
                {n.directCount > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => go(n.id)}
                      disabled={loadingId === n.id}
                      aria-busy={loadingId === n.id}
                      className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-left"
                    >
                      {body}
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-medium text-primary tnum">
                        {n.directCount}
                        {loadingId === n.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
                      </span>
                    </button>
                    <Link href={`/people/${n.id}`} aria-label={`Profile of ${n.name}`} className="flex size-12 shrink-0 items-center justify-center text-fg-muted hover:text-primary">
                      <UserRound className="size-5" />
                    </Link>
                  </>
                ) : (
                  <Link href={`/people/${n.id}`} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-2.5">
                    {body}
                    <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
                  </Link>
                )}
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}

function DottedNote({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mt-3 block min-h-11 w-full rounded-md border border-dashed border-border px-3 py-2 text-left text-sm text-fg-muted hover:border-primary hover:text-primary"
    >
      Also works with {name} <span className="text-xs">(dotted line)</span>
    </button>
  );
}
