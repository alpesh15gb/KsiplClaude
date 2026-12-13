import {
  AlertTriangle,
  CalendarCheck,
  CalendarX2,
  Clock3,
  FileWarning,
  IndianRupee,
  Inbox,
  ListChecks,
  ScrollText,
  UserPlus,
  Users,
  UsersRound,
} from "lucide-react";
import { requireContext } from "@/lib/auth/session";
import { ROLE_LABEL, can } from "@/lib/rbac";
import { greeting, formatWeekdayDate, formatINR } from "@/lib/utils";
import { getHomeData } from "@/lib/services/home";
import { StatTile } from "@/components/ui/stat";
import { ManagerCard, QuickActionsRow } from "@/components/home/common";
import { AttendanceTodayCard, AttendanceTrendCard, HeadcountCard, RecentChangesCard, WelcomeBanner, type BannerAction } from "@/components/home/dashboard";
import {
  HolidaysCard,
  MyAssetsCard,
  MyTasksCard,
  PayrollRunCard,
  PayslipCard,
  TeamLeaveCard,
  TodayCard,
  WorkAllottedCard,
} from "@/components/home/module-cards";
import {
  AuditorLinksCard,
  CelebrationsCard,
  ConfirmationsCard,
  MyTeamCard,
  NewJoinersCard,
  OnNoticeCard,
  PeopleMovesCard,
  SetupProgressCard,
  StatutoryReadinessCard,
  TeamOverviewCard,
} from "@/components/home/role-cards";

const hm = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;

// Home is a dashboard per role: a welcome banner with what's waiting, a row of
// numbers that matter to that role, charts where they help, then the detail cards.
export default async function HomePage() {
  const ctx = await requireContext();
  const data = await getHomeData(ctx);
  const roles = ctx.roles;
  const name = ctx.employee?.preferredName ?? ctx.employee?.fullName.split(" ")[0] ?? ctx.user.name;
  const month = data.today.getUTCMonth();
  const m = data.modules;
  const isPlainEmployee = !!ctx.employee && ctx.primaryRole === "EMPLOYEE";
  const company = m.company;
  const companyDue = company ? company.total - company.off : 0;

  // Banner buttons: the two things this role does most.
  const actions: BannerAction[] = [];
  if (roles.includes("HR_ADMIN") && can(roles, "employee.manage")) actions.push({ href: "/people/new", label: "Add employee", icon: "user" });
  if (roles.includes("PAYROLL_ADMIN") || (roles.includes("HR_ADMIN") && can(roles, "payroll.run"))) actions.push({ href: "/payroll", label: "Run payroll", icon: "indian-rupee" });
  if (roles.includes("MD")) actions.push({ href: "/reports", label: "Reports", icon: "bar-chart" });
  if (roles.includes("MANAGER") && can(roles, "tasks.assign")) actions.push({ href: "/tasks/assign", label: "Assign task", icon: "list-checks" });
  if (ctx.employee && can(roles, "leave.self")) actions.push({ href: "/leave/apply", label: "Apply leave", icon: "plane" });
  if (roles.includes("AUDITOR")) actions.push({ href: "/audit", label: "Audit log", icon: "scroll" });

  // KPI tiles, picked by the highest role.
  const tiles: React.ReactNode[] = [];
  const headcount = data.md?.headcount ?? data.hr?.headcount ?? data.payroll?.total;
  if (data.md || data.hr) {
    tiles.push(<StatTile key="hc" icon={Users} tone="navy" label="People on the rolls" value={headcount ?? "–"} href="/people" />);
    if (company)
      tiles.push(
        <StatTile key="in" icon={CalendarCheck} tone="success" label="In today" value={`${company.present + company.late}/${companyDue}`} hint={company.late ? `${company.late} came in late` : "Nobody late so far"} href="/team/attendance" />,
      );
    tiles.push(<StatTile key="ap" icon={Inbox} tone="primary" label="Waiting for approval" value={data.approvalsWaiting} href="/approvals" />);
    const joiners = data.md?.joiners.length ?? data.hr?.joiners.filter((j) => !j.upcoming).length ?? 0;
    tiles.push(<StatTile key="jn" icon={UserPlus} tone="info" label="Joined this month" value={joiners} hint={`${(data.md?.onNotice ?? data.hr?.onNotice ?? []).length} serving notice`} href="/people" />);
  } else if (data.payroll) {
    const run = m.payrollRun?.latest;
    tiles.push(<StatTile key="hc" icon={Users} tone="navy" label="On payroll" value={data.payroll.total} href="/people" />);
    tiles.push(<StatTile key="net" icon={IndianRupee} tone="primary" label={run ? `Net pay, ${run.monthLabel}` : "Net pay"} value={run ? formatINR(run.net) : "–"} hint={run?.statusLabel} href="/payroll" />);
    tiles.push(<StatTile key="gap" icon={FileWarning} tone="warning" label="Missing PAN or bank" value={data.payroll.missingPan + data.payroll.missingBank} href="/payroll" />);
    tiles.push(<StatTile key="ap" icon={Inbox} tone="success" label="Waiting for approval" value={data.approvalsWaiting} href="/approvals" />);
  } else if (data.auditor) {
    const run = m.payrollRun?.latest;
    tiles.push(<StatTile key="au" icon={ScrollText} tone="navy" label="Changes logged this week" value={data.auditor.recentEntries} href="/audit" />);
    tiles.push(<StatTile key="hc" icon={Users} tone="info" label="People on the rolls" value={data.auditor.headcount} href="/people" />);
    if (run) tiles.push(<StatTile key="net" icon={IndianRupee} tone="primary" label={`Net pay, ${run.monthLabel}`} value={formatINR(run.net)} hint={run.statusLabel} href="/payroll" />);
  } else if (data.team && roles.includes("MANAGER")) {
    tiles.push(<StatTile key="tm" icon={UsersRound} tone="navy" label="Reporting to you" value={data.team.headcount} href="/team" />);
    if (m.trend) {
      const t = m.trend.days[m.trend.days.length - 1];
      tiles.push(<StatTile key="in" icon={CalendarCheck} tone="success" label="Team in today" value={`${t.present}/${t.headcount}`} hint={`Everyone under you, ${t.headcount} people`} href="/team/attendance" />);
    }
    tiles.push(<StatTile key="ap" icon={Inbox} tone="primary" label="Waiting for approval" value={data.approvalsWaiting} href="/approvals" />);
    if (m.teamWork) tiles.push(<StatTile key="od" icon={AlertTriangle} tone="danger" label="Team tasks overdue" value={m.teamWork.overdue} hint={`${m.teamWork.pending} still open`} href="/tasks/report" />);
  } else if (isPlainEmployee) {
    const t = m.today;
    tiles.push(
      <StatTile key="wk" icon={Clock3} tone="primary" label="Worked today" value={t ? hm(t.workedMinutes) : "–"} hint={t?.firstIn ? `In at ${t.firstIn}` : "No punch yet"} href="/attendance" />,
    );
    if (m.myTasks) tiles.push(<StatTile key="tk" icon={ListChecks} tone="navy" label="Tasks due today" value={m.myTasks.today} hint={m.myTasks.overdue ? `${m.myTasks.overdue} overdue` : "None overdue"} href="/tasks" />);
    const nextHol = m.holidays?.next[0];
    tiles.push(<StatTile key="hol" icon={CalendarX2} tone="info" label="Next holiday" value={nextHol ? `${nextHol.date.slice(8, 10)} ${MONTHS[Number(nextHol.date.slice(5, 7)) - 1]}` : "–"} hint={nextHol?.name} href="/leave/holidays" />);
    if (m.assets) tiles.push(<StatTile key="as" icon={ListChecks} tone="purple" label="Assets with you" value={m.assets.count} href="/assets/mine" />);
  }

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      <WelcomeBanner
        name={name}
        photoUrl={ctx.employee?.photoUrl ?? null}
        greeting={greeting()}
        date={formatWeekdayDate()}
        roleLabel={ROLE_LABEL[ctx.primaryRole]}
        waiting={data.approvalsWaiting}
        actions={actions.slice(0, 2)}
      />

      {tiles.length > 0 && <section aria-label="Key numbers" className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">{tiles}</section>}

      {/* A plain employee's hero is today's attendance. */}
      {isPlainEmployee && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <TodayCard branch={data.my?.branch ?? null} today={m.today} />
          </div>
          {m.myTasks ? <MyTasksCard tasks={m.myTasks} /> : <HolidaysCard holidays={m.holidays} />}
        </div>
      )}

      {ctx.employee && !isPlainEmployee && <QuickActionsRow actions={data.quickActions} />}

      {/* Charts for people who look after the whole company or a team */}
      {(company || m.trend) && !isPlainEmployee && (
        <section aria-label="Attendance" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {company && <AttendanceTodayCard company={company} />}
          {m.trend && (
            <div className={company ? "lg:col-span-2" : "lg:col-span-3"}>
              <AttendanceTrendCard trend={m.trend} />
            </div>
          )}
        </section>
      )}

      {data.md && (
        <section aria-label="Company" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <HeadcountCard total={data.md.headcount} byDepartment={data.md.byDepartment} />
          <TeamOverviewCard md={data.md} />
          <PeopleMovesCard joiners={data.md.joiners} onNotice={data.md.onNotice} />
        </section>
      )}

      {data.hr && (
        <section aria-label="HR" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <SetupProgressCard hr={data.hr} />
          <NewJoinersCard hr={data.hr} />
          <ConfirmationsCard hr={data.hr} />
          <CelebrationsCard hr={data.hr} month={month} />
          {!data.md && <OnNoticeCard people={data.hr.onNotice} />}
        </section>
      )}

      {data.payroll && (
        <section aria-label="Payroll" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <PayrollRunCard run={m.payrollRun} />
          </div>
          <StatutoryReadinessCard payroll={data.payroll} />
        </section>
      )}

      {data.auditor && (
        <section aria-label="Audit" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <RecentChangesCard items={data.auditor.latest} />
          </div>
          <AuditorLinksCard recentEntries={data.auditor.recentEntries} canSeeReports={data.canSeeReports} />
        </section>
      )}

      {data.team && roles.includes("MANAGER") && (
        <section aria-label="My team" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <MyTeamCard team={data.team} />
          <WorkAllottedCard work={m.teamWork} />
          <TeamLeaveCard leave={m.teamLeave} />
        </section>
      )}

      {ctx.employee && (
        <section aria-label="My day" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {!isPlainEmployee && <TodayCard branch={data.my?.branch ?? null} today={m.today} />}
          {m.myTasks && !isPlainEmployee && <MyTasksCard tasks={m.myTasks} />}
          {isPlainEmployee && m.myTasks && <HolidaysCard holidays={m.holidays} />}
          {data.my && <ManagerCard my={data.my} />}
          {m.payslip && <PayslipCard payslip={m.payslip} />}
          {m.assets && <MyAssetsCard assets={m.assets} />}
          {!isPlainEmployee && <HolidaysCard holidays={m.holidays} />}
        </section>
      )}
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
