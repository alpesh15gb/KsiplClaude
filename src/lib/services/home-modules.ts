// Home cards fed by the modules (attendance, leave, tasks, payroll, assets).
// Each loader is guarded by the permission its module checks anyway, and a
// failure in one module never breaks Home: the card simply falls back.
import "server-only";
import { Prisma } from "@prisma/client";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { getDayDetail, getTeamDay } from "@/lib/services/attendance/views";
import { istToday } from "@/lib/services/attendance/compute";
import { whoIsOff } from "@/lib/services/leave/calendar";
import { getMyHolidays } from "@/lib/services/leave/holidays";
import { myTasks } from "@/lib/services/tasks/tasks";
import { teamBoard } from "@/lib/services/tasks/report";
import { listRuns } from "@/lib/services/payroll/run";
import { myPayslips } from "@/lib/services/payroll/outputs";
import { canSeeCompanyPay, currentMonth, monthLabel, payrollAccess } from "@/lib/services/payroll/common";
import { assetsHeldBy } from "@/lib/services/assets";

async function safe<T>(label: string, fn: () => Promise<T | null>): Promise<T | null> {
  try {
    return await fn();
  } catch (e) {
    console.error(`[home] ${label} card failed`, e);
    return null;
  }
}

const hhmm = (wall: string | null) => (wall ? wall.slice(11, 16) : null);

// ─── Attendance ────────────────────────────────────────────────────────────

export type HomeToday = {
  date: string;
  status: string | null;
  leaveCode: string | null;
  holidayName: string | null;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  lateMinutes: number;
  inProgress: boolean;
  missedPunch: boolean;
  shift: { name: string; start: string; end: string } | null;
  punches: { at: string; where: string | null; source: string; note: string | null; counted: boolean }[];
  pendingFix: boolean;
};

/** Minutes from an IST wall-clock time ("yyyy-MM-dd HH:mm[:ss]") to now; the day row only adds hours up at the out punch. */
function minutesSinceWall(wall: string): number {
  const at = Date.parse(`${wall.replace(" ", "T").slice(0, 19)}Z`) - 330 * 60_000;
  return Number.isFinite(at) ? Math.max(0, Math.floor((Date.now() - at) / 60_000)) : 0;
}

async function myToday(ctx: AppContext): Promise<HomeToday | null> {
  if (!ctx.employee || !can(ctx.roles, "attendance.self")) return null;
  const date = istToday();
  const r = await getDayDetail(ctx, { date, skipDrain: true });
  if (!r.ok) return null;
  const d = r.data.day;
  return {
    date,
    status: d.status,
    leaveCode: d.leaveCode,
    holidayName: d.holidayName,
    firstIn: hhmm(d.firstIn) ?? hhmm(r.data.punches.find((p) => p.counted)?.at ?? null),
    lastOut: hhmm(d.lastOut),
    workedMinutes: d.isInProgress && d.firstIn ? Math.max(d.workedMinutes, minutesSinceWall(d.firstIn)) : d.workedMinutes,
    lateMinutes: d.lateMinutes,
    inProgress: d.isInProgress,
    missedPunch: d.isMissedPunch,
    shift: d.shift ? { name: d.shift.name, start: d.shift.start, end: d.shift.end } : null,
    punches: r.data.punches.slice(-4).map((p) => ({ at: p.at.slice(11, 16), where: p.where, source: p.source, note: p.note, counted: p.counted })),
    pendingFix: !!d.pending || d.pendingPunch,
  };
}

export type HomeCompanyToday = { total: number; present: number; late: number; notPunched: number; onLeave: number; off: number; scope: "team" | "all" };

async function companyToday(ctx: AppContext): Promise<HomeCompanyToday | null> {
  if (!can(ctx.roles, "attendance.all")) return null;
  const r = await getTeamDay(ctx, { skipDrain: true });
  if (!r.ok) return null;
  const g = r.data.groups;
  return {
    total: r.data.total,
    present: g.PRESENT.length,
    late: g.LATE.length,
    notPunched: g.NOT_PUNCHED.length,
    onLeave: g.ON_LEAVE.length,
    off: g.OFF.length,
    scope: r.data.scope,
  };
}

/** People who punched in on each of the last 7 days (company, or the viewer's team). */
export type HomeAttendanceTrend = { scope: "team" | "all"; days: { date: string; label: string; present: number; headcount: number }[] };

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function attendanceTrend(ctx: AppContext): Promise<HomeAttendanceTrend | null> {
  const all = can(ctx.roles, "attendance.all");
  if (!all && !(can(ctx.roles, "attendance.team") && ctx.actor.teamIds.size > 0)) return null;
  const today = istToday();
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 6);
  const team = all ? null : [...ctx.actor.teamIds];
  const rows = await prisma.$queryRaw<{ d: Date; n: bigint }[]>`
    SELECT ("punchLocal")::date AS d, COUNT(DISTINCT "employeeId") AS n
    FROM "RawPunch"
    WHERE "tenantId" = ${ctx.tenant.id} AND "employeeId" IS NOT NULL AND NOT "isIllegal"
      AND "punchLocal" >= ${from}
      ${team ? Prisma.sql`AND "employeeId" = ANY(${team})` : Prisma.empty}
    GROUP BY 1`;
  const headcount = team
    ? team.length
    : await prisma.employee.count({ where: { tenantId: ctx.tenant.id, status: { in: ["ACTIVE", "ON_NOTICE"] } } });
  const byDay = new Map(rows.map((r) => [r.d.toISOString().slice(0, 10), Number(r.n)]));
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(from);
    d.setUTCDate(from.getUTCDate() + i);
    const iso = d.toISOString().slice(0, 10);
    return { date: iso, label: iso === today ? "Today" : WEEKDAY[d.getUTCDay()], present: byDay.get(iso) ?? 0, headcount };
  });
  return { scope: all ? "all" : "team", days };
}

// ─── Leave ─────────────────────────────────────────────────────────────────

export type HomeTeamLeave = { people: { id: string; name: string; type: string; portion: string; pending: boolean }[] };

async function teamLeave(ctx: AppContext): Promise<HomeTeamLeave | null> {
  if (!can(ctx.roles, "leave.team") || ctx.actor.teamIds.size === 0) return null;
  const r = await whoIsOff(ctx, { scope: "team" });
  if (!r.ok) return null;
  return { people: r.data.people.map((p) => ({ id: p.id, name: p.name, type: p.type, portion: p.portion, pending: p.pending })) };
}

export type HomeHolidays = { published: boolean; next: { id: string; date: string; weekday: string; name: string; optional: boolean }[] };

async function holidays(ctx: AppContext): Promise<HomeHolidays | null> {
  if (!ctx.employee || !can(ctx.roles, "leave.self")) return null;
  const year = Number(istToday().slice(0, 4));
  const [cur, next] = await Promise.all([getMyHolidays(ctx, { year }), getMyHolidays(ctx, { year: year + 1 })]);
  if (!cur.ok) return null;
  const list = [...cur.data.holidays, ...(next.ok ? next.data.holidays : [])].filter((h) => !h.isPast && (!h.optional || h.picked));
  return {
    published: !!cur.data.calendar,
    next: list.slice(0, 4).map((h) => ({ id: h.id, date: h.date, weekday: h.weekday, name: h.name, optional: h.optional })),
  };
}

// ─── Tasks ─────────────────────────────────────────────────────────────────

export type HomeTeamWork = { done: number; pending: number; overdue: number; blocked: number; completionPct: number | null; people: number; behind: { id: string; name: string; overdue: number; pending: number }[] };

async function teamWork(ctx: AppContext): Promise<HomeTeamWork | null> {
  if (!can(ctx.roles, "tasks.assign") || ctx.actor.teamIds.size === 0) return null;
  const b = await teamBoard(ctx, { period: "today", scope: "direct" });
  const t = b.total;
  return {
    done: t.done,
    pending: t.pending,
    overdue: t.overdue,
    blocked: t.blocked,
    completionPct: t.completionPct,
    people: b.scopeSize,
    behind: b.people
      .filter((p) => p.metrics.overdue > 0)
      .slice(0, 3)
      .map((p) => ({ id: p.person.id, name: p.person.name, overdue: p.metrics.overdue, pending: p.metrics.pending })),
  };
}

export type HomeMyTasks = { newCount: number; today: number; overdue: number; blocked: number; top: { id: string; title: string; due: string | null; overdue: boolean }[] };

async function myWork(ctx: AppContext): Promise<HomeMyTasks | null> {
  if (!ctx.employee || !can(ctx.roles, "tasks.self")) return null;
  const now = new Date();
  const m = await myTasks(ctx, now);
  const top = [...m.new, ...m.today].slice(0, 3).map((t) => ({
    id: t.id,
    title: t.title,
    due: t.dueAt ? t.dueAt.toISOString() : null,
    overdue: !!t.dueAt && t.dueAt < now,
  }));
  return { newCount: m.new.length, today: m.today.length, overdue: m.overdue, blocked: m.blocked, top };
}

// ─── Payroll ───────────────────────────────────────────────────────────────

export type HomePayrollRun = {
  latest: { id: string; monthLabel: string; status: string; statusLabel: string; headcount: number; net: number; employerCost: number; payDate: string | null } | null;
  currentMonth: string;
  currentMonthLabel: string;
  currentStarted: boolean;
};

async function payrollRun(ctx: AppContext): Promise<HomePayrollRun | null> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return null;
  const r = await listRuns(ctx);
  if (!r.ok) return null;
  const real = r.data.filter((x) => !x.isParallel);
  const latest = real[0] ?? null;
  const month = currentMonth();
  return {
    latest: latest
      ? { id: latest.id, monthLabel: latest.monthLabel, status: latest.status, statusLabel: latest.statusLabel, headcount: latest.headcount, net: latest.net, employerCost: latest.employerCost, payDate: latest.payDate }
      : null,
    currentMonth: month,
    currentMonthLabel: monthLabel(month, true),
    currentStarted: real.some((x) => x.month === month),
  };
}

export type HomePayslip = { id: string; monthLabel: string; payDate: string | null; isNew: boolean; held: boolean } | null;

async function latestPayslip(ctx: AppContext): Promise<{ slip: HomePayslip } | null> {
  if (!ctx.employee || !can(ctx.roles, "payroll.self")) return null;
  const r = await myPayslips(ctx);
  if (!r.ok) return null;
  const s = r.data[0];
  // The amount stays on the payslip page so it isn't on screen every time Home opens.
  return { slip: s ? { id: s.id, monthLabel: s.monthLabel, payDate: s.payDate, isNew: s.isNew, held: s.held } : null };
}

// ─── Assets ────────────────────────────────────────────────────────────────

export type HomeAssets = { count: number; items: { id: string; tag: string; name: string; category: string; icon: string }[] };

async function myAssets(ctx: AppContext): Promise<HomeAssets | null> {
  if (!ctx.employee || !can(ctx.roles, "assets.self")) return null;
  const r = await assetsHeldBy(ctx, ctx.employee.id);
  if (!r.ok) return null;
  return { count: r.data.length, items: r.data.slice(0, 3).map((a) => ({ id: a.assetId, tag: a.tag, name: a.name, category: a.category.name, icon: a.category.icon })) };
}

// ─── Loader ────────────────────────────────────────────────────────────────

export async function getHomeModuleData(ctx: AppContext) {
  const [today, company, leave, hol, work, mine, run, payslip, assets, trend] = await Promise.all([
    safe("today", () => myToday(ctx)),
    safe("company attendance", () => companyToday(ctx)),
    safe("team leave", () => teamLeave(ctx)),
    safe("holidays", () => holidays(ctx)),
    safe("team work", () => teamWork(ctx)),
    safe("my tasks", () => myWork(ctx)),
    safe("payroll run", () => payrollRun(ctx)),
    safe("payslip", () => latestPayslip(ctx)),
    safe("assets", () => myAssets(ctx)),
    safe("attendance trend", () => attendanceTrend(ctx)),
  ]);
  return { today, company, teamLeave: leave, holidays: hol, teamWork: work, myTasks: mine, payrollRun: run, payslip, assets, trend };
}

export type HomeModuleData = Awaited<ReturnType<typeof getHomeModuleData>>;
