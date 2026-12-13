import Link from "next/link";
import { CalendarRange, ChevronRight, Landmark, Users2 } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { StatusPill } from "@/components/ui/badge";
import { getLeaveSettings, listPolicies } from "@/lib/services/leave/admin";
import { SubNav } from "@/components/leave/bits";
import { leaveTabs } from "../_nav";
import { RuleEditor } from "./rule-editor";
import { GeneralSettings } from "./general-settings";
import { fmtNum } from "@/lib/services/leave/engine/dates";

export const metadata = { title: "Leave settings" };

const ACCRUAL: Record<string, string> = { YEARLY_UPFRONT: "given at the start of the year", MONTHLY: "added monthly", QUARTERLY: "added quarterly", PER_DAYS_WORKED: "earned by days worked", NONE: "" };

export default async function SettingsPage() {
  const ctx = await requireRoute("/leave/settings");
  const tabs = await leaveTabs(ctx);
  const [pol, set] = await Promise.all([listPolicies(ctx), getLeaveSettings(ctx)]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Leave" description="Leave policies, rules and the year-end run." />
      <SubNav items={tabs.items} active="/leave/settings" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { href: "/leave/holidays?view=calendars", icon: CalendarRange, title: "Holiday calendars", sub: "One list per state, published to branches" },
          { href: "/leave/year-end", icon: Landmark, title: "Year-end", sub: "Carry forward, lapse and encash" },
          { href: "/leave/balances", icon: Users2, title: "Balances", sub: "See and correct anyone's balance" },
        ].map((x) => (
          <Link key={x.href} href={x.href} className="flex items-center gap-3 rounded-[10px] border border-border bg-surface shadow-card p-4 hover:bg-subtle">
            <span className="flex size-10 items-center justify-center rounded-[10px] bg-primary-soft text-primary"><x.icon className="size-5" /></span>
            <span className="min-w-0 flex-1"><span className="block font-medium">{x.title}</span><span className="block truncate text-xs text-fg-muted">{x.sub}</span></span>
            <ChevronRight className="size-4 text-fg-muted" />
          </Link>
        ))}
      </div>

      {!pol.ok ? (
        <Card><EmptyState title={pol.error} /></Card>
      ) : (
        pol.data.policies.map((p) => (
          <Card key={p.id} className="overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
              <div>
                <h2 className="font-semibold">{p.name}</h2>
                <p className="text-xs text-fg-muted">
                  {p.appliesTo} {p.appliesTo === 1 ? "employee" : "employees"} · version {p.version}
                  {p.assignments.length ? ` · ${p.assignments.map((a) => a.text).join("; ")}` : ""}
                </p>
              </div>
              <StatusPill tone={p.status === "ACTIVE" ? "success" : "neutral"}>{p.status === "ACTIVE" ? "In use" : p.status.toLowerCase()}</StatusPill>
            </div>
            <ul className="divide-y divide-border">
              {p.items.map((i) => {
                const r = i.rules;
                const bits = [
                  r.accrualDays ? `${fmtNum(r.accrualDays)} days a year${ACCRUAL[r.accrualMethod] ? `, ${ACCRUAL[r.accrualMethod]}` : ""}` : null,
                  r.carryForwardMax ? `carry forward up to ${fmtNum(r.carryForwardMax)}` : r.lapseAtYearEnd ? "lapses at year-end" : null,
                  r.encashYearly ? "encashable" : null,
                  r.sandwichRule ? "sandwich rule" : null,
                  r.noticeDays ? `${r.noticeDays} days' notice` : null,
                  !r.allowedInProbation ? "not in probation" : null,
                ].filter(Boolean);
                return (
                  <li key={i.id} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: i.colour }} />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{i.name} <span className="text-fg-muted">· {i.code}</span>{!i.isPaid && <span className="text-xs text-fg-muted"> · unpaid</span>}</div>
                      <div className="truncate text-xs text-fg-muted">{bits.join(" · ") || "No limits set"}</div>
                    </div>
                    <RuleEditor itemId={i.id} name={`${i.name} in ${p.name}`} category={i.category} rules={r} />
                  </li>
                );
              })}
            </ul>
          </Card>
        ))
      )}
      {set.ok && <GeneralSettings s={{ backdateDaysDefault: set.data.backdateDaysDefault, coverageMinPercent: set.data.coverageMinPercent, cancelApprovedNeedsApproval: set.data.cancelApprovedNeedsApproval, optionalHolidayNeedsApproval: set.data.optionalHolidayNeedsApproval, autoAdjustAbsence: set.data.autoAdjustAbsence }} />}
    </div>
  );
}
