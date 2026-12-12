import Link from "next/link";
import { PackageSearch, Plus } from "lucide-react";
import type { AppContext } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetsSubNav } from "@/components/assets/bits";
import { MyAssetsBody } from "@/components/assets/views";
import { assetsHeldBy } from "@/lib/services/assets/assignments";
import { myAssetRequests } from "@/lib/services/assets/requests";
import { assetTabs } from "./_nav";

/** "My assets": what I hold and what I asked for. Used by /assets (employees) and /assets/mine. */
export async function MyAssetsView({ ctx, active }: { ctx: AppContext; active: string }) {
  const tabs = await assetTabs(ctx);
  const me = ctx.actor.employeeId;
  if (!me) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="My assets" />
        <AssetsSubNav items={tabs.items} active={active} />
        <Card><EmptyState icon={PackageSearch} title="Your login isn't linked to an employee record, so no assets can be issued to you." /></Card>
      </div>
    );
  }
  const [held, reqs] = await Promise.all([assetsHeldBy(ctx, me), myAssetRequests(ctx, { take: 20 })]);
  const items = held.ok ? held.data : [];
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="My assets"
        description={items.length ? `You hold ${items.length} ${items.length === 1 ? "item" : "items"} that belong to the company.` : "Laptops, phones, tools and gear issued to you."}
        actions={
          <Button asChild>
            <Link href="/assets/request"><Plus /> Request an asset</Link>
          </Button>
        }
      />
      <AssetsSubNav items={tabs.items} active={active} />
      <MyAssetsBody held={items} requests={reqs.ok ? reqs.data : []} assetLinks />
    </div>
  );
}

