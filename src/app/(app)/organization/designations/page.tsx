import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { getOrgLookups, listDesignations } from "@/lib/services/org";
import { Designations } from "@/components/org/designations";
import { BackLink } from "@/components/org/back-link";

export const metadata = { title: "Designations" };

export default async function DesignationsPage() {
  const ctx = await requirePermission("org.manage");
  const [designations, lookups] = await Promise.all([listDesignations(ctx), getOrgLookups(ctx)]);
  const active = designations.filter((d) => d.isActive);
  const levels = new Set(active.map((d) => d.level)).size;
  return (
    <div>
      <PageHeader back={<BackLink />} title="Designations" description={`${active.length} active job titles across ${levels} ${levels === 1 ? "level" : "levels"}, sorted from the top.`} />
      <Designations designations={designations} grades={lookups.grades} />
    </div>
  );
}
