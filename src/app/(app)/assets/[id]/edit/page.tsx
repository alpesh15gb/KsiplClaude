import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { AssetForm } from "@/components/assets/client";
import { assetFormOptions } from "@/lib/services/assets/register";
import { prisma } from "@/lib/db";
import { dateKey } from "@/lib/services/assets/common";

export const metadata = { title: "Edit asset" };

export default async function EditAssetPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission("assets.manage");
  const { id } = await params;
  const a = await prisma.asset.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!a) notFound();
  if (a.status === "RETIRED") forbidden();
  const opts = await assetFormOptions(ctx);
  if (!opts.ok) forbidden();
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        back={<Link href={`/assets/${a.id}`} className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> {a.tag}</Link>}
        title={`Edit ${a.tag}`}
        description="Changes are recorded in the asset's history."
      />
      <AssetForm
        id={a.id}
        categories={opts.data.categories}
        branches={opts.data.branches}
        initial={{
          categoryId: a.categoryId,
          tag: a.tag,
          name: a.name,
          serialNumber: a.serialNumber ?? "",
          make: a.make ?? "",
          model: a.model ?? "",
          purchaseDate: dateKey(a.purchaseDate) ?? "",
          purchaseCost: a.purchaseCostPaise !== null ? String(a.purchaseCostPaise / 100) : "",
          warrantyEnd: dateKey(a.warrantyEnd) ?? "",
          condition: a.condition,
          branchId: a.branchId ?? "",
          locationNote: a.locationNote ?? "",
          notes: a.notes ?? "",
        }}
      />
    </div>
  );
}
