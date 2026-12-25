import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft, Laptop } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { AssignmentList, HeldAssetCard } from "@/components/assets/views";
import { employeeAssetHistory } from "@/lib/services/assets/assignments";
import { canViewRegister } from "@/lib/services/assets/common";

export const metadata = { title: "Assets held" };

export default async function PersonAssetsPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const ctx = await requireRoute("/assets");
  const { employeeId } = await params;
  const res = await employeeAssetHistory(ctx, employeeId);
  if (!res.ok) {
    if (res.status === 404) notFound();
    forbidden();
  }
  const { employee, held, history } = res.data;
  const self = employeeId === ctx.actor.employeeId;
  const back = canViewRegister(ctx) ? { href: "/assets", label: "Register" } : self ? { href: "/assets", label: "My assets" } : { href: "/assets/team", label: "My team" };
  const returned = history.filter((h) => h.returnedAt).length;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        back={<Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> {back.label}</Link>}
        title={self ? "Everything you've held" : employee.name}
        description={
          <span className="inline-flex items-center gap-2">
            {!self && <Avatar name={employee.name} size={24} />}
            {[employee.code, employee.designation].filter(Boolean).join(" · ")}
          </span>
        }
      />
      <Card>
        <CardHeader title="Holds now" description={held.length ? `${held.length} ${held.length === 1 ? "item" : "items"}` : undefined} />
        {held.length === 0 ? (
          <EmptyState compact icon={Laptop} title="Nothing right now." className="mx-4 mb-4" />
        ) : (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {held.map((a) => <HeldAssetCard key={a.assignmentId} a={a} href={`/assets/${a.assetId}`} mine={self} />)}
          </div>
        )}
      </Card>
      <Card>
        <CardHeader title="History" description={`${history.length} issued · ${returned} returned`} />
        <div className="mt-2">
          <AssignmentList rows={history} by="person" />
        </div>
      </Card>
    </div>
  );
}
