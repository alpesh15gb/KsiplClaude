"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { LineType } from "@prisma/client";
import { AlertTriangle, CalendarClock, CheckCircle2, GitFork, History, Search, Users, X } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toaster";
import { cn, formatDate } from "@/lib/utils";
import { LINE_TYPE_LABEL, type HierarchyProblem, type ManagerRef, type ReportingRow } from "@/lib/services/hierarchy-core";
import type { ReportingLinesData } from "@/lib/services/hierarchy-service";
import { cancelScheduledChangeAction } from "../actions";
import { ChangeManagerSheet } from "./change-manager-sheet";
import { MoveTeamSheet } from "./move-team-sheet";
import { HistorySheet } from "./history-sheet";

type Show = "all" | "no-manager" | "manager-notice" | "manager-left" | "dotted" | "scheduled";

const SHOW_LABEL: Record<Show, string> = {
  all: "Everyone",
  "no-manager": "No manager",
  "manager-notice": "Manager on notice",
  "manager-left": "Manager has left",
  dotted: "Has a dotted line",
  scheduled: "Has a scheduled change",
};

export function ReportingLines({ data }: { data: ReportingLinesData }) {
  const [tab, setTab] = React.useState("people");
  const [q, setQ] = React.useState("");
  const [dept, setDept] = React.useState("");
  const [branch, setBranch] = React.useState("");
  const [show, setShow] = React.useState<Show>("all");

  const [changeFor, setChangeFor] = React.useState<{ row: ReportingRow; lineType: LineType } | null>(null);
  const [historyFor, setHistoryFor] = React.useState<ReportingRow | null>(null);
  const [moveOpen, setMoveOpen] = React.useState(false);
  const [moveFrom, setMoveFrom] = React.useState<string | null>(null);

  const tops = React.useMemo(() => new Set(data.topIds), [data.topIds]);
  const person = (id: string | null) => (id ? (data.people[id] ?? null) : null);

  const term = q.trim().toLowerCase();
  const rows = data.rows.filter((r) => {
    if (dept && r.departmentId !== dept) return false;
    if (branch && r.branchId !== branch) return false;
    const mgr = person(r.reportingManagerId);
    if (show === "no-manager" && (r.reportingManagerId || tops.has(r.id))) return false;
    if (show === "manager-notice" && mgr?.status !== "ON_NOTICE") return false;
    if (show === "manager-left" && !(r.reportingManagerId && (!mgr || mgr.status === "EXITED" || mgr.status === "DRAFT"))) return false;
    if (show === "dotted" && !r.dottedLineManagerId) return false;
    if (show === "scheduled" && r.scheduledCount === 0) return false;
    if (term) {
      const hay = [r.name, r.code, r.designation, r.department, mgr?.name].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
  const filtered = !!(term || dept || branch || show !== "all");
  const clear = () => {
    setQ("");
    setDept("");
    setBranch("");
    setShow("all");
  };

  const dangerCount = data.problems.filter((p) => p.severity === "danger").length;
  const openChange = (row: ReportingRow, lineType: LineType = "REPORTING") => setChangeFor({ row, lineType });
  const rowById = (id: string) => data.rows.find((r) => r.id === id) ?? null;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          onClick={() => {
            setMoveFrom(null);
            setMoveOpen(true);
          }}
        >
          <Users /> Move team
        </Button>
        <Button variant="tertiary" asChild>
          <Link href="/org-chart">
            <GitFork /> View org chart
          </Link>
        </Button>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="people">People ({data.rows.length})</TabsTrigger>
          <TabsTrigger value="scheduled">Scheduled ({data.scheduled.length})</TabsTrigger>
          <TabsTrigger value="checks">
            Checks{" "}
            {data.problems.length > 0 && (
              <span className={cn("ml-1 rounded-full px-1.5 text-xs tnum", dangerCount ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}>
                {data.problems.length}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="people">
          <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr]">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search name, code, designation or manager"
                aria-label="Search employees"
                className="h-12 w-full rounded-[6px] border border-border bg-surface pr-3 pl-9 placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none lg:h-10"
              />
            </div>
            <Select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
              <option value="">All departments</option>
              {data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <Select value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch">
              <option value="">All branches</option>
              {data.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Select value={show} onChange={(e) => setShow(e.target.value as Show)} aria-label="Show">
              {(Object.keys(SHOW_LABEL) as Show[]).map((s) => (
                <option key={s} value={s}>
                  {SHOW_LABEL[s]}
                </option>
              ))}
            </Select>
          </div>
          {filtered && (
            <div className="mb-3 flex items-center gap-2 text-sm text-fg-muted">
              Showing {rows.length} of {data.rows.length}
              <button type="button" onClick={clear} className="inline-flex min-h-11 items-center gap-1 px-2 text-primary hover:underline">
                <X className="size-4" /> Clear filters
              </button>
            </div>
          )}

          {rows.length === 0 ? (
            <Card>
              <EmptyState
                icon={Users}
                title={filtered ? (term ? `No one matches “${q.trim()}”.` : "No one matches these filters.") : "No active employees yet."}
                action={
                  filtered ? (
                    <Button variant="secondary" onClick={clear}>
                      Clear filters
                    </Button>
                  ) : (
                    <Button asChild variant="secondary">
                      <Link href="/people">Add employees</Link>
                    </Button>
                  )
                }
              />
            </Card>
          ) : (
            <>
              {/* Desktop table */}
              <Card className="hidden overflow-hidden md:block">
                <Table>
                  <THead>
                    <TR>
                      <TH>Employee</TH>
                      <TH>Designation</TH>
                      <TH>Department · Branch</TH>
                      <TH>Reporting manager</TH>
                      <TH>Dotted line</TH>
                      <TH className="text-right">
                        <span className="sr-only">Actions</span>
                      </TH>
                    </TR>
                  </THead>
                  <TBody>
                    {rows.map((r) => (
                      <TR key={r.id}>
                        <TD>
                          <div className="flex items-center gap-3">
                            <Avatar name={r.name} src={r.photoUrl} size={36} />
                            <div className="min-w-0">
                              <Link href={`/people/${r.id}`} className="block truncate font-medium hover:text-primary">
                                {r.name}
                              </Link>
                              <div className="flex items-center gap-1.5 text-xs text-fg-muted">
                                {r.code}
                                {r.directCount > 0 && <span>· Team of {r.directCount}</span>}
                                {r.status === "ON_NOTICE" && <StatusPill tone="warning">On notice</StatusPill>}
                              </div>
                            </div>
                          </div>
                        </TD>
                        <TD>
                          <div className="max-w-48 truncate">{r.designation ?? "—"}</div>
                          {r.designationLevel != null && <div className="text-xs text-fg-muted">Level {r.designationLevel}</div>}
                        </TD>
                        <TD>
                          <div className="max-w-48 truncate">{r.department ?? "—"}</div>
                          <div className="max-w-48 truncate text-xs text-fg-muted">{r.branch ?? "—"}</div>
                        </TD>
                        <TD>
                          <ManagerCell
                            manager={person(r.reportingManagerId)}
                            missing={!!r.reportingManagerId && !person(r.reportingManagerId)}
                            empty={tops.has(r.id) ? "Top of the chart" : null}
                            scheduled={r.scheduledCount > 0}
                            onClick={() => openChange(r, "REPORTING")}
                          />
                        </TD>
                        <TD>
                          <ManagerCell manager={person(r.dottedLineManagerId)} empty="—" onClick={() => openChange(r, "DOTTED")} quiet />
                        </TD>
                        <TD className="text-right whitespace-nowrap">
                          <Button size="sm" variant="secondary" onClick={() => openChange(r)}>
                            Change
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setHistoryFor(r)} aria-label={`History for ${r.name}`}>
                            <History />
                          </Button>
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </Card>

              {/* Phone cards */}
              <ul className="flex flex-col gap-2 md:hidden">
                {rows.map((r) => {
                  const mgr = person(r.reportingManagerId);
                  const dotted = person(r.dottedLineManagerId);
                  return (
                    <li key={r.id}>
                      <Card className="p-4">
                        <div className="flex items-start gap-3">
                          <Avatar name={r.name} src={r.photoUrl} size={40} />
                          <div className="min-w-0 flex-1">
                            <Link href={`/people/${r.id}`} className="block truncate font-medium">
                              {r.name}
                            </Link>
                            <div className="truncate text-xs text-fg-muted">
                              {[r.designation, r.department].filter(Boolean).join(" · ") || "—"}
                            </div>
                          </div>
                          {r.status === "ON_NOTICE" && <StatusPill tone="warning">On notice</StatusPill>}
                        </div>
                        <dl className="mt-3 grid grid-cols-1 gap-1.5 text-sm">
                          <div className="flex gap-2">
                            <dt className="w-24 shrink-0 text-fg-muted">Reports to</dt>
                            <dd className="min-w-0">
                              <ManagerText manager={mgr} missing={!!r.reportingManagerId && !mgr} empty={tops.has(r.id) ? "Top of the chart" : null} />
                            </dd>
                          </div>
                          {dotted && (
                            <div className="flex gap-2">
                              <dt className="w-24 shrink-0 text-fg-muted">Dotted line</dt>
                              <dd className="min-w-0">
                                <ManagerText manager={dotted} empty="—" />
                              </dd>
                            </div>
                          )}
                          {r.scheduledCount > 0 && (
                            <div className="flex items-center gap-1.5 text-xs text-info">
                              <CalendarClock className="size-3.5" aria-hidden /> Change scheduled
                            </div>
                          )}
                        </dl>
                        <div className="mt-3 grid grid-cols-2 gap-2">
                          <Button variant="secondary" onClick={() => openChange(r)}>
                            Change manager
                          </Button>
                          <Button variant="ghost" onClick={() => setHistoryFor(r)}>
                            <History /> History
                          </Button>
                        </div>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </TabsContent>

        <TabsContent value="scheduled">
          <ScheduledList data={data} />
        </TabsContent>

        <TabsContent value="checks">
          <ChecksPanel
            problems={data.problems}
            people={data.people}
            onFix={(p) => {
              const first = rowById(p.employeeIds[0]);
              if ((p.kind === "MANAGER_LEFT" || p.kind === "MANAGER_ON_NOTICE") && p.employeeIds[1]) {
                setMoveFrom(p.employeeIds[1]);
                setMoveOpen(true);
              } else if (first) {
                openChange(first, p.kind === "DOTTED_LEFT" ? "DOTTED" : "REPORTING");
              }
            }}
          />
        </TabsContent>
      </Tabs>

      <ChangeManagerSheet
        open={!!changeFor}
        onOpenChange={(o) => !o && setChangeFor(null)}
        employee={changeFor?.row ?? null}
        initialLineType={changeFor?.lineType}
        data={data}
      />
      <HistorySheet open={!!historyFor} onOpenChange={(o) => !o && setHistoryFor(null)} employee={historyFor} />
      <MoveTeamSheet open={moveOpen} onOpenChange={setMoveOpen} data={data} initialFromId={moveFrom} />
    </>
  );
}

function ManagerText({ manager, missing, empty }: { manager: ManagerRef | null; missing?: boolean; empty: string | null }) {
  if (missing) return <StatusPill tone="danger">Not found</StatusPill>;
  if (!manager) return empty ? <span className="text-fg-muted">{empty}</span> : <StatusPill tone="danger">No manager</StatusPill>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="font-medium">{manager.name}</span>
      {manager.status === "ON_NOTICE" && <StatusPill tone="warning">On notice</StatusPill>}
      {(manager.status === "EXITED" || manager.status === "DRAFT") && <StatusPill tone="danger">{manager.status === "EXITED" ? "Left" : "Not active"}</StatusPill>}
    </span>
  );
}

function ManagerCell({
  manager,
  missing,
  empty,
  scheduled,
  onClick,
  quiet,
}: {
  manager: ManagerRef | null;
  missing?: boolean;
  empty: string | null;
  scheduled?: boolean;
  onClick: () => void;
  quiet?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} className="group flex min-h-11 max-w-56 flex-col items-start justify-center text-left" title="Change">
      <span className={cn("text-sm group-hover:text-primary", quiet && !manager && "text-fg-muted")}>
        <ManagerText manager={manager} missing={missing} empty={empty} />
      </span>
      {manager?.designation && <span className="max-w-56 truncate text-xs text-fg-muted">{manager.designation}</span>}
      {scheduled && (
        <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-info">
          <CalendarClock className="size-3" aria-hidden /> Change scheduled
        </span>
      )}
    </button>
  );
}

function ScheduledList({ data }: { data: ReportingLinesData }) {
  const router = useRouter();
  if (data.scheduled.length === 0)
    return (
      <Card>
        <EmptyState icon={CalendarClock} title="No future-dated changes. Pick a future date when changing a manager to schedule one." />
      </Card>
    );
  const cancel = async (id: string) => {
    const res = await cancelScheduledChangeAction(id);
    if (res.ok) {
      toast.success(res.message ?? "Cancelled");
      router.refresh();
    } else toast.error(res.error);
  };
  return (
    <ul className="flex flex-col gap-2">
      {data.scheduled.map((s) => (
        <li key={s.id}>
          <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
            <div className="flex shrink-0 items-center gap-2 sm:w-36 sm:flex-col sm:items-start sm:gap-0.5">
              <span className="text-sm font-semibold tnum">{formatDate(s.effectiveFrom)}</span>
              <StatusPill tone="info">Scheduled</StatusPill>
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{s.employeeName}</div>
              <div className="text-sm">
                <span className="text-fg-muted">{LINE_TYPE_LABEL[s.lineType]}: </span>
                {s.oldManagerName ?? "Nobody"} → <span className="font-medium">{s.newManagerName ?? "Nobody"}</span>
              </div>
              {(s.reason || s.createdBy) && (
                <div className="text-xs text-fg-muted">
                  {s.reason}
                  {s.reason && s.createdBy ? " · " : ""}
                  {s.createdBy ? `Added by ${s.createdBy}` : ""}
                  {s.batchId ? " · part of a team move" : ""}
                </div>
              )}
            </div>
            <ConfirmDialog
              trigger={
                <Button variant="secondary" className="sm:shrink-0">
                  Cancel change
                </Button>
              }
              title="Cancel this scheduled change?"
              description={`${s.employeeName} will stay with ${s.oldManagerName ?? "their current manager"} instead of moving to ${s.newManagerName ?? "nobody"} on ${formatDate(s.effectiveFrom)}.`}
              confirmLabel="Cancel change"
              danger
              onConfirm={() => cancel(s.id)}
            />
          </Card>
        </li>
      ))}
    </ul>
  );
}

const FIX_LABEL: Record<HierarchyProblem["kind"], string | null> = {
  NO_MANAGER: "Set manager",
  MANAGER_LEFT: "Move team",
  MANAGER_ON_NOTICE: "Move team",
  DOTTED_LEFT: "Change dotted line",
  MANAGER_MISSING: "Set manager",
  CYCLE: "Fix",
};

function ChecksPanel({
  problems,
  people,
  onFix,
}: {
  problems: HierarchyProblem[];
  people: Record<string, ManagerRef>;
  onFix: (p: HierarchyProblem) => void;
}) {
  if (problems.length === 0)
    return (
      <Card>
        <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <CheckCircle2 className="size-10 text-success" strokeWidth={1.5} aria-hidden />
          <p className="text-sm text-fg-muted">All reporting lines look good: everyone has an active manager and there are no loops.</p>
        </div>
      </Card>
    );
  const order = { danger: 0, warning: 1 };
  const sorted = [...problems].sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <ul className="flex flex-col gap-2">
      {sorted.map((p, i) => {
        const label = FIX_LABEL[p.kind];
        const moveName = (p.kind === "MANAGER_LEFT" || p.kind === "MANAGER_ON_NOTICE") && p.employeeIds[1] ? people[p.employeeIds[1]]?.shortName : null;
        return (
          <li key={`${p.kind}-${i}`}>
            <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <AlertTriangle className={cn("size-5 shrink-0", p.severity === "danger" ? "text-danger" : "text-warning")} aria-hidden />
              <div className="min-w-0 flex-1">
                <StatusPill tone={p.severity === "danger" ? "danger" : "warning"} className="mb-1">
                  {p.severity === "danger" ? "Needs fixing" : "Check"}
                </StatusPill>
                <p className="text-sm">{p.message}</p>
              </div>
              {label && (
                <Button variant="secondary" onClick={() => onFix(p)} className="sm:shrink-0">
                  {moveName ? `Move ${moveName}'s team` : label}
                </Button>
              )}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
