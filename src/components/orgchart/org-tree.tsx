"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, Loader2, Maximize2, Minus, Plus, Users } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { OrgNode } from "@/lib/services/hierarchy-core";

// Classic CSS org tree: connectors drawn with ::before/::after on li/ul.
const TREE_CSS = `
.oc-tree ul{display:flex;justify-content:center;align-items:flex-start;padding-top:28px;position:relative;margin:0}
.oc-tree li{list-style:none;position:relative;padding:28px 8px 0;display:flex;flex-direction:column;align-items:center}
.oc-tree li::before,.oc-tree li::after{content:"";position:absolute;top:0;right:50%;width:50%;height:28px;border-top:1.5px solid var(--neutral-200)}
.oc-tree li::after{right:auto;left:50%;border-left:1.5px solid var(--neutral-200)}
.oc-tree li:only-child::before,.oc-tree li:only-child::after{display:none}
.oc-tree li:only-child{padding-top:0}
.oc-tree li:first-child::before,.oc-tree li:last-child::after{border:0 none}
.oc-tree li:last-child::before{border-right:1.5px solid var(--neutral-200);border-radius:0 8px 0 0}
.oc-tree li:first-child::after{border-radius:8px 0 0 0}
.oc-tree ul ul::before{content:"";position:absolute;top:0;left:50%;border-left:1.5px solid var(--neutral-200);width:0;height:28px}
.oc-tree>ul{padding-top:0;gap:40px}
.oc-tree>ul>li{padding-top:0}
.oc-tree>ul>li::before,.oc-tree>ul>li::after{display:none}
.oc-tree li.oc-path::after,.oc-tree li.oc-path::before{border-color:var(--primary-600)}
`;

type Ctx = {
  expanded: Set<string>;
  toggle: (id: string) => void;
  expand: (id: string) => void;
  /** Fetch a node's team when it isn't on the page yet; resolves true when ready. */
  onLoad: (id: string) => Promise<boolean>;
  focusId: string | null;
  pathIds: Set<string>;
  onFocus: (id: string) => void;
};
const TreeCtx = React.createContext<Ctx | null>(null);

function initialExpanded(forest: OrgNode[], levels: number): Set<string> {
  const out = new Set<string>();
  const walk = (n: OrgNode, depth: number) => {
    if (depth >= levels) return;
    out.add(n.id);
    n.children.forEach((c) => walk(c, depth + 1));
  };
  forest.forEach((r) => walk(r, 0));
  return out;
}

export function OrgTree({
  forest,
  focus,
  parentOf,
  onFocus,
  onLoad,
}: {
  forest: OrgNode[];
  focus: { id: string; n: number } | null;
  parentOf: Map<string, string | null>;
  onFocus: (id: string) => void;
  onLoad: (id: string) => Promise<boolean>;
}) {
  const [expanded, setExpanded] = React.useState(() => initialExpanded(forest, 2));
  const [zoom, setZoom] = React.useState(1);
  const scroller = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  const ancestors = React.useCallback(
    (id: string) => {
      const out: string[] = [];
      const seen = new Set<string>([id]);
      let cur = parentOf.get(id) ?? null;
      while (cur && !seen.has(cur)) {
        out.push(cur);
        seen.add(cur);
        cur = parentOf.get(cur) ?? null;
      }
      return out;
    },
    [parentOf],
  );
  const pathIds = React.useMemo(() => new Set(focus ? ancestors(focus.id) : []), [focus, ancestors]);

  // Centre the chart horizontally on first paint.
  React.useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, []);

  // Search: open the path to the person (during render, per React docs)...
  const [seenFocus, setSeenFocus] = React.useState<typeof focus>(null);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus) setExpanded((prev) => new Set([...prev, ...ancestors(focus.id)]));
  }
  // ...then bring their card into view.
  React.useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => {
      const el = scroller.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(focus.id)}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    }, 60);
    return () => clearTimeout(t);
  }, [focus]);

  const toggle = React.useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const expand = React.useCallback((id: string) => setExpanded((prev) => (prev.has(id) ? prev : new Set([...prev, id]))), []);

  const all = () => {
    const out = new Set<string>();
    const walk = (n: OrgNode) => {
      if (n.children.length) out.add(n.id);
      n.children.forEach(walk);
    };
    forest.forEach(walk);
    setExpanded(out);
  };

  const ctx = React.useMemo<Ctx>(
    () => ({ expanded, toggle, expand, onLoad, focusId: focus?.id ?? null, pathIds, onFocus }),
    [expanded, toggle, expand, onLoad, focus, pathIds, onFocus],
  );
  const z = (d: number) => setZoom((v) => Math.min(1.5, Math.max(0.4, Math.round((v + d) * 10) / 10)));

  return (
    <TreeCtx.Provider value={ctx}>
      <style href="hrms-orgchart-tree" precedence="default">
        {TREE_CSS}
      </style>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={all} title="Opens every team already loaded on this page">
            <ChevronDown /> Expand loaded
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setExpanded(initialExpanded(forest, 1))}>
            <ChevronUp /> Collapse
          </Button>
        </div>
        <div className="flex items-center gap-1" aria-label="Zoom">
          <Button size="icon" variant="ghost" onClick={() => z(-0.1)} aria-label="Zoom out">
            <Minus />
          </Button>
          <button type="button" onClick={() => setZoom(1)} className="h-9 w-14 rounded-md text-sm tnum text-fg-muted hover:bg-subtle" title="Reset zoom">
            {Math.round(zoom * 100)}%
          </button>
          <Button size="icon" variant="ghost" onClick={() => z(0.1)} aria-label="Zoom in">
            <Plus />
          </Button>
          <Button size="icon" variant="ghost" onClick={() => setZoom(0.6)} aria-label="Zoom out to see more">
            <Maximize2 />
          </Button>
        </div>
      </div>
      <div
        ref={scroller}
        className="h-[calc(100dvh-16rem)] min-h-[420px] cursor-grab overflow-auto rounded-[12px] border border-border bg-app active:cursor-grabbing"
        onPointerDown={(e) => {
          if (e.pointerType !== "mouse" || e.button !== 0) return;
          if ((e.target as HTMLElement).closest("a,button,input")) return;
          const el = scroller.current!;
          drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
          el.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const el = scroller.current!;
          el.scrollLeft = d.left - (e.clientX - d.x);
          el.scrollTop = d.top - (e.clientY - d.y);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <div className="oc-tree inline-block min-w-full p-8 select-none" style={{ zoom }}>
          <ul>
            {forest.map((n) => (
              <TreeItem key={n.id} node={n} />
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-2 text-xs text-fg-muted">Drag to move around. Tap the team count under a card to show or hide their team; bigger teams load when you open them.</p>
    </TreeCtx.Provider>
  );
}

function TreeItem({ node }: { node: OrgNode }) {
  const ctx = React.useContext(TreeCtx)!;
  const [loading, setLoading] = React.useState(false);
  const open = ctx.expanded.has(node.id) && node.children.length > 0;
  const onToggle = async () => {
    if (!open && node.children.length < node.directCount) {
      setLoading(true);
      const ready = await ctx.onLoad(node.id);
      setLoading(false);
      if (!ready) return;
      ctx.expand(node.id);
      return;
    }
    ctx.toggle(node.id);
  };
  const onPath = ctx.pathIds.has(node.id);
  const focused = ctx.focusId === node.id;
  return (
    <li className={cn((onPath || focused) && "oc-path")}>
      <div
        data-node-id={node.id}
        className={cn(
          "relative w-56 rounded-[12px] border bg-surface p-3 text-left shadow-sm transition-colors",
          focused ? "border-primary bg-primary-soft ring-2 ring-primary" : onPath ? "border-primary" : "border-border",
        )}
      >
        <div className="flex items-start gap-2.5">
          <Avatar name={node.name} src={node.photoUrl} size={40} />
          <div className="min-w-0 flex-1">
            <Link href={`/people/${node.id}`} className="line-clamp-2 text-sm leading-5 font-semibold hover:text-primary">
              {node.name}
            </Link>
            <div className="truncate text-xs text-fg-muted">{node.designation ?? "—"}</div>
            {node.department && <div className="truncate text-xs text-fg-muted">{node.department}</div>}
          </div>
        </div>
        {node.status === "ON_NOTICE" && (
          <StatusPill tone="warning" className="mt-2">
            On notice
          </StatusPill>
        )}
        {node.dottedManager && (
          <button
            type="button"
            onClick={() => ctx.onFocus(node.dottedManager!.id)}
            className="mt-2 block w-full truncate rounded-md border border-dashed border-border px-2 py-1 text-left text-xs text-fg-muted hover:border-primary hover:text-primary"
            title={`Dotted line: also works with ${node.dottedManager.name}`}
          >
            Also works with {node.dottedManager.name}
          </button>
        )}
        {node.directCount > 0 && (
          <button
            type="button"
            onClick={onToggle}
            disabled={loading}
            aria-busy={loading}
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} ${node.directCount} direct reports of ${node.name}`}
            title={`${node.directCount} direct, ${node.totalCount} in total`}
            className={cn(
              "absolute -bottom-3.5 left-1/2 z-10 inline-flex h-7 -translate-x-1/2 items-center gap-1 rounded-full border px-2.5 text-xs font-medium tnum shadow-sm",
              open ? "border-primary bg-primary text-white dark:text-[#0b1a1b]" : "border-border bg-surface text-fg hover:border-primary",
            )}
          >
            <Users className="size-3.5" aria-hidden />
            {node.directCount}
            {loading ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : open ? (
              <ChevronUp className="size-3.5" aria-hidden />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden />
            )}
          </button>
        )}
      </div>
      {open && (
        <ul>
          {node.children.map((c) => (
            <TreeItem key={c.id} node={c} />
          ))}
        </ul>
      )}
    </li>
  );
}
