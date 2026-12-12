"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Layers } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import type { DeptNode } from "@/lib/services/hierarchy-core";
import type { LazyDeptNode } from "@/lib/services/hierarchy-service";

type Member = DeptNode["members"][number];
type Ctx = {
  open: Set<string>;
  toggle: (dept: LazyDeptNode) => void;
  focusId: string | null;
  members: Map<string, Member[]>;
  loading: Set<string>;
};
const DeptCtx = React.createContext<Ctx | null>(null);

/**
 * Department tree (Department.parentId) with head and headcount; expand to
 * list members. Members load from the server when a department is opened.
 */
export function DeptTree({
  departments,
  unassignedCount,
  focus,
  loadMembers,
}: {
  departments: LazyDeptNode[];
  unassignedCount: number;
  /** Person to show, with their department path (top first; "__none" = no department). */
  focus: { id: string; path: string[]; n: number } | null;
  loadMembers: (deptId: string) => Promise<Member[] | null>;
}) {
  const [open, setOpen] = React.useState<Set<string>>(() => new Set());
  const [members, setMembers] = React.useState<Map<string, Member[]>>(() => new Map());
  const [loading, setLoading] = React.useState<Set<string>>(() => new Set());
  const rootRef = React.useRef<HTMLDivElement>(null);
  const requested = React.useRef(new Set<string>());

  const ensureMembers = React.useCallback(
    async (deptId: string) => {
      if (requested.current.has(deptId)) return;
      requested.current.add(deptId);
      setLoading((l) => new Set([...l, deptId]));
      const list = await loadMembers(deptId);
      setLoading((l) => {
        const n = new Set(l);
        n.delete(deptId);
        return n;
      });
      if (list) setMembers((m) => new Map(m).set(deptId, list));
      else requested.current.delete(deptId);
    },
    [loadMembers],
  );

  // Search / ?focus: open the path to the person's department and load its members...
  const [seenFocus, setSeenFocus] = React.useState<typeof focus>(null);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus?.path.length) setOpen((prev) => new Set([...prev, ...focus.path]));
  }
  React.useEffect(() => {
    const last = focus?.path[focus.path.length - 1];
    // Fetching the department's people is the external sync here; its setState runs after the fetch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (last) void ensureMembers(last);
  }, [focus, ensureMembers]);
  // ...then bring them into view once their row is there.
  const focusLoaded = !!focus && members.has(focus.path[focus.path.length - 1] ?? "");
  React.useEffect(() => {
    if (!focus || !focusLoaded) return;
    const t = setTimeout(() => {
      rootRef.current?.querySelector<HTMLElement>(`[data-member-id="${CSS.escape(focus.id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    return () => clearTimeout(t);
  }, [focus, focusLoaded]);

  const toggle = React.useCallback(
    (dept: LazyDeptNode) => {
      setOpen((prev) => {
        const next = new Set(prev);
        if (next.has(dept.id)) next.delete(dept.id);
        else next.add(dept.id);
        return next;
      });
      if (dept.memberCount > 0) void ensureMembers(dept.id);
    },
    [ensureMembers],
  );
  const ctx = React.useMemo(() => ({ open, toggle, focusId: focus?.id ?? null, members, loading }), [open, toggle, focus, members, loading]);

  if (departments.length === 0 && unassignedCount === 0)
    return (
      <Card>
        <EmptyState icon={Layers} title="No departments set up yet." />
      </Card>
    );

  return (
    <DeptCtx.Provider value={ctx}>
      <div ref={rootRef} className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {departments.map((d) => (
          <DeptItem key={d.id} dept={d} depth={0} />
        ))}
        {unassignedCount > 0 && (
          <DeptItem
            dept={{ id: "__none", name: "No department", code: "", head: null, members: [], memberCount: unassignedCount, headcount: unassignedCount, children: [] }}
            depth={0}
          />
        )}
      </div>
    </DeptCtx.Provider>
  );
}

function DeptItem({ dept, depth }: { dept: LazyDeptNode; depth: number }) {
  const ctx = React.useContext(DeptCtx)!;
  const isOpen = ctx.open.has(dept.id);
  const members = ctx.members.get(dept.id) ?? [];
  const isLoading = ctx.loading.has(dept.id);
  const content = (
    <>
      <button type="button" onClick={() => ctx.toggle(dept)} aria-expanded={isOpen} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left">
        {isOpen ? <ChevronDown className="size-5 shrink-0 text-fg-muted" aria-hidden /> : <ChevronRight className="size-5 shrink-0 text-fg-muted" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="truncate font-semibold">{dept.name}</span>
            {dept.code && <span className="shrink-0 text-xs text-fg-muted">{dept.code}</span>}
          </span>
          <span className="block truncate text-xs text-fg-muted">
            {dept.head ? `Head: ${dept.head.name}${dept.head.designation ? `, ${dept.head.designation}` : ""}` : "No head set"}
            {dept.children.length > 0 && ` · ${dept.children.length} sub-department${dept.children.length > 1 ? "s" : ""}`}
          </span>
        </span>
        <span className="shrink-0 rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary tnum">
          {dept.headcount} {dept.headcount === 1 ? "person" : "people"}
        </span>
      </button>
      {isOpen && (
        <div className="border-t border-border">
          {dept.memberCount === 0 && dept.children.length === 0 && <p className="px-4 py-3 text-sm text-fg-muted">Nobody in this department yet.</p>}
          {dept.memberCount > 0 && members.length === 0 && (
            <p className="px-4 py-3 text-sm text-fg-muted">{isLoading ? `Loading ${dept.memberCount} ${dept.memberCount === 1 ? "person" : "people"}…` : "Couldn't load the people. Close and open to try again."}</p>
          )}
          {members.length > 0 && (
            <ul className="divide-y divide-border">
              {members.map((m) => (
                <li key={m.id} data-member-id={m.id}>
                  <Link
                    href={`/people/${m.id}`}
                    className={cn("flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-subtle", ctx.focusId === m.id && "bg-primary-soft")}
                  >
                    <Avatar name={m.name} src={m.photoUrl} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {m.name}
                        {dept.head?.id === m.id && <span className="ml-1.5 text-xs font-normal text-primary">Head</span>}
                      </span>
                      <span className="block truncate text-xs text-fg-muted">{m.designation ?? "—"}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {dept.children.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-border bg-app/60 p-3 pl-4">
              {dept.children.map((c) => (
                <DeptItem key={c.id} dept={c} depth={depth + 1} />
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
  return depth === 0 ? <Card className="overflow-hidden">{content}</Card> : <div className="overflow-hidden rounded-[10px] border border-border bg-surface">{content}</div>;
}
