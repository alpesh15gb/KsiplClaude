"use client";

import * as React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CostCentresMaster, EmploymentTypesMaster, ExitReasonsMaster, GradesMaster, type CostCentreView, type EmploymentTypeView, type ExitReasonView, type GradeView } from "./masters";
import { ProjectsMaster, type ProjectView } from "./projects";

export function MasterDataTabs({
  initialTab,
  grades,
  costCentres,
  projects,
  employmentTypes,
  exitReasons,
  legalEntities,
  branches,
  costCentreOptions,
}: {
  initialTab: string;
  grades: GradeView[];
  costCentres: CostCentreView[];
  projects: ProjectView[];
  employmentTypes: EmploymentTypeView[];
  exitReasons: ExitReasonView[];
  legalEntities: { id: string; name: string; isActive: boolean; isDefault: boolean }[];
  branches: { id: string; name: string; code: string; isActive: boolean }[];
  costCentreOptions: { id: string; code: string; name: string; isActive: boolean }[];
}) {
  const [tab, setTab] = React.useState(initialTab);
  const count = (rows: { isActive?: boolean; status?: string }[]) => rows.filter((r) => (r.status ? r.status !== "CLOSED" : r.isActive)).length;
  const tabs = [
    { value: "grades", label: "Grades", n: count(grades) },
    { value: "cost-centres", label: "Cost centres", n: count(costCentres) },
    { value: "projects", label: "Projects", n: count(projects) },
    { value: "employment-types", label: "Employment types", n: count(employmentTypes) },
    { value: "exit-reasons", label: "Exit reasons", n: count(exitReasons) },
  ];
  return (
    <Tabs
      value={tab}
      onValueChange={(v) => {
        setTab(v);
        window.history.replaceState(null, "", `?tab=${v}`);
      }}
    >
      <TabsList aria-label="Master lists">
        {tabs.map((t) => (
          <TabsTrigger key={t.value} value={t.value}>
            {t.label} <span className="tnum ml-1 text-xs text-fg-muted">{t.n}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="grades">
        <GradesMaster grades={grades} />
      </TabsContent>
      <TabsContent value="cost-centres">
        <CostCentresMaster costCentres={costCentres} legalEntities={legalEntities} />
      </TabsContent>
      <TabsContent value="projects">
        <ProjectsMaster projects={projects} branches={branches} costCentres={costCentreOptions} />
      </TabsContent>
      <TabsContent value="employment-types">
        <EmploymentTypesMaster types={employmentTypes} />
      </TabsContent>
      <TabsContent value="exit-reasons">
        <ExitReasonsMaster reasons={exitReasons} />
      </TabsContent>
    </Tabs>
  );
}
