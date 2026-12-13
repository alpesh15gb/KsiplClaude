import Link from "next/link";
import { Users, UserPlus, LogOut, Cake, PartyPopper, ScrollText, BarChart3, BadgeCheck } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatChip, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/utils";
import type { HomeData } from "@/lib/services/home";
import { CardEmpty, CountLink, Divided, PersonLink } from "./parts";
import { MyTeamSwitchCard } from "./my-team-card";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayMonth = (day: number, month: number) => `${String(day).padStart(2, "0")} ${MONTHS[month]}`;
const LIST_MAX = 5;

function MoreLink({ count, href }: { count: number; href: string }) {
  if (count <= LIST_MAX) return null;
  return (
    <Link href={href} className="flex min-h-11 items-center px-4 text-sm font-medium text-primary hover:underline">
      View all {count}
    </Link>
  );
}

// ─── Supervisor ────────────────────────────────────────────────────────────

export function MyTeamCard({ team }: { team: NonNullable<HomeData["team"]> }) {
  return <MyTeamSwitchCard team={team} />;
}

// ─── MD ────────────────────────────────────────────────────────────────────

export function CompanySnapshotCard({ md }: { md: NonNullable<HomeData["md"]> }) {
  const max = Math.max(1, ...md.byDepartment.map((d) => d.count));
  return (
    <Card className="lg:col-span-2">
      <CardHeader title="Company snapshot" description="People on the rolls today" href="/people" />
      <CardBody className="grid grid-cols-1 gap-5 sm:grid-cols-[minmax(0,12rem)_1fr]">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-1">
          <div>
            <div className="tnum text-[28px] leading-8 font-semibold">{md.headcount}</div>
            <div className="text-xs text-fg-muted">Active employees</div>
          </div>
          <div>
            <div className="tnum text-[20px] leading-7 font-semibold">{md.joiners.length}</div>
            <div className="text-xs text-fg-muted">Joined this month</div>
          </div>
          <div>
            <div className="tnum text-[20px] leading-7 font-semibold">{md.onNotice.length}</div>
            <div className="text-xs text-fg-muted">On notice</div>
          </div>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-medium text-fg-muted">By department</h4>
          <ul className="space-y-2">
            {md.byDepartment.slice(0, 8).map((d) => (
              <li key={d.name} className="grid grid-cols-[minmax(0,9rem)_1fr_2rem] items-center gap-2 text-sm">
                <span className="truncate">{d.name}</span>
                <span className="h-2 rounded-full bg-subtle" aria-hidden>
                  <span className="block h-2 rounded-full bg-primary" style={{ width: `${Math.round((d.count / max) * 100)}%` }} />
                </span>
                <span className="tnum text-right text-fg-muted">{d.count}</span>
              </li>
            ))}
          </ul>
        </div>
      </CardBody>
    </Card>
  );
}

export function TeamOverviewCard({ md }: { md: NonNullable<HomeData["md"]> }) {
  return (
    <Card>
      <CardHeader title="Teams by department head" href="/org-chart" />
      {md.heads.length === 0 ? (
        <CardEmpty icon={Users} text="No department heads are set yet. HR can pick one for each department." />
      ) : (
        <Divided className="pt-2">
          {md.heads.slice(0, 8).map((h) => (
            <PersonLink
              key={h.department + h.head.id}
              person={h.head}
              sub={h.department}
              meta={<span className="tnum">{h.teamSize} in team</span>}
            />
          ))}
        </Divided>
      )}
    </Card>
  );
}

export function PeopleMovesCard({ joiners, onNotice }: { joiners: { id: string; name: string; photoUrl: string | null; designation: string | null; date: Date }[]; onNotice: { id: string; name: string; photoUrl: string | null; designation: string | null; date: Date | null }[] }) {
  const empty = joiners.length === 0 && onNotice.length === 0;
  return (
    <Card>
      <CardHeader title="Joiners and exits" description="This month" />
      {empty ? (
        <CardEmpty icon={UserPlus} text="No one joined this month and no one is serving notice." />
      ) : (
        <Divided className="pt-2">
          {joiners.slice(0, LIST_MAX).map((p) => (
            <PersonLink key={p.id} person={p} meta={<>Joined {formatDate(p.date)}</>} />
          ))}
          {onNotice.slice(0, LIST_MAX).map((p) => (
            <PersonLink key={p.id} person={p} meta={<StatusPill tone="warning">{p.date ? `Leaves ${formatDate(p.date)}` : "On notice"}</StatusPill>} />
          ))}
        </Divided>
      )}
    </Card>
  );
}

// ─── HR Admin ──────────────────────────────────────────────────────────────

export function SetupProgressCard({ hr }: { hr: NonNullable<HomeData["hr"]> }) {
  const s = hr.setup;
  const open = [s.withoutManager, s.withoutBiometric, s.withoutLogin, s.drafts].filter((n) => n > 0).length;
  return (
    <Card className="border-primary/30">
      <CardHeader
        title="Setup progress"
        description={open === 0 ? "Every employee record is complete." : `${open} of 4 things need attention`}
        action={
          <Button asChild variant="secondary" size="sm">
            <Link href="/setup">Setup checklist</Link>
          </Button>
        }
      />
      <Divided className="pt-2">
        <CountLink label="Employees without a reporting manager" value={s.withoutManager} href="/people?missing=manager" />
        <CountLink label="People without a Machine ID" value={s.withoutBiometric} href="/people?missing=biometric" />
        <CountLink label="Employees without app access" value={s.withoutLogin} href="/access?tab=users#no-login" tone="primary" />
        <CountLink label="Draft records to activate" value={s.drafts} href="/people?status=DRAFT" tone="primary" zeroText="None" />
      </Divided>
      <div className="flex flex-wrap gap-2 px-4 pb-4">
        <Button asChild variant="tertiary" size="sm">
          <Link href="/people">People</Link>
        </Button>
        <Button asChild variant="tertiary" size="sm">
          <Link href="/hierarchy">Hierarchy</Link>
        </Button>
      </div>
    </Card>
  );
}

export function NewJoinersCard({ hr }: { hr: NonNullable<HomeData["hr"]> }) {
  return (
    <Card>
      <CardHeader title="New joiners" description="Last 30 days and next 30 days" href="/people?sort=joined" />
      {hr.joiners.length === 0 ? (
        <CardEmpty icon={UserPlus} text="No one joined recently and no joins are coming up." />
      ) : (
        <Divided className="pt-2">
          {hr.joiners.slice(0, LIST_MAX).map((p) => (
            <PersonLink
              key={p.id}
              person={p}
              meta={
                p.draft ? (
                  <StatusPill tone="info">Draft · joins {formatDate(p.date)}</StatusPill>
                ) : p.upcoming ? (
                  <StatusPill tone="primary">Joins {formatDate(p.date)}</StatusPill>
                ) : (
                  <>Joined {formatDate(p.date)}</>
                )
              }
            />
          ))}
          <MoreLink count={hr.joiners.length} href="/people?sort=joined" />
        </Divided>
      )}
    </Card>
  );
}

export function ConfirmationsCard({ hr }: { hr: NonNullable<HomeData["hr"]> }) {
  return (
    <Card>
      <CardHeader title="Upcoming confirmations" description="Probation ending in the next 30 days" href="/people?probation=due" />
      {hr.confirmations.length === 0 ? (
        <CardEmpty icon={BadgeCheck} text="No probations end in the next 30 days." />
      ) : (
        <Divided className="pt-2">
          {hr.confirmations.slice(0, LIST_MAX).map((p) => (
            <PersonLink
              key={p.id}
              person={p}
              meta={<StatusPill tone={p.overdue ? "danger" : "warning"}>{p.overdue ? `Overdue since ${formatDate(p.date)}` : `Due ${formatDate(p.date)}`}</StatusPill>}
            />
          ))}
          <MoreLink count={hr.confirmations.length} href="/people?probation=due" />
        </Divided>
      )}
    </Card>
  );
}

export function CelebrationsCard({ hr, month }: { hr: NonNullable<HomeData["hr"]>; month: number }) {
  const items = [
    ...hr.birthdays.map((p) => ({ key: `b${p.id}`, p, day: p.day, icon: Cake, text: `Birthday · ${dayMonth(p.day, month)}` })),
    ...hr.anniversaries.map((p) => ({
      key: `a${p.id}`,
      p,
      day: p.day,
      icon: PartyPopper,
      text: `${p.years} ${p.years === 1 ? "year" : "years"} · ${dayMonth(p.day, month)}`,
    })),
  ].sort((a, b) => a.day - b.day);
  return (
    <Card>
      <CardHeader title="Birthdays and work anniversaries" description="This month" />
      {items.length === 0 ? (
        <CardEmpty icon={Cake} text="No birthdays or work anniversaries this month." />
      ) : (
        <Divided className="pt-2">
          {items.slice(0, 8).map((i) => (
            <PersonLink
              key={i.key}
              person={i.p}
              meta={
                <span className="inline-flex items-center gap-1">
                  <i.icon className="size-3.5" aria-hidden /> {i.text}
                </span>
              }
            />
          ))}
          {items.length > 8 && <p className="px-4 py-2 text-xs text-fg-muted">and {items.length - 8} more this month</p>}
        </Divided>
      )}
    </Card>
  );
}

export function OnNoticeCard({ people }: { people: { id: string; name: string; photoUrl: string | null; designation: string | null; date: Date | null }[] }) {
  return (
    <Card>
      <CardHeader title="People on notice" href="/people?status=ON_NOTICE" />
      {people.length === 0 ? (
        <CardEmpty icon={LogOut} text="No one is serving notice right now." />
      ) : (
        <Divided className="pt-2">
          {people.slice(0, LIST_MAX).map((p) => (
            <PersonLink key={p.id} person={p} meta={p.date ? `Last day ${formatDate(p.date)}` : "Last day not set"} />
          ))}
          <MoreLink count={people.length} href="/people?status=ON_NOTICE" />
        </Divided>
      )}
    </Card>
  );
}

// ─── Payroll Admin ─────────────────────────────────────────────────────────

export function StatutoryReadinessCard({ payroll }: { payroll: NonNullable<HomeData["payroll"]> }) {
  const open = payroll.missingPan + payroll.missingUan + payroll.missingBank + payroll.missingEsic;
  return (
    <Card className="border-primary/30">
      <CardHeader
        title="Statutory readiness"
        description={open === 0 ? `All ${payroll.total} employees have what payroll needs.` : `Across ${payroll.total} active employees`}
      />
      <Divided className="pt-2">
        <CountLink label="Missing PAN" value={payroll.missingPan} href="/people?missing=pan" tone="danger" />
        <CountLink label="Missing UAN (PF applies)" value={payroll.missingUan} href="/people?missing=uan" />
        <CountLink label="Missing ESIC number (ESI applies)" value={payroll.missingEsic} href="/people?missing=esic" />
        <CountLink label="No bank account" value={payroll.missingBank} href="/people?missing=bank" tone="danger" />
      </Divided>
    </Card>
  );
}

// ─── Auditor ───────────────────────────────────────────────────────────────

export function AuditorLinksCard({ recentEntries, canSeeReports }: { recentEntries: number; canSeeReports: boolean }) {
  return (
    <Card className="border-primary/30">
      <CardHeader title="Audit log" description={`${recentEntries} ${recentEntries === 1 ? "entry" : "entries"} in the last 7 days`} href="/audit" />
      <CardBody className="flex flex-col gap-2 sm:flex-row">
        <Button asChild>
          <Link href="/audit">
            <ScrollText aria-hidden /> Open audit log
          </Link>
        </Button>
        {canSeeReports && (
          <Button asChild variant="secondary">
            <Link href="/reports">
              <BarChart3 aria-hidden /> Reports
            </Link>
          </Button>
        )}
      </CardBody>
      <p className="px-4 pb-4 text-xs text-fg-muted">You have read-only access. Sensitive numbers such as PAN and UAN are masked.</p>
    </Card>
  );
}
