"use client";

import * as React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { PatternRow, RotationRow, ShiftRow } from "@/lib/services/shifts";
import type { PlanSummaryRow, RosterWeek, ShiftLookups } from "@/lib/services/shifts-plans";
import { ShiftsPanel } from "./shifts-panel";
import { WeeklyOffsPanel } from "./weekly-offs-panel";
import { RotationsPanel } from "./rotations-panel";
import { AssignPanel } from "./assign-panel";
import { RosterPanel, type RosterFilters } from "./roster-panel";

export function ShiftsTabs({
  initialTab,
  canManage,
  shifts,
  patterns,
  rotations,
  lookups,
  planSummary,
  roster,
  filters,
}: {
  initialTab: string;
  canManage: boolean;
  shifts: ShiftRow[];
  patterns: PatternRow[];
  rotations: RotationRow[];
  lookups: ShiftLookups;
  planSummary: { rows: PlanSummaryRow[]; withoutPlan: number };
  roster: RosterWeek;
  filters: RosterFilters;
}) {
  const [tab, setTab] = React.useState(initialTab);
  const active = (rows: { isActive: boolean }[]) => rows.filter((r) => r.isActive).length;
  const tabs = canManage
    ? [
        { value: "shifts", label: "Shifts", n: active(shifts) },
        { value: "weekly-offs", label: "Weekly offs", n: active(patterns) },
        { value: "rotations", label: "Rotations", n: active(rotations) },
        { value: "assign", label: "Assign", n: null },
        { value: "roster", label: "Roster", n: null },
      ]
    : [
        { value: "roster", label: "Roster", n: null },
        { value: "shifts", label: "Shifts", n: active(shifts) },
      ];
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => {
        setTab(v);
        const url = new URL(window.location.href);
        url.searchParams.set("tab", v);
        window.history.replaceState(null, "", url.toString());
      }}
    >
      <TabsList aria-label="Shifts and rosters">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value}>
            {t.label}
            {t.n !== null && <span className="tnum ml-1 text-xs text-fg-muted">{t.n}</span>}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="shifts">
        <ShiftsPanel shifts={shifts} canManage={canManage} />
      </TabsContent>
      {canManage && (
        <>
          <TabsContent value="weekly-offs">
            <WeeklyOffsPanel patterns={patterns} />
          </TabsContent>
          <TabsContent value="rotations">
            <RotationsPanel rotations={rotations} shifts={shifts} />
          </TabsContent>
          <TabsContent value="assign">
            <AssignPanel shifts={shifts} rotations={rotations} patterns={patterns} lookups={lookups} summary={planSummary} />
          </TabsContent>
        </>
      )}
      <TabsContent value="roster">
        <RosterPanel roster={roster} lookups={lookups} filters={filters} />
      </TabsContent>
    </Tabs>
  );
}
