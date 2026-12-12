import Link from "next/link";
import { ClipboardCheck, Inbox } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { AssetsSubNav } from "@/components/assets/bits";
import { CloseRequestSheet, FulfilSheet } from "@/components/assets/client";
import { RequestRow } from "@/components/assets/views";
import { assetRequestQueue } from "@/lib/services/assets/requests";
import { assetTabs } from "../_nav";

export const metadata = { title: "Asset requests" };

export default async function AssetRequestsPage() {
  const ctx = await requireRoute("/assets/requests");
  const [tabs, res] = await Promise.all([assetTabs(ctx), assetRequestQueue(ctx)]);
  const q = res.ok ? res.data : { ready: [], pending: [], recent: [] };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Asset requests"
        description={
          q.ready.length
            ? `${q.ready.length} approved ${q.ready.length === 1 ? "request waits" : "requests wait"} for an asset from stock.`
            : "Approved requests show here for you to issue from stock."
        }
      />
      <AssetsSubNav items={tabs.items} active="/assets/requests" />

      <Card>
        <CardHeader title="Ready to issue" description="Approved by the manager and HR. Oldest and most urgent first." />
        {q.ready.length === 0 ? (
          <EmptyState icon={ClipboardCheck} title="Nothing to issue right now." className="py-8" />
        ) : (
          <div className="mt-2 divide-y divide-border">
            {q.ready.map((r) => (
              <RequestRow
                key={r.id}
                r={r}
                showName
                actions={
                  <>
                    <CloseRequestSheet id={r.id} name={r.employee.name} />
                    <FulfilSheet request={{ id: r.id, employee: { id: r.employee.id, name: r.employee.name }, category: { id: r.category.id, name: r.category.name } }} />
                  </>
                }
              />
            ))}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader
          title="Still in approval"
          description="Waiting for the manager or HR to decide."
          action={
            <Link href="/approvals" className="inline-flex items-center gap-1 text-sm font-medium text-primary">
              <Inbox className="size-4" aria-hidden /> Approvals
            </Link>
          }
        />
        {q.pending.length === 0 ? (
          <p className="px-4 pt-2 pb-4 text-sm text-fg-muted">None waiting.</p>
        ) : (
          <div className="mt-2 divide-y divide-border">
            {q.pending.map((r) => <RequestRow key={r.id} r={r} showName />)}
          </div>
        )}
      </Card>

      {q.recent.length > 0 && (
        <Card>
          <CardHeader title="Recently closed" />
          <div className="mt-2 divide-y divide-border">
            {q.recent.map((r) => <RequestRow key={r.id} r={r} showName />)}
          </div>
        </Card>
      )}
    </div>
  );
}
