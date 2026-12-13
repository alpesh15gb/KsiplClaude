import Link from "next/link";
import { ChevronRight, ClipboardList, Users } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { prisma } from "@/lib/db";
import { loadTeam } from "@/lib/api/people";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { StatChip, StatusPill } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/segmented";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import type { TeamMember } from "@/shared/schemas";
import { TeamViewPicker } from "./_components/department-picker";

export const metadata = { title: "My team" };

function time12(t: string | null) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

function ShiftCell({ m }: { m: TeamMember }) {
  const s = m.shiftToday;
  if (!s) return <span className="text-fg-muted">No shift set</span>;
  if (s.weeklyOff) return <StatusPill tone="neutral">Weekly off</StatusPill>;
  if (!s.name) return <span className="text-fg-muted">No shift set</span>;
  return (
    <span className="min-w-0">
      <span className="block truncate">{s.name}</span>
      {s.startTime && s.endTime && (
        <span className="block text-xs text-fg-muted tnum">
          {time12(s.startTime)} – {time12(s.endTime)}
        </span>
      )}
    </span>
  );
}

const ATT: Record<string, { tone: "success" | "danger" | "warning" | "info" | "neutral"; label: string }> = {
  P: { tone: "success", label: "Present" },
  A: { tone: "danger", label: "Absent" },
  HD: { tone: "warning", label: "Half day" },
  MP: { tone: "warning", label: "Missed punch" },
  WO: { tone: "neutral", label: "Weekly off" },
  H: { tone: "neutral", label: "Holiday" },
  OD: { tone: "info", label: "On duty" },
  WFH: { tone: "info", label: "Work from home" },
};

function TodayCell({ m, connected }: { m: TeamMember; connected: boolean }) {
  if (!connected) return <span className="text-xs text-fg-muted">Attendance not connected yet</span>;
  const a = m.attendanceToday;
  if (!a) return <StatusPill tone="neutral">No punch yet</StatusPill>;
  const s = ATT[a.code] ?? { tone: "neutral" as const, label: a.code };
  return <StatusPill tone={s.tone}>{s.label}</StatusPill>;
}

function WorkCell({ m }: { m: TeamMember }) {
  return (
    <span className="text-xs text-fg-muted tnum" title="Work allotted for today">
      Done {m.work.done} · Pending {m.work.pending}
    </span>
  );
}

function MemberList({ members, connected, showDepth }: { members: TeamMember[]; connected: boolean; showDepth: boolean }) {
  return (
    <>
      {/* Phones and tablets: card list */}
      <ul className="divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-surface shadow-card lg:hidden">
        {members.map((m) => (
          <li key={m.id}>
            <Link href={`/people/${m.id}`} className="flex min-h-[72px] items-start gap-3 px-4 py-3 hover:bg-subtle active:bg-subtle">
              <Avatar name={m.fullName} src={m.photoUrl} size={44} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium">{m.displayName}</span>
                  {m.status === "ON_NOTICE" && <StatusPill tone="warning">On notice</StatusPill>}
                </div>
                <div className="truncate text-sm text-fg-muted">
                  {m.designation?.name ?? "—"}
                  {showDepth && m.reportingManagerName && ` · Reports to ${m.reportingManagerName}`}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <TodayCell m={m} connected={connected} />
                  <span className="text-xs">
                    <ShiftCell m={m} />
                  </span>
                </div>
                <div className="mt-1">
                  <WorkCell m={m} />
                </div>
              </div>
              <ChevronRight className="mt-3 size-4 shrink-0 text-fg-muted" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>

      {/* Desktop: table */}
      <div className="hidden overflow-hidden rounded-[10px] border border-border bg-surface shadow-card lg:block">
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              <TH>Name</TH>
              <TH>Designation</TH>
              <TH>Today</TH>
              <TH>Shift today</TH>
              <TH>Work today</TH>
            </TR>
          </THead>
          <TBody>
            {members.map((m) => (
              <TR key={m.id} className="relative">
                <TD>
                  <Link href={`/people/${m.id}`} className="flex items-center gap-3 after:absolute after:inset-0 hover:text-primary">
                    <Avatar name={m.fullName} src={m.photoUrl} size={36} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{m.displayName}</span>
                      <span className="block text-xs text-fg-muted">
                        {m.code}
                        {m.directReportsCount > 0 && ` · ${m.directReportsCount} report${m.directReportsCount > 1 ? "s" : ""}`}
                      </span>
                    </span>
                  </Link>
                </TD>
                <TD>
                  <span className="block truncate">{m.designation?.name ?? "—"}</span>
                  <span className="block truncate text-xs text-fg-muted">
                    {[m.department?.name, showDepth && m.reportingManagerName ? `Reports to ${m.reportingManagerName}` : null].filter(Boolean).join(" · ")}
                  </span>
                  {m.status === "ON_NOTICE" && (
                    <StatusPill tone="warning" className="mt-1">
                      On notice
                    </StatusPill>
                  )}
                </TD>
                <TD>
                  <TodayCell m={m} connected={connected} />
                </TD>
                <TD>
                  <ShiftCell m={m} />
                </TD>
                <TD>
                  <WorkCell m={m} />
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
    </>
  );
}

export default async function TeamPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requirePermission(["employee.view.team", "employee.view.all", "tasks.viewAll"]);
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const scopeParam = one("scope") === "all" ? "all" : "direct";
  const dept = one("dept");
  const page = Math.max(1, Number(one("page") ?? 1) || 1);

  const data = await loadTeam(ctx, { scope: scopeParam, departmentId: dept ?? null, page });
  const departments = data.companyView
    ? await prisma.department.findMany({ where: { tenantId: ctx.tenant.id, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } })
    : [];
  const hasDirect = (ctx.actor.directIds?.size ?? 0) > 0;

  const qs = (p: number) => {
    const params = new URLSearchParams();
    if (data.scope !== "direct") params.set("scope", "all");
    if (data.departmentId) params.set("dept", data.departmentId);
    if (p > 1) params.set("page", String(p));
    const s = params.toString();
    return `/team${s ? `?${s}` : ""}`;
  };

  const heading =
    data.scope === "company"
      ? data.departmentId
        ? `Everyone in ${departments.find((d) => d.id === data.departmentId)?.name ?? "this department"}`
        : "Everyone in the company"
      : data.scope === "all_levels"
        ? "Everyone below you"
        : "Your direct reports";

  const pickerValue = data.scope === "company" ? (data.departmentId ?? "all") : "direct";
  const emptyText =
    data.scope === "company"
      ? "Nobody is in this department right now."
      : "Nobody reports to you right now. When HR sets you as someone's reporting manager, they'll show here.";

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="My team"
        description={heading}
        actions={
          data.companyView ? (
            <TeamViewPicker value={pickerValue} departments={departments} hasDirect={hasDirect} />
          ) : data.canSwitchScope ? (
            <Segmented
              label="Whose team to show"
              value={data.scope === "all_levels" ? "all" : "direct"}
              items={[
                { key: "direct", label: "Direct reports", href: "/team" },
                { key: "all", label: "Everyone below me", href: "/team?scope=all" },
              ]}
            />
          ) : null
        }
      />

      <div className="flex flex-wrap gap-2">
        <StatChip label="Headcount" value={data.summary.headcount} tone="primary" />
        <StatChip label="On notice" value={data.summary.onNotice} tone={data.summary.onNotice ? "warning" : "neutral"} />
        <StatChip label="Probation due in 30 days" value={data.summary.probationDue} tone={data.summary.probationDue ? "info" : "neutral"} />
      </div>

      {!data.attendanceConnected && data.members.length > 0 && (
        <p className="flex items-center gap-2 text-xs text-fg-muted">
          <ClipboardList className="size-4" aria-hidden />
          Today&apos;s status appears here once attendance is connected. Work allotted comes with the Tasks module.
        </p>
      )}

      {data.members.length === 0 ? (
        <Card>
          <EmptyState icon={Users} title={emptyText} />
        </Card>
      ) : (
        <MemberList members={data.members} connected={data.attendanceConnected} showDepth={data.scope === "all_levels"} />
      )}

      {(data.page > 1 || data.hasMore) && (
        <div className="flex items-center justify-between gap-2">
          {data.page > 1 ? (
            <Button variant="secondary" asChild>
              <Link href={qs(data.page - 1)}>Previous</Link>
            </Button>
          ) : (
            <span />
          )}
          <span className="text-xs text-fg-muted tnum">
            {(data.page - 1) * data.pageSize + 1}–{(data.page - 1) * data.pageSize + data.members.length} of {data.total}
          </span>
          {data.hasMore ? (
            <Button variant="secondary" asChild>
              <Link href={qs(data.page + 1)}>Next</Link>
            </Button>
          ) : (
            <span />
          )}
        </div>
      )}

      {data.dottedLine.length > 0 && (
        <section aria-label="Dotted-line reports" className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Also work with you (dotted line)</h2>
          <MemberList members={data.dottedLine} connected={data.attendanceConnected} showDepth={false} />
        </section>
      )}
    </div>
  );
}
