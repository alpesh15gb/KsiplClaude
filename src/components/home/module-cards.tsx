// Home cards that show live data from the modules (attendance, leave, tasks,
// payroll, assets). Data comes from getHomeModuleData; a null section means
// the person can't see it or the module had nothing to say.
import Link from "next/link";
import {
  CalendarDays,
  CalendarOff,
  Fingerprint,
  IndianRupee,
  Laptop,
  ListChecks,
  MapPin,
  Smartphone,
} from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatChip, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StatusPill as DayPill } from "@/components/attendance/status";
import { cn, formatDate, formatINR } from "@/lib/utils";
import type { HomeModuleData } from "@/lib/services/home-modules";
import { CardEmpty, Divided } from "./parts";

const hours = (min: number) => (min > 0 ? `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m` : "0h");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PORTION: Record<string, string> = { FULL: "", FIRST_HALF: "First half", SECOND_HALF: "Second half" };

function Metric({ label, value, tone }: { label: string; value: string; tone?: "danger" | "warning" | "success" }) {
  return (
    <div className="min-w-0 rounded-[10px] bg-subtle px-3 py-2">
      <div className="text-xs text-fg-muted">{label}</div>
      <div className={cn("tnum truncate text-base font-semibold", tone === "danger" && "text-danger", tone === "warning" && "text-warning", tone === "success" && "text-success")}>
        {value}
      </div>
    </div>
  );
}

// ─── Attendance ────────────────────────────────────────────────────────────

/** Today's attendance hero for anyone with an employee record. */
export function TodayCard({ branch, today }: { branch: string | null; today: HomeModuleData["today"] }) {
  const description = branch ? `Your attendance at ${branch}` : "Your attendance";
  if (!today) {
    return (
      <Card className="border-primary/30">
        <CardHeader title="Today" description={description} />
        <CardEmpty icon={Fingerprint} text="Attendance isn't switched on for your login yet." />
      </Card>
    );
  }
  const noPunch = !today.firstIn && today.punches.length === 0;
  const offDay = today.status === "WEEKLY_OFF" || today.status === "HOLIDAY" || !!today.holidayName;
  const onLeave = today.status === "ON_LEAVE";
  // While the day is still running the engine's status is provisional (it reads "Absent" until a punch comes).
  const statusShown = !!today.status && !(today.inProgress && (today.status === "ABSENT" || today.status === "MISSED_PUNCH"));
  const working = today.inProgress && !!today.firstIn && !today.lastOut;
  return (
    <Card className="border-primary/30">
      <CardHeader title="Today" description={description} href="/attendance" />
      <CardBody className="space-y-3 pt-2">
        <div className="flex items-start gap-3 rounded-[10px] bg-subtle p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
            <Fingerprint className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">
                {noPunch && today.holidayName
                  ? today.holidayName
                  : noPunch && today.status === "WEEKLY_OFF"
                    ? "It's your week off"
                    : noPunch && onLeave
                      ? "You're on leave today"
                      : noPunch
                        ? "No punches yet today"
                        : working
                      ? `Punched in at ${today.firstIn}`
                      : today.lastOut
                        ? `${today.firstIn} to ${today.lastOut}`
                        : `In at ${today.firstIn}`}
              </span>
              {statusShown && <DayPill status={today.status} code={today.leaveCode} late={today.lateMinutes > 0} pending={today.pendingFix} size="sm" />}
              {working && <StatusPill tone="success">Working</StatusPill>}
              {today.lateMinutes > 0 && <StatusPill tone="warning">{today.lateMinutes} min late</StatusPill>}
              {today.pendingFix && <StatusPill tone="info">Waiting for approval</StatusPill>}
            </div>
            <p className="mt-1 text-sm text-fg-muted">
              {today.shift
                ? `${today.shift.name} shift, ${today.shift.start} to ${today.shift.end}.`
                : offDay || onLeave
                  ? "No shift today."
                  : "No shift is assigned for today. HR can set one."}
              {noPunch && !offDay && !onLeave ? " Punch on the machine or in the mobile app." : ""}
            </p>
          </div>
        </div>
        {!noPunch && (
          <div className="grid grid-cols-3 gap-2">
            <Metric label="First in" value={today.firstIn ?? "–"} />
            <Metric label="Last out" value={today.lastOut ?? (working ? "Working" : "–")} />
            <Metric label="Worked" value={hours(today.workedMinutes)} />
          </div>
        )}
        {today.punches.length > 0 && (
          <ul className="space-y-1" aria-label="Today's punches">
            {today.punches.map((p, i) => (
              <li key={`${p.at}-${i}`} className={cn("flex items-center gap-2 text-sm", !p.counted && "text-fg-muted")}>
                {p.source === "MOBILE" ? <Smartphone className="size-4 text-primary" aria-hidden /> : <MapPin className="size-4 text-primary" aria-hidden />}
                <span className="tnum font-medium">{p.at}</span>
                <span className="min-w-0 flex-1 truncate">{p.where}</span>
                {p.note && <span className="shrink-0 text-xs">{p.note}</span>}
              </li>
            ))}
          </ul>
        )}
        {today.missedPunch && (
          <Button asChild variant="secondary" size="sm">
            <Link href={`/attendance?date=${today.date}`}>Fix a missed punch</Link>
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

/** Company (or the viewer's whole tree) on today's attendance, for MD and HR. */
export function CompanyAttendanceCard({ company }: { company: NonNullable<HomeModuleData["company"]> }) {
  const counted = company.total - company.off;
  const pct = counted > 0 ? Math.round(((company.present + company.late) / counted) * 100) : null;
  return (
    <Card>
      <CardHeader title="Attendance today" description={pct === null ? `${company.total} people` : `${pct}% in, out of ${counted} due today`} href="/team/attendance" />
      <CardBody className="space-y-3 pt-3">
        {counted > 0 && (
          <div className="flex h-2 overflow-hidden rounded-full bg-subtle" aria-hidden>
            <div className="bg-success" style={{ width: `${(company.present / counted) * 100}%` }} />
            <div className="bg-warning" style={{ width: `${(company.late / counted) * 100}%` }} />
            <div className="bg-info" style={{ width: `${(company.onLeave / counted) * 100}%` }} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <StatChip label="Present" value={company.present} tone="success" />
          <StatChip label="Late" value={company.late} tone="warning" />
          <StatChip label="Not punched" value={company.notPunched} tone="danger" />
          <StatChip label="On leave" value={company.onLeave} tone="info" />
          <StatChip label="Off" value={company.off} />
        </div>
      </CardBody>
    </Card>
  );
}

// ─── Leave ─────────────────────────────────────────────────────────────────

export function TeamLeaveCard({ leave }: { leave: HomeModuleData["teamLeave"] }) {
  return (
    <Card>
      <CardHeader title="Who's out today" href="/leave/team" description={leave && leave.people.length > 0 ? `${leave.people.length} from your team` : undefined} />
      {!leave || leave.people.length === 0 ? (
        <CardEmpty icon={CalendarOff} text="Everyone in your team is in today." />
      ) : (
        <Divided className="pt-2">
          {leave.people.slice(0, 5).map((p) => (
            <Link key={p.id + p.portion} href={`/people/${p.id}`} className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-subtle">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
              <span className="shrink-0 text-xs text-fg-muted">{[p.type, PORTION[p.portion]].filter(Boolean).join(", ")}</span>
              {p.pending && <StatusPill tone="warning">Not approved yet</StatusPill>}
            </Link>
          ))}
        </Divided>
      )}
    </Card>
  );
}

export function HolidaysCard({ holidays }: { holidays: HomeModuleData["holidays"] }) {
  return (
    <Card>
      <CardHeader title="Upcoming holidays" href="/leave/holidays" />
      {!holidays || holidays.next.length === 0 ? (
        <CardEmpty
          icon={CalendarDays}
          text={holidays && !holidays.published ? "Your holiday list for this year isn't published yet." : "No more holidays this year."}
        />
      ) : (
        <Divided className="pt-2">
          {holidays.next.map((h) => (
            <div key={h.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
              <div className="flex size-10 shrink-0 flex-col items-center justify-center rounded-[8px] bg-primary-soft text-primary">
                <span className="text-[10px] leading-3 font-medium uppercase">{MONTHS[Number(h.date.slice(5, 7)) - 1]}</span>
                <span className="tnum text-sm leading-4 font-semibold">{Number(h.date.slice(8, 10))}</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{h.name}</div>
                <div className="text-xs text-fg-muted">{h.weekday}</div>
              </div>
              {h.optional && <StatusPill tone="info">Optional, picked</StatusPill>}
            </div>
          ))}
        </Divided>
      )}
    </Card>
  );
}

// ─── Tasks ─────────────────────────────────────────────────────────────────

export function WorkAllottedCard({ work }: { work: HomeModuleData["teamWork"] }) {
  if (!work) {
    return (
      <Card>
        <CardHeader title="Work allotted today" />
        <CardEmpty icon={ListChecks} text="Assign work to your team to see what's done and pending." />
      </Card>
    );
  }
  const nothing = work.done + work.pending === 0;
  return (
    <Card>
      <CardHeader
        title="Work allotted today"
        description={work.completionPct === null ? `${work.people} people` : `${work.completionPct}% done across ${work.people} people`}
        href="/tasks/report"
      />
      <CardBody className="space-y-3 pt-3">
        <div className="flex flex-wrap gap-2">
          <StatChip label="Done" value={work.done} tone="success" />
          <StatChip label="Pending" value={work.pending} tone="warning" />
          <StatChip label="Overdue" value={work.overdue} tone="danger" />
          {work.blocked > 0 && <StatChip label="Blocked" value={work.blocked} />}
        </div>
        {nothing ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-fg-muted">No work is due for your team today.</p>
            <Button asChild size="sm">
              <Link href="/tasks/assign">Assign work</Link>
            </Button>
          </div>
        ) : work.behind.length > 0 ? (
          <ul className="space-y-1 text-sm">
            {work.behind.map((p) => (
              <li key={p.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="shrink-0 text-xs text-danger">{p.overdue} overdue</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-success">Nothing overdue in your team.</p>
        )}
      </CardBody>
    </Card>
  );
}

export function MyTasksCard({ tasks }: { tasks: NonNullable<HomeModuleData["myTasks"]> }) {
  const open = tasks.newCount + tasks.today;
  return (
    <Card>
      <CardHeader title="My tasks" href="/tasks" description={open === 0 ? undefined : `${open} for today`} />
      <CardBody className="space-y-3 pt-3">
        <div className="flex flex-wrap gap-2">
          {tasks.newCount > 0 && <StatChip label="New" value={tasks.newCount} tone="primary" />}
          <StatChip label="Today" value={tasks.today} tone="warning" />
          {tasks.overdue > 0 && <StatChip label="Overdue" value={tasks.overdue} tone="danger" />}
          {tasks.blocked > 0 && <StatChip label="Blocked" value={tasks.blocked} />}
        </div>
        {tasks.top.length === 0 ? (
          <p className="text-sm text-fg-muted">Nothing due today.</p>
        ) : (
          <ul className="space-y-1">
            {tasks.top.map((t) => (
              <li key={t.id}>
                <Link href={`/tasks/${t.id}`} className="flex min-h-10 items-center gap-2 rounded-[8px] text-sm hover:text-primary">
                  <ListChecks className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  {t.overdue && <span className="shrink-0 text-xs text-danger">Overdue</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

// ─── Payroll ───────────────────────────────────────────────────────────────

export function PayrollRunCard({ run }: { run: HomeModuleData["payrollRun"] }) {
  if (!run) {
    return (
      <Card>
        <CardHeader title="Payroll" href="/payroll" />
        <CardEmpty icon={IndianRupee} text="Open Payroll to see this month's run." />
      </Card>
    );
  }
  const l = run.latest;
  return (
    <Card>
      <CardHeader title="Payroll" description={l ? `Latest run: ${l.monthLabel}` : "No payroll run yet"} href={l ? `/payroll/runs/${l.id}` : "/payroll"} />
      <CardBody className="space-y-3 pt-3">
        {l ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone={l.status === "PAID" || l.status === "LOCKED" ? "success" : l.status === "IN_APPROVAL" ? "warning" : "primary"}>{l.statusLabel}</StatusPill>
              {l.payDate && <span className="text-xs text-fg-muted">Pay date {formatDate(l.payDate)}</span>}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Metric label="People" value={String(l.headcount)} />
              <Metric label="Net pay" value={formatINR(l.net)} />
              <Metric label="Cost to company" value={formatINR(l.employerCost)} />
            </div>
          </>
        ) : (
          <p className="text-sm text-fg-muted">Set up salaries, then start the first month&apos;s payroll.</p>
        )}
        {!run.currentStarted && (
          <Button asChild size="sm" variant={l ? "secondary" : "primary"}>
            <Link href="/payroll">Start {run.currentMonthLabel} payroll</Link>
          </Button>
        )}
      </CardBody>
    </Card>
  );
}

export function PayslipCard({ payslip }: { payslip: NonNullable<HomeModuleData["payslip"]> }) {
  const s = payslip.slip;
  return (
    <Card>
      <CardHeader title="My payslip" href="/payroll/payslips" />
      {!s ? (
        <CardEmpty icon={IndianRupee} text="Your first payslip will show here once payroll is published." />
      ) : (
        <CardBody className="space-y-3 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{s.monthLabel}</span>
            {s.isNew && <StatusPill tone="primary">New</StatusPill>}
            {s.held && <StatusPill tone="warning">Payment on hold</StatusPill>}
          </div>
          {s.payDate && <p className="text-sm text-fg-muted">Paid on {formatDate(s.payDate)}</p>}
          <Button asChild size="sm" variant="secondary">
            <Link href={`/payroll/payslips/${s.id}`}>View payslip</Link>
          </Button>
        </CardBody>
      )}
    </Card>
  );
}

// ─── Assets ────────────────────────────────────────────────────────────────

export function MyAssetsCard({ assets }: { assets: NonNullable<HomeModuleData["assets"]> }) {
  return (
    <Card>
      <CardHeader title="My assets" href="/assets/mine" description={assets.count > 0 ? `${assets.count} with you` : undefined} />
      {assets.count === 0 ? (
        <CardEmpty
          icon={Laptop}
          text="No company assets are issued to you."
          action={
            <Button asChild size="sm" variant="secondary">
              <Link href="/assets/request">Request an asset</Link>
            </Button>
          }
        />
      ) : (
        <Divided className="pt-2">
          {assets.items.map((a) => (
            <div key={a.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
              <Laptop className="size-5 shrink-0 text-primary" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{a.name}</div>
                <div className="truncate text-xs text-fg-muted">
                  {a.category} · {a.tag}
                </div>
              </div>
            </div>
          ))}
        </Divided>
      )}
    </Card>
  );
}

