import Link from "next/link";
import { CheckCheck, Inbox, History } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  APPROVAL_MODULES,
  APPROVAL_MODULE_LABEL,
  APPROVAL_TABS,
  canApproveInBulk,
  canManageApprovalSettings,
  canSeeAllApprovals,
  countWaitingByModule,
  listApprovals,
  type ApprovalModule,
  type ApprovalTab,
} from "@/lib/services/approvals";
import { ApprovalCard } from "./_components/approval-card";
import { ApproveAllButton } from "./_components/approve-all";
import { ApprovalTimingForm, OutsidePunchRuleForm } from "./_components/rule-form";

export const metadata = { title: "Approvals" };

const EMPTY: Record<ApprovalTab, { icon: typeof Inbox; text: string }> = {
  waiting: { icon: CheckCheck, text: "You're all caught up." },
  done: { icon: History, text: "Requests you approve or reject will show here." },
  all: { icon: Inbox, text: "No requests are waiting for anyone right now." },
};

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission("approvals.inbox");
  const sp = await searchParams;
  const canSeeAll = canSeeAllApprovals(ctx);
  const rawTab = typeof sp.tab === "string" ? sp.tab : "waiting";
  const tab: ApprovalTab = (APPROVAL_TABS as readonly string[]).includes(rawTab) && (rawTab !== "all" || canSeeAll) ? (rawTab as ApprovalTab) : "waiting";
  const page = Math.max(1, Number(typeof sp.page === "string" ? sp.page : 1) || 1);
  const rawType = typeof sp.type === "string" ? sp.type : "";
  const type = (APPROVAL_MODULES as readonly string[]).includes(rawType) ? (rawType as ApprovalModule) : undefined;

  const [res, byModule] = await Promise.all([listApprovals(ctx, { tab, page, module: type }), countWaitingByModule(ctx)]);
  const list = res.ok ? res.data : null;
  const waiting = Object.values(byModule).reduce<number>((a, b) => a + (b ?? 0), 0);
  const bulk = tab === "waiting" && list ? list.items.filter(canApproveInBulk) : [];
  const heldBack = tab === "waiting" && list ? list.items.filter((c) => c.canDecide).length - bulk.length : 0;

  const tabs: { key: ApprovalTab; label: string; count?: number }[] = [
    { key: "waiting", label: "Waiting", count: waiting },
    { key: "done", label: "Done by me" },
    ...(canSeeAll ? [{ key: "all" as const, label: "All open" }] : []),
  ];
  const href = (t: ApprovalTab, p = 1, m: ApprovalModule | undefined = type) =>
    `/approvals?tab=${t}${m ? `&type=${m}` : ""}${p > 1 ? `&page=${p}` : ""}`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Approvals"
        description={
          waiting === 0
            ? "Nothing is waiting for you. Leave, attendance, timesheets, assets and payroll requests all come here."
            : `${waiting} ${waiting === 1 ? "request is" : "requests are"} waiting for your decision.`
        }
        actions={bulk.length > 1 ? <ApproveAllButton ids={bulk.map((c) => c.id)} names={[...new Set(bulk.map((c) => c.requester?.name ?? "someone"))]} heldBack={heldBack} /> : undefined}
      />

      <nav aria-label="Approval lists" className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={href(t.key)}
            aria-current={t.key === tab ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium",
              t.key === tab ? "border-primary text-primary" : "border-transparent text-fg-muted hover:text-fg",
            )}
          >
            {t.label}
            {t.count ? <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-white tnum">{t.count}</span> : null}
          </Link>
        ))}
      </nav>

      <nav aria-label="Filter by type" className="-mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        {[undefined, ...APPROVAL_MODULES].map((m) => {
          const n = m ? (byModule[m] ?? 0) : waiting;
          if (m && tab === "waiting" && n === 0 && type !== m) return null;
          const on = type === m;
          return (
            <Link
              key={m ?? "all"}
              href={href(tab, 1, m)}
              aria-current={on ? "true" : undefined}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors",
                on ? "border-navy bg-navy text-white" : "border-border bg-surface text-fg-muted hover:border-primary/50 hover:text-fg",
              )}
            >
              {m ? APPROVAL_MODULE_LABEL[m] : "All types"}
              {tab === "waiting" && n > 0 && <span className={cn("tnum text-xs", on ? "text-white/80" : "text-fg-muted")}>{n}</span>}
            </Link>
          );
        })}
      </nav>

      {tab === "all" && <OutsidePunchRuleForm value={ctx.tenant.outsidePunchApproval} canManage={canManageApprovalSettings(ctx)} />}
      {tab === "all" && (
        <ApprovalTimingForm reminder={ctx.tenant.approvalReminderHours} escalate={ctx.tenant.approvalEscalateHours} canManage={canManageApprovalSettings(ctx)} />
      )}

      {!list ? (
        <Card>
          <EmptyState icon={Inbox} title={res.ok ? "" : res.error} />
        </Card>
      ) : list.items.length === 0 ? (
        <Card>
          <EmptyState
            icon={EMPTY[tab].icon}
            title={
              !ctx.employee && tab !== "all"
                ? "Approvals come to people with an employee record."
                : type
                  ? `No ${APPROVAL_MODULE_LABEL[type].toLowerCase()} requests here.`
                  : EMPTY[tab].text
            }
          />
        </Card>
      ) : (
        <>
          <p className="text-xs text-fg-muted">
            {list.total} {list.total === 1 ? "request" : "requests"}
            {list.total > list.pageSize && ` · page ${list.page} of ${Math.ceil(list.total / list.pageSize)}`}
          </p>
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
            {list.items.map((c) => (
              <ApprovalCard key={c.id} card={c} />
            ))}
          </div>
          {(list.page > 1 || list.hasMore) && (
            <div className="flex justify-between gap-2">
              {list.page > 1 ? (
                <Button variant="secondary" asChild>
                  <Link href={href(tab, list.page - 1)}>Previous</Link>
                </Button>
              ) : (
                <span />
              )}
              {list.hasMore && (
                <Button variant="secondary" asChild>
                  <Link href={href(tab, list.page + 1)}>Next</Link>
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
