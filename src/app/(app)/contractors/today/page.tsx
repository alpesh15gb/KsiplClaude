import { AlertTriangle, HardHat } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { BackLink } from "@/components/org/back-link";
import { CONTRACTORS_MANAGE, CONTRACTORS_MUSTER, CONTRACTORS_VIEW } from "@/lib/modules/contractors";
import { siteDay } from "@/lib/services/contractors/daily";
import { formatDate } from "@/lib/utils";
import { SiteDayForm } from "./site-day-form";

export const metadata = { title: "Contract labour on site" };

export default async function SiteDayPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { date } = await searchParams;
  const ctx = await requirePermission([CONTRACTORS_MANAGE, CONTRACTORS_VIEW, CONTRACTORS_MUSTER]);
  const res = await siteDay(ctx, date);
  if (!res.ok) return <Card><EmptyState icon={AlertTriangle} title={res.error} /></Card>;
  const v = res.data;
  const c = v.counts;
  const title = v.date === v.today ? "Today on site" : `On site, ${formatDate(v.date)}`;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <PageHeader
        back={<BackLink href="/contractors" label="Contract labour" />}
        title={title}
        description={c.total ? `${c.present} present, ${c.half} half day, ${c.absent} absent, ${c.unmarked} not marked, out of ${c.total} contract workers.` : undefined}
      />
      {c.total === 0 ? (
        <Card><EmptyState icon={HardHat} title="No contract workers are on your sites on this day." /></Card>
      ) : (
        <SiteDayForm view={v} />
      )}
    </div>
  );
}
