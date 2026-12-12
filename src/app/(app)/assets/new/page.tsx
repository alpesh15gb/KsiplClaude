import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { PageHeader } from "@/components/ui/misc";
import { AssetForm } from "@/components/assets/client";
import { assetFormOptions } from "@/lib/services/assets/register";

export const metadata = { title: "Add asset" };

export default async function NewAssetPage({ searchParams }: { searchParams: Promise<{ category?: string }> }) {
  const ctx = await requireRoute("/assets/new");
  const opts = await assetFormOptions(ctx);
  if (!opts.ok) forbidden();
  const sp = await searchParams;
  const cat = opts.data.categories.find((c) => c.id === sp.category && c.isActive);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        back={<Link href="/assets" className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> Register</Link>}
        title="Add an asset"
        description="It goes into stock; issue it to someone from its page."
      />
      <AssetForm
        categories={opts.data.categories}
        branches={opts.data.branches}
        initial={{
          categoryId: cat?.id ?? "",
          tag: "",
          name: "",
          serialNumber: "",
          make: "",
          model: "",
          purchaseDate: "",
          purchaseCost: "",
          warrantyEnd: "",
          condition: "NEW",
          branchId: "",
          locationNote: "",
          notes: "",
        }}
      />
    </div>
  );
}
