import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight, Inbox, PackageSearch, Plus } from "lucide-react";
import { requireRoute, type AppContext } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssetsSubNav, CategoryBadge } from "@/components/assets/bits";
import { RegisterFilters } from "@/components/assets/client";
import { AddAssetButton, RegisterTable } from "@/components/assets/views";
import { MyAssetsView } from "./_my-assets";
import { assetFormOptions, listAssets, stockOverview, type StockCard } from "@/lib/services/assets/register";
import { fmtPaiseShort } from "@/lib/services/assets/common";
import { ASSET_STATUSES, type AssetStatusKey } from "@/shared/assets";
import { assetTabs } from "./_nav";

export const metadata = { title: "Assets" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

function withParams(sp: SP, patch: Record<string, string | null>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === "string" && v) p.set(k, v);
  for (const [k, v] of Object.entries(patch)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  return p.size ? `?${p}` : "";
}

function StockTile({ c, active }: { c: StockCard; active: boolean }) {
  const pct = (n: number) => (c.total ? `${(n / c.total) * 100}%` : "0%");
  return (
    <Link
      href={active ? "/assets" : `/assets?category=${c.categoryId}`}
      aria-current={active ? "true" : undefined}
      className="group flex flex-col gap-3 rounded-[10px] border border-border bg-surface shadow-card p-4 transition hover:border-primary/40 hover:shadow-sm aria-[current=true]:border-primary aria-[current=true]:ring-2 aria-[current=true]:ring-primary/15"
    >
      <div className="flex items-center gap-3">
        <CategoryBadge icon={c.icon} size={36} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{c.name}</div>
          <div className="text-xs text-fg-muted">{c.valuePaise ? fmtPaiseShort(c.valuePaise) : "No cost recorded"}</div>
        </div>
        <span className="text-[22px] leading-7 font-semibold tnum">{c.total}</span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-subtle" aria-hidden>
        <span className="bg-primary" style={{ width: pct(c.issued) }} />
        <span className="bg-success" style={{ width: pct(c.inStock) }} />
        <span className="bg-warning" style={{ width: pct(c.inRepair) }} />
        <span className="bg-danger" style={{ width: pct(c.lost) }} />
      </div>
      <p className="text-xs text-fg-muted">
        <span className="tnum">{c.issued}</span> issued · <span className="font-medium text-success tnum">{c.inStock}</span> available
        {c.inRepair ? <> · <span className="tnum">{c.inRepair}</span> in repair</> : null}
        {c.lost ? <> · <span className="text-danger tnum">{c.lost}</span> lost</> : null}
      </p>
    </Link>
  );
}

async function RegisterView({ ctx, sp }: { ctx: AppContext; sp: SP }) {
  const tabs = await assetTabs(ctx);
  const status = one(sp.status);
  const filters = {
    q: one(sp.q),
    status: status && (ASSET_STATUSES as readonly string[]).includes(status) ? (status as AssetStatusKey) : undefined,
    categoryId: one(sp.category),
    branchId: one(sp.branch),
    page: Number(one(sp.page)) || 1,
  };
  const [list, stock, opts] = await Promise.all([listAssets(ctx, filters), stockOverview(ctx), assetFormOptions(ctx)]);
  const t = stock.ok ? stock.data.totals : null;
  const res = list.ok ? list.data : null;
  const filtered = !!(filters.q || filters.status || filters.categoryId || filters.branchId);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Assets"
        description={t ? `${t.total} assets · ${t.issued} issued · ${t.inStock} in stock · ${fmtPaiseShort(t.valuePaise)} at cost` : "Company property and who holds it."}
        actions={tabs.manage ? <AddAssetButton /> : undefined}
      />
      <AssetsSubNav items={tabs.items} active="/assets" />

      {tabs.manage && tabs.counts.ready > 0 && (
        <Link href="/assets/requests" className="flex items-center gap-3 rounded-[10px] border border-info/30 bg-info-soft px-4 py-3 text-sm">
          <Inbox className="size-5 shrink-0 text-info" aria-hidden />
          <span className="flex-1">
            <span className="font-semibold">{tabs.counts.ready} approved {tabs.counts.ready === 1 ? "request is" : "requests are"} waiting for an asset.</span> Issue from stock in two taps.
          </span>
          <span className="font-medium text-primary">Open</span>
        </Link>
      )}

      {stock.ok && stock.data.cards.length > 0 && (
        <section aria-label="Stock by category" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {stock.data.cards.map((c) => (
            <StockTile key={c.categoryId} c={c} active={filters.categoryId === c.categoryId} />
          ))}
        </section>
      )}

      <Card className="overflow-hidden">
        <div className="border-b border-border p-4">
          <Suspense>
            <RegisterFilters
              categories={opts.ok ? opts.data.categories.map((c) => ({ id: c.id, name: c.name })) : []}
              branches={opts.ok ? opts.data.branches : []}
            />
          </Suspense>
          {res && (
            <p className="mt-2 text-xs text-fg-muted">
              {res.total === 0 ? "No assets" : `${res.total} ${res.total === 1 ? "asset" : "assets"}`}
              {filtered ? " match" : ""}
              {!filters.status ? " · retired ones are hidden; pick Retired to see them" : ""}
            </p>
          )}
        </div>
        {!res || res.items.length === 0 ? (
          <EmptyState
            icon={PackageSearch}
            title={filtered ? "No assets match these filters." : "No assets in the register yet."}
            action={
              filtered ? (
                <Button asChild variant="secondary" size="sm"><Link href="/assets">Clear filters</Link></Button>
              ) : tabs.manage ? (
                <Button asChild size="sm"><Link href="/assets/new"><Plus /> Add the first asset</Link></Button>
              ) : undefined
            }
          />
        ) : (
          <RegisterTable items={res.items} />
        )}
      </Card>

      {res && res.pages > 1 && (
        <nav aria-label="Pages" className="flex items-center justify-between gap-3">
          {res.page > 1 ? (
            <Button asChild variant="secondary"><Link href={`/assets${withParams(sp, { page: String(res.page - 1) })}`}><ChevronLeft /> Previous</Link></Button>
          ) : <span />}
          <span className="text-sm text-fg-muted tnum">Page {res.page} of {res.pages}</span>
          {res.page < res.pages ? (
            <Button asChild variant="secondary"><Link href={`/assets${withParams(sp, { page: String(res.page + 1) })}`}>Next <ChevronRight /></Link></Button>
          ) : <span />}
        </nav>
      )}
    </div>
  );
}

export default async function AssetsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const ctx = await requireRoute("/assets");
  const tabs = await assetTabs(ctx);
  if (tabs.register) return <RegisterView ctx={ctx} sp={await searchParams} />;
  if (tabs.self) return <MyAssetsView ctx={ctx} active="/assets" />;
  // Supervisors without self-service (rare): straight to the team view.
  redirect("/assets/team");
}
