import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { getOrgLookups, listCostCentres, listEmploymentTypes, listExitReasons, listGrades, listProjects } from "@/lib/services/org";
import { MasterDataTabs } from "@/components/org/master-data-tabs";

export const metadata = { title: "Master data" };

const TABS = ["grades", "cost-centres", "projects", "employment-types", "exit-reasons"] as const;

export default async function MasterDataPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requirePermission("org.manage");
  const { tab } = await searchParams;
  const initialTab = (TABS as readonly string[]).includes(tab ?? "") ? (tab as string) : "grades";
  const [grades, costCentres, projects, employmentTypes, exitReasons, lookups] = await Promise.all([
    listGrades(ctx),
    listCostCentres(ctx),
    listProjects(ctx),
    listEmploymentTypes(ctx),
    listExitReasons(ctx),
    getOrgLookups(ctx),
  ]);
  return (
    <div>
      <PageHeader title="Master data" description="Lists the rest of the app picks from. Rows in use can't be deleted; deactivate them instead and they stay on past records." />
      <MasterDataTabs
        initialTab={initialTab}
        grades={grades}
        costCentres={costCentres}
        projects={projects}
        employmentTypes={employmentTypes}
        exitReasons={exitReasons}
        legalEntities={lookups.legalEntities}
        branches={lookups.branches}
        costCentreOptions={lookups.costCentres}
      />
    </div>
  );
}
