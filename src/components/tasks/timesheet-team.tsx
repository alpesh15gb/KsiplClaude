"use client";

// Team timesheets (spec §8.3–8.4): who submitted, who hasn't, logged vs
// device hours with flags, bulk approve of clean weeks (never bulk return),
// and "Log for team member" for site staff without phones.
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarCheck, Check, ChevronRight, HardHat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { StatusPill } from "@/components/ui/badge";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/lib/utils";
import { formatMinutes } from "@/lib/services/tasks/core";
import type { teamTimesheets } from "@/lib/services/tasks/timesheets";
import type { StoredFlags, TeamEntryPerson } from "@/lib/services/tasks/admin";
import { approveManyAction, decideTimesheetAction } from "@/app/(app)/timesheets/actions";
import { PersonChip, TimesheetStatusPill } from "./shared";
import { FlagPill, PeriodNav, dayLabel, istDateTime, type ActivityLite, type ProjectLite } from "./timesheet-common";
import { TeamEntrySheet } from "./timesheet-team-entry";

export type TeamData = Awaited<ReturnType<typeof teamTimesheets>>;
type Row = TeamData["rows"][number];
type Filter = "all" | "waiting" | "returned" | "missing" | "approved";

export function TeamTimesheets({
  data,
  flags,
  scope,
  showScope,
  allLabel,
  today,
  roster,
  lookups,
}: {
  data: TeamData;
  flags: Record<string, StoredFlags>;
  scope: "direct" | "all";
  showScope: boolean;
  allLabel: string;
  today: string;
  roster: TeamEntryPerson[];
  lookups: { projects: ProjectLite[]; activities: ActivityLite[]; mode: string; teamEntryAutoApprove: boolean };
}) {
  const router = useRouter();
  const [filter, setFilter] = React.useState<Filter>(data.counts.waiting ? "waiting" : "all");
  const [entryOpen, setEntryOpen] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const week = data.range.fromKey;
  const base = `/timesheets/team?${scope === "all" ? "scope=all&" : ""}`;

  const flagsOf = (r: Row) => (r.sheetId ? flags[r.sheetId] : undefined);
  const isClean = (r: Row) => {
    const f = flagsOf(r);
    return r.canApprove && !!f && f.red.length === 0 && f.amber.length === 0 && f.incomplete.length === 0;
  };
  const clean = data.rows.filter(isClean);
  const returned = data.rows.filter((r) => r.status === "RETURNED").length;

  const shown = data.rows.filter((r) => {
    if (filter === "waiting") return r.status === "SUBMITTED";
    if (filter === "returned") return r.status === "RETURNED";
    if (filter === "approved") return r.status === "APPROVED";
    if (filter === "missing") return r.status !== "SUBMITTED" && r.status !== "APPROVED";
    return true;
  });

  const open = (r: Row) => `/timesheets/team?employee=${r.person.id}&week=${week}`;

  const approveOne = async (r: Row) => {
    if (!r.sheetId) return;
    setBusy(r.sheetId);
    try {
      const res = await decideTimesheetAction({ sheetId: r.sheetId, decision: "approve" });
      if (res.ok) toast.success(`Approved ${r.person.name}'s timesheet.`);
      else toast.error(res.error);
    } catch {
      toast.error("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  const chips: { key: Filter; label: string; count: number; tone: "info" | "warning" | "neutral" | "success" }[] = [
    { key: "waiting", label: "Waiting", count: data.counts.waiting, tone: "info" },
    { key: "missing", label: "Not submitted", count: data.counts.notSubmitted, tone: "neutral" },
    { key: "returned", label: "Rejected", count: returned, tone: "warning" },
    { key: "approved", label: "Approved", count: data.counts.approved, tone: "success" },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center">
        <PeriodNav range={data.range} navBase={base} today={today} />
        {showScope && (
          <Segmented
            label="Whose timesheets"
            value={scope}
            className="w-full sm:w-auto"
            items={[
              { key: "direct", label: "Direct reports", href: `/timesheets/team?scope=direct&week=${week}` },
              { key: "all", label: allLabel, href: `/timesheets/team?scope=all&week=${week}` },
            ]}
          />
        )}
        <div className="flex flex-wrap gap-2 lg:ml-auto">
          {roster.length > 0 && lookups.mode !== "OFF" && (
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => setEntryOpen(true)}>
              <HardHat /> Log for team member
            </Button>
          )}
          {clean.length > 0 && (
            <ConfirmDialog
              trigger={
                <Button className="flex-1 sm:flex-none">
                  <Check /> Approve {clean.length} with no flags
                </Button>
              }
              title={`Approve ${clean.length} ${clean.length === 1 ? "timesheet" : "timesheets"}?`}
              description={
                <div>
                  <p>These match the device hours on every day. They&rsquo;ll be approved and locked.</p>
                  <ul className="mt-3 max-h-48 overflow-y-auto rounded-md border border-border text-fg">
                    {clean.map((r) => (
                      <li key={r.person.id} className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-0">
                        <span className="truncate">{r.person.name}</span>
                        <span className="tnum text-fg-muted">{formatMinutes(r.logged)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              }
              confirmLabel={`Approve ${clean.length}`}
              onConfirm={async () => {
                const res = await approveManyAction(clean.map((r) => r.sheetId!));
                if (res.ok) toast.success(res.message ?? "Approved.");
                else toast.error(res.error);
                router.refresh();
              }}
            />
          )}
        </div>
      </div>

      {/* Counts double as filters */}
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter by status">
        <FilterChip active={filter === "all"} onClick={() => setFilter("all")} label="Everyone" count={data.rows.length} />
        {chips.map((c) => (
          <FilterChip key={c.key} active={filter === c.key} onClick={() => setFilter(c.key)} label={c.label} count={c.count} tone={c.tone} />
        ))}
        <span className="ml-auto hidden items-center text-sm text-fg-muted tnum sm:inline-flex">
          Logged {formatMinutes(data.counts.logged)} · Device {formatMinutes(data.counts.device)}
        </span>
      </div>

      {data.rows.length === 0 ? (
        <Card>
          <EmptyState icon={CalendarCheck} title={scope === "direct" ? "No one reports to you directly, so there are no timesheets to show." : "No timesheets to show for this week."} />
        </Card>
      ) : shown.length === 0 ? (
        <Card>
          <EmptyState icon={CalendarCheck} title={filter === "waiting" ? "Nothing is waiting for your approval. You're all caught up." : "No one in this group."} action={<Button variant="secondary" onClick={() => setFilter("all")}>Show everyone</Button>} />
        </Card>
      ) : (
        <>
          {/* Desktop table */}
          <Card className="hidden overflow-hidden lg:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[13px] text-fg-muted">
                  <th className="px-4 py-2.5 font-medium">Person</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 text-right font-medium">Logged</th>
                  <th className="px-4 py-2.5 text-right font-medium">Device</th>
                  <th className="px-4 py-2.5 font-medium">Check</th>
                  <th className="px-4 py-2.5 font-medium">Submitted</th>
                  <th className="w-44 px-4 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.person.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-subtle/60" onClick={() => router.push(open(r))}>
                    <td className="px-4 py-2.5">
                      <PersonChip name={r.person.name} photoUrl={r.person.photoUrl} sub={[r.person.designation, r.person.code].filter(Boolean).join(" · ")} />
                      <WorkChips work={r.work} />
                    </td>
                    <td className="px-4 py-2.5">
                      <TimesheetStatusPill status={r.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold tnum">{r.logged ? formatMinutes(r.logged) : <span className="font-normal text-muted">—</span>}</td>
                    <td className="px-4 py-2.5 text-right tnum text-fg-muted">{r.device ? formatMinutes(r.device) : "—"}</td>
                    <td className="px-4 py-2.5">
                      <RowFlag row={r} flags={flagsOf(r)} />
                    </td>
                    <td className="px-4 py-2.5 text-xs text-fg-muted">{r.submittedAt ? istDateTime(r.submittedAt) : ""}</td>
                    <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1">
                        {isClean(r) ? (
                          <Button size="sm" variant="secondary" disabled={busy === r.sheetId} onClick={() => approveOne(r)} aria-label={`Approve timesheet for ${r.person.name}`}>
                            <Check /> {busy === r.sheetId ? "Approving…" : "Approve"}
                          </Button>
                        ) : r.canApprove ? (
                          <Link href={open(r)} className="inline-flex h-9 items-center rounded-[6px] px-3 text-sm font-medium text-primary hover:bg-primary-soft">
                            Review
                          </Link>
                        ) : null}
                        <Link href={open(r)} aria-label={`Open ${r.person.name}'s week`} className="rounded p-1.5 text-fg-muted hover:bg-subtle hover:text-fg">
                          <ChevronRight className="size-4" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Phone list */}
          <Card className="divide-y divide-border lg:hidden">
            {shown.map((r) => (
              <div key={r.person.id} className="flex items-center gap-3 px-4 py-3">
                <Link href={open(r)} className="flex min-w-0 flex-1 items-center gap-3" aria-label={`Open ${r.person.name}'s week`}>
                  <PersonChip name={r.person.name} photoUrl={r.person.photoUrl} size={36} sub={<span className="tnum">{r.logged ? `${formatMinutes(r.logged)} logged` : "Nothing logged"}{r.device ? ` · device ${formatMinutes(r.device)}` : ""}</span>} />
                </Link>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <TimesheetStatusPill status={r.status} />
                  <RowFlag row={r} flags={flagsOf(r)} compact />
                </div>
                {isClean(r) ? (
                  <Button size="icon" variant="secondary" disabled={busy === r.sheetId} onClick={() => approveOne(r)} aria-label={`Approve timesheet for ${r.person.name}`}>
                    <Check />
                  </Button>
                ) : (
                  <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden />
                )}
              </div>
            ))}
          </Card>
        </>
      )}

      {roster.length > 0 && (
        <TeamEntrySheet open={entryOpen} onOpenChange={setEntryOpen} roster={roster} days={data.range.days} today={today} projects={lookups.projects} activities={lookups.activities} mode={lookups.mode} autoApprove={lookups.teamEntryAutoApprove} />
      )}
    </div>
  );
}

function FilterChip({ active, onClick, label, count, tone = "neutral" }: { active: boolean; onClick: () => void; label: string; count: number; tone?: "info" | "warning" | "neutral" | "success" }) {
  const dot = { info: "bg-info", warning: "bg-warning", neutral: "bg-muted", success: "bg-success" }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition-colors lg:min-h-9",
        active ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-fg hover:bg-subtle",
      )}
    >
      {label !== "Everyone" && <span aria-hidden className={cn("size-2 rounded-full", dot)} />}
      {label}
      <span className="tnum font-semibold">{count}</span>
    </button>
  );
}

function RowFlag({ row, flags, compact }: { row: Row; flags?: StoredFlags; compact?: boolean }) {
  if (flags && (row.status === "SUBMITTED" || row.status === "APPROVED")) {
    if (flags.red.length) return <StatusPill tone="danger" title={flags.red.map(dayLabel).join(", ")}>{compact ? `${flags.red.length}d over device` : `More than device on ${flags.red.length} ${flags.red.length === 1 ? "day" : "days"}`}</StatusPill>;
    if (flags.incomplete.length) return <StatusPill className="border border-dashed border-danger bg-transparent text-danger" title={flags.incomplete.map(dayLabel).join(", ")}>Missing punch</StatusPill>;
    if (flags.amber.length) return <StatusPill tone="warning" title={flags.amber.map(dayLabel).join(", ")}>{compact ? `${flags.amber.length}d under device` : `Less than device on ${flags.amber.length} ${flags.amber.length === 1 ? "day" : "days"}`}</StatusPill>;
    return <StatusPill tone="success">{compact ? "Matches" : "Matches device"}</StatusPill>;
  }
  if (!row.device) return compact ? null : <span className="text-xs text-muted">No punches</span>;
  return <FlagPill flag={row.flag} logged={row.logged} device={row.device} short={compact} />;
}

/** What the person worked on this period, biggest first (e.g. "RA bill · RA-07 6h"). */
function WorkChips({ work }: { work?: { label: string; minutes: number; kind: string | null }[] }) {
  if (!work?.length) return null;
  const top = work.slice(0, 3);
  return (
    <div className="mt-1 flex flex-wrap gap-1 pl-10 text-xs">
      {top.map((w, i) => (
        <span key={i} className="max-w-56 truncate rounded bg-subtle px-1.5 py-0.5 text-fg-muted" title={w.label}>
          {w.label} <span className="tnum font-medium text-fg">{formatMinutes(w.minutes)}</span>
        </span>
      ))}
      {work.length > 3 && <span className="px-1 py-0.5 text-fg-muted">+{work.length - 3} more</span>}
    </div>
  );
}
