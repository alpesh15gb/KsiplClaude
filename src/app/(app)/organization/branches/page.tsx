import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { getOrgLookups, listBranches } from "@/lib/services/org";
import { Branches } from "@/components/org/branches";
import { BackLink } from "@/components/org/back-link";

export const metadata = { title: "Branches & sites" };

export default async function BranchesPage() {
  const ctx = await requirePermission("org.manage");
  const [branches, lookups] = await Promise.all([listBranches(ctx), getOrgLookups(ctx)]);
  const active = branches.filter((b) => b.isActive);
  const people = active.reduce((s, b) => s + b.employeeCount, 0);
  return (
    <div>
      <PageHeader
        back={<BackLink />}
        title="Branches & sites"
        description={`${active.length} active ${active.length === 1 ? "location" : "locations"} · ${people} people posted. The branch state drives Professional Tax, LWF and holidays.`}
      />
      <Branches branches={branches} legalEntities={lookups.legalEntities} />
    </div>
  );
}

