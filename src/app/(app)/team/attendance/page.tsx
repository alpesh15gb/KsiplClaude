// Team attendance (ui-guide §7.2): supervisors see their team, HR / MD / payroll (attendance.all) see everyone.
// Two views: Today (grouped list with "Mark" on behalf) and Muster (people × days grid for a month).
import { forbidden, redirect } from "next/navigation";
import Link from "next/link";
import { Download, Lock } from "lucide-react";
import type { ReactNode } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireRoute } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { PageHeader } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import {
  getMuster,
  getTeamDay,
  isMonth,
} from "@/lib/services/attendance/views";
import {
  listRegularisations,
  REG_KIND_LABEL,
  REG_REASONS,
} from "@/lib/services/attendance/regularisation";
import { istNow } from "@/lib/services/attendance/compute";
import { getShiftLookups } from "@/lib/services/shifts-plans";
import { fmtDate, fmtMonth, fmtTime } from "@/components/attendance/status";
import { FilterBar } from "@/components/attendance/team/filter-bar";
import {
  hrefFor,
  SHOW_OPTIONS,
  type Lookup,
  type TeamFilters,
} from "@/components/attendance/team/filters";
import { TodayView } from "@/components/attendance/team/today-view";
import { MusterGrid } from "@/components/attendance/team/muster-grid";
import {
  PendingCard,
  type PendingItem,
} from "@/components/attendance/team/pending-card";
import {
  DeviceBanner,
  type OfflineDevice,
} from "@/components/attendance/team/device-banner";

export const metadata = { title: "Team attendance" };

type Search = {
  tab?: string;
  view?: string;
  date?: string;
  month?: string;
  branch?: string;
  dept?: string;
  q?: string;
  show?: string;
  filter?: string;
  page?: string;
};

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const dbDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const isDate = (s: unknown): s is string =>
  typeof s === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s));
const monthEndOf = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return ymd(new Date(Date.UTC(y, mo, 0)));
};

export default async function TeamAttendancePage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const ctx = await requireRoute("/team/attendance");
  const sp = await searchParams;
  const tenantId = ctx.tenant.id;
  const isAll = can(ctx.roles, "attendance.all");
  const isManage = can(ctx.roles, "attendance.manage");
  const isTeam = can(ctx.roles, "attendance.team");
  if (!isAll && !isTeam) forbidden();
  const teamIds = [...ctx.actor.teamIds];

  const now = istNow();
  const today = now.slice(0, 10);
  const thisMonth = today.slice(0, 7);
  const tabRaw = sp.tab ?? sp.view;
  const filters: TeamFilters = {
    tab: tabRaw === "muster" ? "muster" : "today",
    date: isDate(sp.date) && sp.date <= today ? sp.date : today,
    month: isMonth(sp.month) && sp.month <= thisMonth ? sp.month : thisMonth,
    branch: sp.branch?.slice(0, 40) ?? "",
    dept: sp.dept?.slice(0, 40) ?? "",
    q: sp.q?.trim().slice(0, 60) ?? "",
    show: SHOW_OPTIONS.some((o) => o.value === (sp.show ?? sp.filter))
      ? (sp.show ?? sp.filter)!
      : "",
    page: Math.min(1000, Math.max(1, Math.floor(Number(sp.page)) || 1)),
  };

  // Filter lists: everything for company-wide viewers, else only the team's own branches and departments.
  let branches: Lookup[];
  let departments: Lookup[];
  let teamBranchIds = new Set<string>();
  if (isAll) {
    const l = await getShiftLookups(ctx);
    branches = l.branches.map((b) => ({ id: b.id, name: b.name }));
    departments = l.departments;
  } else {
    const team = teamIds.length
      ? await prisma.employee.findMany({
          where: { tenantId, id: { in: teamIds } },
          select: {
            branch: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } },
          },
        })
      : [];
    const bMap = new Map<string, string>(),
      dMap = new Map<string, string>();
    for (const e of team) {
      if (e.branch) bMap.set(e.branch.id, e.branch.name);
      if (e.department) dMap.set(e.department.id, e.department.name);
    }
    teamBranchIds = new Set(bMap.keys());
    branches = [...bMap]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    departments = [...dMap]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  if (filters.branch && !branches.some((b) => b.id === filters.branch))
    filters.branch = "";
  if (filters.dept && !departments.some((d) => d.id === filters.dept))
    filters.dept = "";
  const filterIn = {
    branchId: filters.branch || undefined,
    departmentId: filters.dept || undefined,
    q: filters.q || undefined,
  };

  // Pending fixes (for the card) and offline machines (for the banner), whichever tab is open.
  const pendingScope: "all" | "team" =
    isManage || (isAll && !teamIds.length) ? "all" : "team";
  const [pendingRes, devices] = await Promise.all([
    listRegularisations(ctx, {
      scope: pendingScope,
      status: "PENDING",
      take: 100,
    }),
    prisma.biometricDevice.findMany({
      where: { tenantId, isAttendanceDevice: true, status: "OFFLINE" },
      select: {
        id: true,
        name: true,
        serialNumber: true,
        offlineSince: true,
        location: { select: { branchId: true } },
      },
    }),
  ]);
  const pendingRows = pendingRes.ok ? pendingRes.data : [];
  const pendingItems: PendingItem[] = pendingRows.slice(0, 5).map((r) => ({
    id: r.id,
    name: r.employee.fullName,
    photoUrl: r.employee.photoUrl,
    kindLabel: r.kindLabel,
    fromDate: r.fromDate,
    toDate: r.toDate,
    inTime: r.inTime,
    outTime: r.outTime,
    reason: r.note ? `${r.reason}: ${r.note}` : r.reason,
    waitingOn: r.waitingOn,
  }));
  const offline: OfflineDevice[] = devices
    .filter((d) => {
      const b = d.location?.branchId ?? null;
      if (isAll) return !filters.branch || b === filters.branch;
      return (
        !!b && teamBranchIds.has(b) && (!filters.branch || b === filters.branch)
      );
    })
    .map((d) => ({
      id: d.id,
      name: d.name ?? d.serialNumber,
      since: d.offlineSince ? sinceText(d.offlineSince, today) : null,
    }));

  const tabHref = (tab: TeamFilters["tab"]) =>
    hrefFor(filters, { tab, page: 1 });
  const scopeWord =
    isAll &&
    (isManage ||
      !teamIds.length ||
      filterIn.branchId ||
      filterIn.departmentId ||
      filterIn.q)
      ? "everyone"
      : "your team";

  let body: ReactNode;
  if (filters.tab === "today") {
    const r = await getTeamDay(ctx, { date: filters.date, ...filterIn });
    if (!r.ok) {
      if (r.status === 403) forbidden();
      throw new Error(r.error);
    }
    const notPunched = r.data.groups.NOT_PUNCHED.map((p) => p.id);
    const team = new Set(teamIds);
    const markable = notPunched.filter(
      (id) => isManage || (isTeam && team.has(id)),
    );
    body = (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <TodayView
          data={r.data}
          markable={markable}
          nowHm={now.slice(11, 16)}
          reasons={REG_REASONS}
          kindLabels={REG_KIND_LABEL}
          filtered={!!(filters.branch || filters.dept || filters.q)}
        />
        <div className="lg:sticky lg:top-20">
          <PendingCard items={pendingItems} total={pendingRows.length} everyone={pendingScope === "all"} />
        </div>
      </div>
    );
  } else {
    // "Show" filter: people with at least one such day this month (still limited to the viewer's scope).
    let employeeIds: string[] | undefined;
    if (filters.show) {
      const from = dbDate(`${filters.month}-01`),
        to = dbDate(
          monthEndOf(filters.month) < today ? monthEndOf(filters.month) : today,
        );
      if (filters.show === "pending") {
        const regs = await prisma.attendanceRegularisation.findMany({
          where: {
            tenantId,
            status: "PENDING",
            fromDate: { lte: to },
            toDate: { gte: from },
          },
          select: { employeeId: true },
          distinct: ["employeeId"],
        });
        employeeIds = regs.map((x) => x.employeeId);
      } else {
        const cond: Prisma.AttendanceDayWhereInput =
          filters.show === "mp"
            ? { status: "MISSED_PUNCH" }
            : filters.show === "absent"
              ? { status: "ABSENT" }
              : { isLate: true };
        const days = await prisma.attendanceDay.findMany({
          where: { tenantId, attendanceDate: { gte: from, lte: to }, ...cond },
          select: { employeeId: true },
          distinct: ["employeeId"],
        });
        employeeIds = days.map((x) => x.employeeId);
      }
      // getMuster's employeeIds replaces its own team limit, so keep a supervisor to their team here.
      if (!isAll) {
        const team = new Set(teamIds);
        employeeIds = employeeIds.filter((id) => team.has(id));
      }
    }
    const r = await getMuster(ctx, {
      month: filters.month,
      ...filterIn,
      page: filters.page,
      pageSize: 50,
      employeeIds,
    });
    if (!r.ok) {
      if (r.status === 403) forbidden();
      throw new Error(r.error);
    }
    const pages = Math.max(1, Math.ceil(r.data.total / r.data.pageSize));
    if (r.data.page > pages) redirect(hrefFor(filters, { page: pages }));
    body = (
      <div className="flex flex-col gap-4">
        {r.data.locked && (
          <div className="flex items-center gap-2 rounded-[10px] border border-info/30 bg-info-soft px-4 py-2.5 text-sm text-fg">
            <Lock className="size-4 shrink-0 text-info" aria-hidden />{" "}
            {fmtMonth(filters.month)} is locked for payroll.{" "}
            {isManage
              ? "Reopen it in Month close to change a day."
              : "Ask HR to correct a day."}
          </div>
        )}
        <MusterGrid
          data={r.data}
          prevHref={
            r.data.page > 1 ? hrefFor(filters, { page: r.data.page - 1 }) : null
          }
          nextHref={
            r.data.page < pages
              ? hrefFor(filters, { page: r.data.page + 1 })
              : null
          }
          reasons={REG_REASONS}
          kindLabels={REG_KIND_LABEL}
          filtered={
            !!(filters.branch || filters.dept || filters.q || filters.show)
          }
          clearHref={hrefFor(filters, {
            branch: "",
            dept: "",
            q: "",
            show: "",
          })}
        />
        {pendingRows.length > 0 && (
          <PendingCard items={pendingItems} total={pendingRows.length} everyone={pendingScope === "all"} />
        )}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Team attendance"
        description={
          filters.tab === "today"
            ? `Who's in ${filters.date === today ? "today" : `on ${fmtDate(filters.date, { weekday: true })}`}, for ${scopeWord}. Punches come from the biometric machines.`
            : `Day-by-day attendance for ${scopeWord} in ${fmtMonth(filters.month)}.`
        }
        actions={
          <Segmented
            label="View"
            value={filters.tab}
            items={[
              { key: "today", label: "Today", href: tabHref("today") },
              { key: "muster", label: "Muster", href: tabHref("muster") },
            ]}
            className="w-full sm:w-auto"
          />
        }
      />
      <DeviceBanner
        devices={offline}
        isHr={isManage || can(ctx.roles, "devices.manage")}
      />
      <FilterBar
        filters={filters}
        today={today}
        branches={branches}
        departments={departments}
        trailing={
          filters.tab === "muster" ? (
            <Button asChild variant="secondary" size="sm" className="h-10">
              <Link
                href={`/attendance/export?kind=muster&month=${filters.month}`}
                prefetch={false}
              >
                <Download /> Export CSV
              </Link>
            </Button>
          ) : undefined
        }
      />
      {body}
    </div>
  );
}

/** "7:40 PM yesterday", "9:10 AM today", "8 Dec, 7:40 PM" (IST). */
function sinceText(at: Date, today: string) {
  const wall = new Date(at.getTime() + 330 * 60_000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19);
  const d = wall.slice(0, 10);
  const t = fmtTime(wall);
  const y = ymd(new Date(dbDate(today).getTime() - 86_400_000));
  if (d === today) return `${t} today`;
  if (d === y) return `${t} yesterday`;
  return `${fmtDate(d, { year: false })}, ${t}`;
}
