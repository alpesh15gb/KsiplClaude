import Link from "next/link";
import { ChevronRight, Users } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { Segmented } from "@/components/ui/segmented";
import { AssetsSubNav, CategoryBadge } from "@/components/assets/bits";
import { teamHoldings } from "@/lib/services/assets/assignments";
import { fmtDate, todayIST } from "@/lib/services/assets/common";
import { cn } from "@/lib/utils";
import { assetTabs } from "../_nav";

export const metadata = { title: "My team's assets" };

export default async function TeamAssetsPage({ searchParams }: { searchParams: Promise<{ scope?: string }> }) {
  const ctx = await requireRoute("/assets/team");
  const tabs = await assetTabs(ctx);
  const sp = await searchParams;
  const res = await teamHoldings(ctx, { scope: sp.scope === "all" ? "all" : "direct" });
  const today = todayIST();

  if (!res.ok) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="My team's assets" />
        <AssetsSubNav items={tabs.items} active="/assets/team" />
        <Card><EmptyState icon={Users} title="No one reports to you, so there's no team to show." /></Card>
      </div>
    );
  }
  const d = res.data;
  const total = d.people.reduce((a, p) => a + p.assets.length, 0);
  const overdue = d.people.flatMap((p) => p.assets).filter((a) => a.expectedReturn && a.expectedReturn < today).length;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="My team's assets"
        description={`${d.people.length} ${d.people.length === 1 ? "person" : "people"} hold ${total} ${total === 1 ? "item" : "items"}${overdue ? ` · ${overdue} overdue for return` : ""}. Read-only; HR issues and takes back.`}
        actions={
          d.canSwitch ? (
            <Segmented
              label="Whose assets"
              value={d.scope}
              items={[
                { key: "direct", label: "Direct reports", href: "/assets/team" },
                { key: "all", label: "Everyone below me", href: "/assets/team?scope=all" },
              ]}
            />
          ) : undefined
        }
      />
      <AssetsSubNav items={tabs.items} active="/assets/team" />

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {d.people.map(({ person, assets }) => (
          <Card key={person.id} className="overflow-hidden">
            <Link href={`/assets/people/${person.id}`} className="flex items-center gap-3 border-b border-border px-4 py-3 hover:bg-subtle">
              <Avatar name={person.name} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{person.name}</div>
                <div className="truncate text-xs text-fg-muted">{[person.designation, person.direct ? null : "in your wider team"].filter(Boolean).join(" · ") || person.code}</div>
              </div>
              <span className="text-sm text-fg-muted tnum">{assets.length}</span>
              <ChevronRight className="size-4 text-fg-muted" aria-hidden />
            </Link>
            {assets.length === 0 ? (
              <p className="px-4 py-3 text-sm text-fg-muted">Holds nothing right now.</p>
            ) : (
              <ul className="divide-y divide-border">
                {assets.map((a) => {
                  const late = a.expectedReturn && a.expectedReturn < today;
                  return (
                    <li key={a.assignmentId}>
                      <Link href={`/assets/${a.assetId}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-subtle">
                        <CategoryBadge icon={a.category.icon} size={32} tone="muted" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm">{a.name}</div>
                          <div className="truncate text-xs text-fg-muted"><span className="font-mono">{a.tag}</span> · since {fmtDate(a.issuedAt)}</div>
                        </div>
                        {a.expectedReturn && (
                          <span className={cn("shrink-0 text-xs", late ? "font-medium text-danger" : "text-fg-muted")}>{late ? "Overdue" : `Due ${fmtDate(a.expectedReturn)}`}</span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
