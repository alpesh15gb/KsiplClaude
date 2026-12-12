import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { getOrgLookups, listDepartments } from "@/lib/services/org";
import { Departments } from "@/components/org/departments";
import { BackLink } from "@/components/org/back-link";

export const metadata = { title: "Departments" };

export default async function DepartmentsPage() {
  const ctx = await requirePermission("org.manage");
  const [departments, lookups] = await Promise.all([listDepartments(ctx), getOrgLookups(ctx)]);
  const active = departments.filter((d) => d.isActive);
  const noHead = active.filter((d) => !d.headId).length;
  return (
    <div>
      <PageHeader
        back={<BackLink />}
        title="Departments"
        description={`${active.length} active departments${noHead ? ` · ${noHead} without a head` : ""}. Nest them to any depth; tap a row to edit.`}
      />
      <Departments departments={departments} costCentres={lookups.costCentres} />
    </div>
  );
}
