import { Pencil, Plus, Shapes } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/badge";
import { AssetsSubNav, CategoryBadge } from "@/components/assets/bits";
import { CategorySheet } from "@/components/assets/client";
import { listCategories } from "@/lib/services/assets/categories";
import { assetTabs } from "../_nav";

export const metadata = { title: "Asset categories" };

export default async function AssetCategoriesPage() {
  const ctx = await requireRoute("/assets/categories");
  const [tabs, res] = await Promise.all([assetTabs(ctx), listCategories(ctx, { includeInactive: true })]);
  const cats = res.ok ? res.data : [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Asset categories"
        description="Kinds of company property. The tag prefix numbers new assets (LAP-0001, LAP-0002…)."
        actions={<CategorySheet trigger={<Button><Plus /> Add category</Button>} />}
      />
      <AssetsSubNav items={tabs.items} active="/assets/categories" />
      <Card>
        {cats.length === 0 ? (
          <EmptyState icon={Shapes} title="No categories yet. Add laptops, phones, tools or whatever you hand out." />
        ) : (
          <ul className="divide-y divide-border">
            {cats.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <CategoryBadge icon={c.icon} size={40} tone={c.isActive ? "primary" : "muted"} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{c.name}</span>
                    <span className="rounded bg-subtle px-1.5 font-mono text-[11px] text-fg-muted">{c.code}</span>
                    {!c.isActive && <StatusPill>Not in use</StatusPill>}
                    {c.isActive && !c.requestable && <StatusPill tone="info">HR issues only</StatusPill>}
                  </div>
                  <div className="truncate text-xs text-fg-muted">
                    {c.counts.total} {c.counts.total === 1 ? "asset" : "assets"} · {c.counts.issued} issued · {c.counts.inStock} in stock
                    {c.usefulLifeMonths ? ` · useful life ${c.usefulLifeMonths} months` : ""}
                  </div>
                </div>
                <CategorySheet
                  id={c.id}
                  locked={c.counts.total > 0}
                  initial={{
                    code: c.code,
                    name: c.name,
                    icon: c.icon,
                    description: c.description ?? "",
                    usefulLifeMonths: c.usefulLifeMonths ? String(c.usefulLifeMonths) : "",
                    requestable: c.requestable,
                    isActive: c.isActive,
                  }}
                  trigger={<Button variant="ghost" size="icon" aria-label={`Edit ${c.name}`}><Pencil /></Button>}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
