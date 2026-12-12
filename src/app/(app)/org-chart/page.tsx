import { forbidden } from "next/navigation";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { OrgChart } from "@/components/orgchart/org-chart";
import { applyDueReportingChanges, getOrgChart } from "@/lib/services/hierarchy-service";

export const metadata = { title: "Org chart" };

export default async function OrgChartPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission("orgchart.view");
  const sp = await searchParams;
  const focus = typeof sp.focus === "string" ? sp.focus.slice(0, 40) : null;
  // Future-dated line changes whose day has come are applied before drawing.
  try {
    await applyDueReportingChanges(ctx.tenant.id);
  } catch (e) {
    console.error("applyDueReportingChanges failed", e);
  }
  const res = await getOrgChart(ctx, { focusId: focus });
  if (!res.ok) forbidden();
  return (
    <>
      <PageHeader title="Org chart" description={`${res.data.total} ${res.data.total === 1 ? "person" : "people"} · who reports to whom, and who is in which department.`} />
      {/* Remount when the focus changes so ?focus= links open the right person. */}
      <OrgChart key={res.data.focusId ?? "top"} data={res.data} />
    </>
  );
}
