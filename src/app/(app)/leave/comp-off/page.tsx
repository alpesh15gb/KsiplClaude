import Link from "next/link";
import { ArrowLeft, Clock3 } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { listCompOff } from "@/lib/services/leave/admin";
import { fmtDate, fmtDays, todayIST } from "@/lib/services/leave/engine/dates";
import { ClaimForm } from "./claim-form";

export const metadata = { title: "Comp-off" };

const STATUS: Record<string, { label: string; tone: "warning" | "success" | "info" | "neutral" | "danger" }> = {
  PENDING: { label: "Waiting for approval", tone: "warning" },
  CREDITED: { label: "Available", tone: "success" },
  PARTLY_USED: { label: "Partly used", tone: "info" },
  USED: { label: "Used", tone: "neutral" },
  EXPIRED: { label: "Expired", tone: "neutral" },
  REJECTED: { label: "Rejected", tone: "danger" },
};

export default async function CompOffPage() {
  const ctx = await requireRoute("/leave");
  const res = await listCompOff(ctx);
  const items = res.ok ? res.data.items : [];
  const available = items.filter((i) => i.status === "CREDITED" || i.status === "PARTLY_USED").reduce((s, i) => s + i.days - i.usedDays, 0);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <PageHeader
        back={<Link href="/leave" className="mb-2 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ArrowLeft className="size-4" /> Leave</Link>}
        title="Comp-off"
        description="Worked on a weekly off or a holiday? Claim a day off in return. Your manager approves it."
      />
      <ClaimForm today={todayIST()} />
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Your comp-off</h2>
          <span className="text-sm text-fg-muted"><span className="font-semibold text-fg tnum">{fmtDays(available)}</span> available</span>
        </div>
        {items.length === 0 ? (
          <EmptyState icon={Clock3} title="No comp-off yet." />
        ) : (
          <ul className="divide-y divide-border">
            {items.map((i) => {
              const s = STATUS[i.status] ?? { label: i.status, tone: "neutral" as const };
              return (
                <li key={i.id} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">Worked on {fmtDate(i.workedDate)} · {fmtDays(i.days)}</div>
                    <div className="truncate text-xs text-fg-muted">
                      {i.status === "PENDING" || i.status === "REJECTED" ? i.note || "No note" : `Use by ${fmtDate(i.expiresOn)}${i.usedDays ? ` · ${fmtDays(i.usedDays)} used` : ""}`}
                    </div>
                  </div>
                  <StatusPill tone={s.tone}>{s.label}</StatusPill>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
