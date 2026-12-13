import Link from "next/link";
import { Bell, CheckCircle2, AlertTriangle, ClipboardList, Clock, MessageSquare, Sunset } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { listNotifications } from "@/lib/services/tasks/notify";
import { istDateKey, istTime, addDaysKey } from "@/lib/services/tasks/core";
import { formatShortDate, to12h } from "@/components/tasks/shared";
import { MarkAllRead } from "@/components/tasks/updates-list";
import { cn } from "@/lib/utils";

export const metadata = { title: "Updates" };

function iconFor(kind: string) {
  if (kind.includes("done") || kind.includes("approved") || kind.includes("verified")) return { Icon: CheckCircle2, tone: "text-success bg-success-soft" };
  if (kind.includes("blocked") || kind.includes("overdue") || kind.includes("returned") || kind.includes("reopen")) return { Icon: AlertTriangle, tone: "text-warning bg-warning-soft" };
  if (kind.includes("comment") || kind.includes("mention")) return { Icon: MessageSquare, tone: "text-info bg-info-soft" };
  if (kind.includes("summary") || kind.includes("digest")) return { Icon: Sunset, tone: "text-primary bg-primary-soft" };
  if (kind.startsWith("timesheet")) return { Icon: Clock, tone: "text-primary bg-primary-soft" };
  return { Icon: ClipboardList, tone: "text-primary bg-primary-soft" };
}

export default async function UpdatesPage() {
  const ctx = await requirePermission("tasks.self");
  const now = new Date();
  const data = ctx.employee ? await listNotifications(ctx.tenant.id, ctx.employee.id, 60, now) : { items: [], unread: 0 };
  const today = istDateKey(now);
  const yesterday = addDaysKey(today, -1);
  const groups = new Map<string, typeof data.items>();
  for (const n of data.items) {
    const k = istDateKey(n.createdAt);
    const label = k === today ? "Today" : k === yesterday ? "Yesterday" : formatShortDate(k, true);
    groups.set(label, [...(groups.get(label) ?? []), n]);
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <PageHeader
        title="Updates"
        description={data.unread ? `${data.unread} new since you last looked` : "Work you were given, finished or asked about."}
        actions={data.unread ? <MarkAllRead /> : undefined}
      />
      {data.items.length === 0 ? (
        <EmptyState icon={Bell} title="No updates yet" action={<p className="max-w-sm text-sm text-fg-muted">When someone assigns you work, finishes a task you gave, or comments, it shows up here.</p>} />
      ) : (
        [...groups.entries()].map(([label, items]) => (
          <section key={label} aria-label={label} className="flex flex-col gap-2">
            <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-fg-muted">{label}</h2>
            <ul className="divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-surface shadow-card">
              {items.map((n) => {
                const { Icon, tone } = iconFor(n.kind);
                const unread = !n.readAt;
                const inner = (
                  <div className={cn("flex gap-3 px-4 py-3.5", unread && "bg-primary-soft/30")}>
                    <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", tone)}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-3">
                        <p className={cn("text-sm", unread ? "font-semibold" : "font-medium")}>{n.title}</p>
                        <span className="tnum shrink-0 text-xs text-fg-muted">{to12h(istTime(n.createdAt))}</span>
                      </div>
                      {n.body ? <p className="mt-0.5 line-clamp-2 text-sm text-fg-muted">{n.body}</p> : null}
                      {n.count > 1 ? <StatusPill tone="neutral" className="mt-1.5">{n.count} updates</StatusPill> : null}
                    </div>
                    {unread ? <span aria-label="New" className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" /> : null}
                  </div>
                );
                return <li key={n.id}>{n.href ? <Link href={n.href} className="block hover:bg-subtle">{inner}</Link> : inner}</li>;
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
