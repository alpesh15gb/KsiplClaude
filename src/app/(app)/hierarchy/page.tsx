import { forbidden } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { applyDueReportingChanges, getReportingLines } from "@/lib/services/hierarchy-service";
import { ReportingLines } from "./_components/reporting-lines";

export const metadata = { title: "Reporting lines" };

export default async function HierarchyPage() {
  const ctx = await requirePermission("hierarchy.manage");
  // Lazily apply future-dated changes whose day has come (the nightly job does the same).
  try {
    await applyDueReportingChanges(ctx.tenant.id);
  } catch (e) {
    console.error("applyDueReportingChanges failed", e);
  }
  const res = await getReportingLines(ctx);
  if (!res.ok) forbidden();
  return (
    <>
      <PageHeader
        title="Reporting lines"
        description="Who reports to whom. Anyone active can report to anyone active, at any depth; changes can start today or on a future date."
      />
      <ReportingLines data={res.data} />
    </>
  );
}
