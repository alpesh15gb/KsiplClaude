import Link from "next/link";
import { ArrowLeft, PackageSearch } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { RequestForm } from "@/components/assets/client";
import { listCategories } from "@/lib/services/assets/categories";
import { requestChain } from "@/lib/services/assets/requests";
import { fmtDate, people } from "@/lib/services/assets/common";

export const metadata = { title: "Request an asset" };

export default async function RequestAssetPage({ searchParams }: { searchParams: Promise<{ category?: string }> }) {
  const ctx = await requireRoute("/assets/request");
  const me = ctx.actor.employeeId;
  const back = <Link href="/assets/mine" className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> My assets</Link>;
  if (!me) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader back={back} title="Request an asset" />
        <Card><EmptyState icon={PackageSearch} title="Your login isn't linked to an employee record, so you can't ask for an asset. Ask HR." /></Card>
      </div>
    );
  }
  const T = ctx.tenant.id;
  const [cats, held, open, chain] = await Promise.all([
    listCategories(ctx, { requestableOnly: true }),
    prisma.assetAssignment.findMany({ where: { tenantId: T, employeeId: me, returnedAt: null }, select: { asset: { select: { categoryId: true } } } }),
    prisma.assetRequest.findMany({ where: { tenantId: T, employeeId: me, status: { in: ["PENDING", "APPROVED"] } }, select: { categoryId: true, status: true, createdAt: true } }),
    requestChain(T, me),
  ]);
  const names = await people(T, chain.map((c) => c.employeeId));
  const mgr = chain.find((c) => c.as === "MANAGER");
  const hrCount = chain.filter((c) => c.as === "HR_ADMIN").length;
  const chainText = [mgr ? `${names.get(mgr.employeeId)?.name ?? "your manager"} (your manager)` : null, hrCount ? "then HR" : null].filter(Boolean).join(", ") || "HR, to issue it";
  const sp = await searchParams;
  const categories = (cats.ok ? cats.data : []).map((c) => {
    const o = open.find((r) => r.categoryId === c.id);
    return {
      id: c.id,
      name: c.name,
      icon: c.icon,
      description: c.description,
      holds: held.filter((h) => h.asset.categoryId === c.id).length,
      open: o ? (o.status === "PENDING" ? `Asked ${fmtDate(o.createdAt)}, waiting` : "Approved, HR will issue") : null,
    };
  });

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader back={back} title="Request an asset" description="Tell HR what you need and why. Your manager approves it first." />
      {categories.length === 0 ? (
        <Card><EmptyState icon={PackageSearch} title="HR hasn't set up anything you can ask for yet." /></Card>
      ) : (
        <RequestForm categories={categories} initialCategoryId={categories.find((c) => c.id === sp.category && !c.open)?.id} chainText={chainText} />
      )}
    </div>
  );
}
