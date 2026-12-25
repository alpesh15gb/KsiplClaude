// Dashboard building blocks for Home: welcome banner, KPI tiles and chart cards.
import Link from "next/link";
import { CalendarCheck, CheckCircle2, ChevronRight, History } from "lucide-react";
import { EmptyState } from "@/components/ui/misc";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { BarChart, DonutChart, HBarList } from "@/components/ui/charts";
import { NavIcon } from "@/components/layout/icons";
import type { HomeModuleData } from "@/lib/services/home-modules";

export type BannerAction = { href: string; label: string; icon: string; variant?: "primary" | "dark" | "secondary" };

/** Top-of-page welcome: who you are, what's waiting, and the two things you do most. */
export function WelcomeBanner({
  name,
  photoUrl,
  greeting,
  date,
  roleLabel,
  waiting,
  actions,
}: {
  name: string;
  photoUrl: string | null;
  greeting: string;
  date: string;
  roleLabel: string;
  waiting: number;
  actions: BannerAction[];
}) {
  return (
    <Card className="relative overflow-hidden">
      {/* Soft orange wash on the right, drawn with CSS only. */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-[radial-gradient(ellipse_at_right,var(--primary-50),transparent_70%)]" />
      <div className="relative flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between lg:p-6">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={name} src={photoUrl} size={56} className="ring-4 ring-primary-soft" />
          <div className="min-w-0">
            <p className="text-[13px] text-fg-muted">
              {date} · {roleLabel}
            </p>
            <h1 className="truncate text-[20px] leading-7 font-bold lg:text-[22px]">
              {greeting}, {name}
            </h1>
            {waiting > 0 ? (
              <p className="mt-0.5 text-sm text-fg-muted">
                You have{" "}
                <Link href="/approvals" className="font-semibold text-primary hover:underline">
                  {waiting} {waiting === 1 ? "request" : "requests"}
                </Link>{" "}
                waiting for your approval.
              </p>
            ) : (
              <p className="mt-0.5 flex items-center gap-1.5 text-sm text-fg-muted">
                <CheckCircle2 className="size-4 text-success" aria-hidden /> Nothing is waiting on you right now.
              </p>
            )}
          </div>
        </div>
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {actions.map((a, i) => (
              <Button key={a.href} asChild variant={a.variant ?? (i === 0 ? "dark" : "primary")} className="flex-1 sm:flex-none">
                <Link href={a.href}>
                  <NavIcon name={a.icon} className="size-4" />
                  {a.label}
                </Link>
              </Button>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

/** Today's attendance as a donut: present, late, on leave, not punched. */
export function AttendanceTodayCard({ company }: { company: NonNullable<HomeModuleData["company"]> }) {
  const due = company.total - company.off;
  const inToday = company.present + company.late;
  return (
    <Card className="h-full">
      <CardHeader title="Attendance today" description={company.scope === "team" ? "Everyone under you" : "Whole company"} href="/team/attendance" />
      <CardBody>
        <DonutChart
          size={136}
          thickness={16}
          centre={due > 0 ? `${inToday}/${due}` : "–"}
          centreLabel="in today"
          segments={[
            { label: "On time", value: company.present, color: "success" },
            { label: "Late", value: company.late, color: "warning" },
            { label: "On leave", value: company.onLeave, color: "info" },
            { label: "Not in yet", value: company.notPunched, color: "muted" },
          ]}
        />
        {company.off > 0 && <p className="mt-4 text-xs text-fg-muted">{company.off} more have a week off or holiday today.</p>}
      </CardBody>
    </Card>
  );
}

/** Last seven days of attendance as bars. */
export function AttendanceTrendCard({ trend }: { trend: NonNullable<HomeModuleData["trend"]> }) {
  const worked = trend.days.filter((d) => d.present > 0 && d.label !== "Today");
  const avg = worked.length ? Math.round(worked.reduce((s, d) => s + (d.present / Math.max(1, d.headcount)) * 100, 0) / worked.length) : null;
  return (
    <Card className="h-full">
      <CardHeader
        title="Attendance this week"
        description={avg !== null ? `${avg}% turned up on an average working day` : "No punches in the last seven days"}
        href="/attendance"
      />
      <CardBody>
        <BarChart
          data={trend.days.map((d) => ({ label: d.label, value: d.present, value2: Math.max(0, d.headcount - d.present) }))}
          series={["Punched in", "Didn't punch"]}
          color="primary"
          color2="muted"
          height={190}
        />
      </CardBody>
    </Card>
  );
}

/** Headcount by department as horizontal bars. */
export function HeadcountCard({ total, byDepartment }: { total: number; byDepartment: { name: string; count: number }[] }) {
  return (
    <Card className="h-full">
      <CardHeader title="Headcount by department" description={`${total} people on the rolls`} href="/people" />
      <CardBody>
        <HBarList data={byDepartment.slice(0, 6).map((d) => ({ label: d.name, value: d.count }))} color="navy" />
        {byDepartment.length > 6 && (
          <Link href="/org-chart" className="mt-4 inline-flex items-center gap-0.5 text-[13px] font-medium text-fg-muted hover:text-primary">
            {byDepartment.length - 6} more departments <ChevronRight className="size-4" aria-hidden />
          </Link>
        )}
      </CardBody>
    </Card>
  );
}

/** Small "next holiday" strip for the banner area. */
export function NextHolidayChip({ holidays }: { holidays: HomeModuleData["holidays"] }) {
  const next = holidays?.next[0];
  if (!next) return null;
  return (
    <Link href="/leave/holidays" className="inline-flex items-center gap-2 text-[13px] text-fg-muted hover:text-primary">
      <CalendarCheck className="size-4 text-primary" aria-hidden />
      Next holiday: <span className="font-medium text-fg">{next.name}</span>, {next.weekday} {next.date.slice(8, 10)}
    </Link>
  );
}

/** "employee.update" -> "Employee update" for the recent-changes list. */
function actionLabel(action: string) {
  const t = action.replace(/[._]+/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The latest entries in the audit log, for auditors. */
export function RecentChangesCard({ items }: { items: { id: string; action: string; entityType: string | null; at: Date; who: string }[] }) {
  const fmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <Card className="h-full">
      <CardHeader title="Recent changes" description="Newest first, from the audit log" href="/audit" />
      {items.length === 0 ? (
        <EmptyState compact icon={History} title="Nothing was changed in the last seven days." className="m-4" />
      ) : (
        <ul className="divide-y divide-border">
          {items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 px-4 py-3 lg:px-5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-navy-soft text-navy dark:text-fg">
                <History className="size-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{actionLabel(i.action)}</p>
                <p className="truncate text-xs text-fg-muted">{i.who}</p>
              </div>
              <span className="shrink-0 text-xs text-fg-muted tnum">{fmt.format(i.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
