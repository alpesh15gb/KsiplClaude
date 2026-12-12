"use client";

import * as React from "react";
import { LocateFixed, Network } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { toast } from "@/components/ui/toaster";
import { flattenForest, type OrgNode } from "@/lib/services/hierarchy-core";
import type { LazyOrgChartData } from "@/lib/services/hierarchy-service";
import { deptMembersAction, orgChildrenAction, orgPathAction, orgSearchAction } from "@/app/(app)/org-chart/actions";
import { PersonSearch, type SearchPerson } from "./person-search";
import { OrgTree } from "./org-tree";
import { OrgDrill } from "./org-drill";
import { DeptTree } from "./dept-tree";
import { childrenLoaded, mergeIntoForest } from "./lazy";

export type Focus = { id: string; n: number } | null;

/**
 * Org chart: "By reporting line" (wide tree on desktop, drill-down list on
 * phones) and "By department". Directory-level info only. Loads lazily: the
 * top three levels come with the page, a team is fetched when it's opened.
 */
export function OrgChart({ data }: { data: LazyOrgChartData }) {
  const [view, setView] = React.useState("line");
  const [forest, setForest] = React.useState<OrgNode[]>(data.forest);
  const [focus, setFocus] = React.useState<Focus>(data.focusId ? { id: data.focusId, n: 1 } : null);
  const [deptFocus, setDeptFocus] = React.useState<{ id: string; path: string[]; n: number } | null>(
    data.focusId ? { id: data.focusId, path: data.focusDeptPath, n: 1 } : null,
  );

  const nodes = React.useMemo(() => flattenForest(forest), [forest]);
  const byId = React.useMemo(() => new Map<string, OrgNode>(nodes.map((n) => [n.id, n])), [nodes]);
  const parentOf = React.useMemo(() => {
    const m = new Map<string, string | null>();
    const walk = (n: OrgNode, parent: string | null) => {
      m.set(n.id, parent);
      n.children.forEach((c) => walk(c, n.id));
    };
    forest.forEach((r) => walk(r, null));
    return m;
  }, [forest]);

  /** Fetches a node's team (two levels) unless it's already on the page. */
  const loadChildren = React.useCallback(
    async (id: string) => {
      const node = byId.get(id);
      if (node && childrenLoaded(node)) return true;
      const r = await orgChildrenAction(id);
      if (!r.ok) {
        toast.error(r.error);
        return false;
      }
      setForest((f) => mergeIntoForest(f, r.data));
      return true;
    },
    [byId],
  );

  const onFocus = React.useCallback(
    async (id: string) => {
      // Load the path from the top unless the person and their parents are already on the page.
      const r = await orgPathAction(id);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setForest((f) => mergeIntoForest(f, r.data.root));
      setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
      setDeptFocus((f) => ({ id, path: r.data.departmentPath, n: (f?.n ?? 0) + 1 }));
    },
    [],
  );

  const search = React.useCallback(async (q: string): Promise<SearchPerson[]> => {
    const r = await orgSearchAction(q);
    return r.ok ? r.data : [];
  }, []);

  const loadMembers = React.useCallback(async (deptId: string) => {
    const r = await deptMembersAction(deptId);
    if (!r.ok) {
      toast.error(r.error);
      return null;
    }
    return r.data;
  }, []);

  const me = data.myEmployeeId;

  if (data.total === 0)
    return (
      <Card>
        <EmptyState icon={Network} title="The org chart appears once employees are added with their reporting managers." />
      </Card>
    );

  return (
    <Tabs value={view} onValueChange={setView}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <TabsList className="lg:border-b-0">
          <TabsTrigger value="line">By reporting line</TabsTrigger>
          <TabsTrigger value="dept">By department</TabsTrigger>
        </TabsList>
        <div className="flex gap-2 lg:w-[420px]">
          <PersonSearch search={search} onPick={onFocus} className="flex-1" />
          {me && (
            <Button variant="secondary" onClick={() => onFocus(me)} aria-label="Show me on the chart">
              <LocateFixed /> <span className="hidden sm:inline">Find me</span>
            </Button>
          )}
        </div>
      </div>
      <TabsContent value="line">
        <div className="hidden md:block">
          <OrgTree forest={forest} focus={focus} parentOf={parentOf} onFocus={onFocus} onLoad={loadChildren} />
        </div>
        <div className="md:hidden">
          <OrgDrill forest={forest} byId={byId} parentOf={parentOf} focus={focus} onFocus={onFocus} onLoad={loadChildren} />
        </div>
      </TabsContent>
      <TabsContent value="dept">
        <DeptTree departments={data.departments} unassignedCount={data.unassignedCount} focus={deptFocus} loadMembers={loadMembers} />
      </TabsContent>
    </Tabs>
  );
}
