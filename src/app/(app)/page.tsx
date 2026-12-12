import { requireContext } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/rbac";
import { greeting, formatWeekdayDate } from "@/lib/utils";
import { getHomeData } from "@/lib/services/home";
import { GreetingStrip, ManagerCard, QuickActionsRow } from "@/components/home/common";
import {
  CompanyAttendanceCard,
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
  CompanySnapshotCard,
  ConfirmationsCard,
  MyTeamCard,
  NewJoinersCard,
  OnNoticeCard,
  PeopleMovesCard,
  SetupProgressCard,
  StatutoryReadinessCard,
  TeamOverviewCard,
} from "@/components/home/role-cards";

// Home renders by the person's roles (ui-guide §5): the highest role's hero
// first, then cards from every other role they hold, then self-service.
export default async function HomePage() {
  const ctx = await requireContext();
  const data = await getHomeData(ctx);
  const roles = ctx.roles;
  const name = ctx.employee?.preferredName ?? ctx.employee?.fullName.split(" ")[0] ?? ctx.user.name;
  const month = data.today.getUTCMonth();
  const todayIsHero = !!ctx.employee && ctx.primaryRole === "EMPLOYEE";
  const m = data.modules;

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      <GreetingStrip greeting={greeting()} name={name} date={formatWeekdayDate()} roleLabel={ROLE_LABEL[ctx.primaryRole]} />

      {/* A plain employee's hero is today's attendance (ui-guide §5.1). */}
      {todayIsHero && <TodayCard branch={data.my?.branch ?? null} today={m.today} />}

      {ctx.employee && <QuickActionsRow actions={data.quickActions} />}

      {/* Role sections, highest role first */}
      {data.md && (
        <section aria-label="Company" className="grid gap-4 lg:grid-cols-3">
          <CompanySnapshotCard md={data.md} />
          <TeamOverviewCard md={data.md} />
          {m.company && <CompanyAttendanceCard company={m.company} />}
          <PeopleMovesCard joiners={data.md.joiners} onNotice={data.md.onNotice} />
        </section>
      )}

      {data.hr && (
        <section aria-label="HR" className="grid gap-4 lg:grid-cols-3">
          <SetupProgressCard hr={data.hr} />
          <NewJoinersCard hr={data.hr} />
          <ConfirmationsCard hr={data.hr} />
          <CelebrationsCard hr={data.hr} month={month} />
          {!data.md && m.company && <CompanyAttendanceCard company={m.company} />}
          {!data.md && <OnNoticeCard people={data.hr.onNotice} />}
        </section>
      )}

      {data.payroll && (
        <section aria-label="Payroll" className="grid gap-4 lg:grid-cols-3">
          <StatutoryReadinessCard payroll={data.payroll} />
          <PayrollRunCard run={m.payrollRun} />
        </section>
      )}

      {data.auditor && (
        <section aria-label="Audit" className="grid gap-4 lg:grid-cols-3">
          <AuditorLinksCard recentEntries={data.auditor.recentEntries} canSeeReports={data.canSeeReports} />
        </section>
      )}

      {data.team && roles.includes("MANAGER") && (
        <section aria-label="My team" className="grid gap-4 lg:grid-cols-3">
          <MyTeamCard team={data.team} />
          <WorkAllottedCard work={m.teamWork} />
          <TeamLeaveCard leave={m.teamLeave} />
        </section>
      )}

      {ctx.employee && (
        <section aria-label="My day" className="grid gap-4 lg:grid-cols-3">
          {!todayIsHero && <TodayCard branch={data.my?.branch ?? null} today={m.today} />}
          {m.myTasks && <MyTasksCard tasks={m.myTasks} />}
          {data.my && <ManagerCard my={data.my} />}
          {m.payslip && <PayslipCard payslip={m.payslip} />}
          {m.assets && <MyAssetsCard assets={m.assets} />}
          <HolidaysCard holidays={m.holidays} />
        </section>
      )}
    </div>
  );
}
