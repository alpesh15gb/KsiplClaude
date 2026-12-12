import Link from "next/link";
import { CalendarX2 } from "lucide-react";
import { requireRoute } from "@/lib/auth/session";
import { getMonth, isMonth, scopeFor } from "@/lib/services/attendance/views";
import { listRegularisations, regularisationRoute, REG_REASONS } from "@/lib/services/attendance/regularisation";
import { attendanceNavItems } from "@/lib/services/attendance/nav";
import { istToday } from "@/lib/services/attendance/compute";
import { AttendanceNav } from "@/components/attendance/attendance-nav";
import { shiftMonth } from "@/components/attendance/status";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { MyAttendance, type MyAttendanceHrefs } from "@/components/attendance/my/my-attendance";

export const metadata = { title: "Attendance" };

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function AttendancePage({ searchParams }: { searchParams: SP }) {
  const ctx = await requireRoute("/attendance");
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));

  const currentMonth = istToday().slice(0, 7);
  const asked = one("month");
  const month = isMonth(asked) ? (asked > currentMonth ? currentMonth : asked) : currentMonth;
  const mode = one("view") === "list" ? "list" : "calendar";
  const askedEmp = one("employee");
  const employeeId = askedEmp && askedEmp !== ctx.actor.employeeId ? askedEmp : undefined;
  const day = one("day");

  const [res, navItems] = await Promise.all([getMonth(ctx, { employeeId, month }), attendanceNavItems(ctx)]);

  const href = (p: { month?: string; view?: string; employee?: string }) => {
    const q = new URLSearchParams();
    if (p.employee) q.set("employee", p.employee);
    if (p.month && p.month !== currentMonth) q.set("month", p.month);
    if (p.view === "list") q.set("view", "list");
    const s = q.toString();
    return s ? `/attendance?${s}` : "/attendance";
  };

  if (!res.ok) {
    const own = employeeId && ctx.actor.employeeId ? href({ month, view: mode }) : null;
    return (
      <div>
        <PageHeader title="Attendance" />
        <AttendanceNav items={navItems} />
        <Card>
          <EmptyState
            icon={CalendarX2}
            title={res.status === 403 && employeeId ? "You can't see this person's attendance." : res.error}
            action={own ? <Link href={own} className={buttonVariants({ variant: "secondary", size: "sm" })}>Back to my attendance</Link> : undefined}
          />
        </Card>
      </div>
    );
  }

  const view = res.data;
  const scope = scopeFor(ctx, view.employee.id);
  const isSelf = scope === "self";
  const emp = isSelf ? undefined : view.employee.id;

  const [reqs, route] = await Promise.all([
    listRegularisations(ctx, { scope: isSelf ? "self" : scope === "team" ? "team" : "all", month: view.month, employeeId: emp, take: 50 }),
    isSelf ? regularisationRoute(ctx) : Promise.resolve(null),
  ]);

  const hrefs: MyAttendanceHrefs = {
    prev: href({ month: shiftMonth(view.month, -1), view: mode, employee: emp }),
    next: view.month < currentMonth ? href({ month: shiftMonth(view.month, 1), view: mode, employee: emp }) : null,
    thisMonth: view.month < currentMonth ? href({ month: currentMonth, view: mode, employee: emp }) : null,
    calendar: href({ month: view.month, employee: emp }),
    list: href({ month: view.month, view: "list", employee: emp }),
    own: !isSelf && ctx.actor.employeeId ? href({ month: view.month, view: mode }) : null,
  };

  return (
    <MyAttendance
      view={view}
      mode={mode}
      isSelf={isSelf}
      hrefs={hrefs}
      navItems={navItems}
      route={route}
      reasons={[...REG_REASONS]}
      requests={reqs.ok ? reqs.data : null}
      requestsError={reqs.ok ? null : reqs.error}
      initialDay={day && /^\d{4}-\d{2}-\d{2}$/.test(day) && day.startsWith(view.month) ? day : null}
    />
  );
}
