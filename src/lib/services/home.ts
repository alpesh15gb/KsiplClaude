// Data for the role-based Home dashboards (ui-guide §5). One loader returns
// only the sections the person's roles open; everything is tenant-scoped.
import "server-only";
import { missingMachineIdWhere } from "@/lib/attendance/identity";
import { prisma } from "@/lib/db";
import { countWaiting } from "@/lib/services/approvals";
import type { AppContext } from "@/lib/auth/session";
import { can, type AppRole } from "@/lib/rbac";
import { QUICK_ACTIONS, type QuickAction } from "@/lib/nav";
import { getReportingTree } from "@/lib/hierarchy";
import { getHomeModuleData } from "@/lib/services/home-modules";

const LIVE = ["ACTIVE", "ON_NOTICE", "INVITED"] as const;
const EMPLOYED = ["ACTIVE", "ON_NOTICE"] as const;

export type PersonLite = { id: string; name: string; photoUrl: string | null; designation: string | null; department?: string | null };

type IstToday = { date: Date; year: number; month: number; day: number; monthStart: Date; nextMonthStart: Date };

/** Calendar "today" in IST, as UTC-midnight dates (matches @db.Date columns). */
function istToday(): IstToday {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const day = ist.getUTCDate();
  return {
    date: new Date(Date.UTC(year, month, day)),
    year,
    month,
    day,
    monthStart: new Date(Date.UTC(year, month, 1)),
    nextMonthStart: new Date(Date.UTC(year, month + 1, 1)),
  };
}

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

const personSelect = {
  id: true,
  fullName: true,
  preferredName: true,
  photoUrl: true,
  designation: { select: { name: true } },
  department: { select: { name: true } },
} as const;

type PersonRow = { id: string; fullName: string; preferredName: string | null; photoUrl: string | null; designation: { name: string } | null; department: { name: string } | null };

function lite(p: PersonRow): PersonLite {
  return { id: p.id, name: p.fullName, photoUrl: p.photoUrl, designation: p.designation?.name ?? null, department: p.department?.name ?? null };
}

export function quickActionsFor(roles: AppRole[]): QuickAction[] {
  return QUICK_ACTIONS.filter((a) => (a.roles ? a.roles.some((r) => roles.includes(r)) : roles.includes("EMPLOYEE")));
}

// ─── Sections ──────────────────────────────────────────────────────────────

async function mySection(ctx: AppContext) {
  if (!ctx.employee) return null;
  const me = await prisma.employee.findFirst({
    where: { id: ctx.employee.id, tenantId: ctx.tenant.id },
    select: {
      id: true,
      workEmail: true,
      branch: { select: { name: true } },
      reportingManager: { select: { ...personSelect, workEmail: true, status: true } },
      dottedLineManager: { select: personSelect },
    },
  });
  if (!me) return null;
  const m = me.reportingManager;
  return {
    branch: me.branch?.name ?? null,
    manager: m && m.status !== "EXITED" ? { ...lite(m), workEmail: m.workEmail } : null,
    dottedManager: me.dottedLineManager ? lite(me.dottedLineManager) : null,
  };
}

async function teamSection(ctx: AppContext) {
  if (!ctx.employee || !ctx.roles.includes("MANAGER")) return null;
  // Supervisors open on direct reports; one with managers below them may switch to everyone below
  // (MD/HR have the company sections and a department picker on the Team page instead).
  const below = [...ctx.actor.teamIds];
  const canSwitch =
    !ctx.roles.includes("MD") && !ctx.roles.includes("HR_ADMIN") && ctx.tenant.managerScopeAllLevels && below.length > (ctx.actor.directIds?.size ?? 0);
  const [reports, allReports] = await Promise.all([
    prisma.employee.findMany({
      where: { tenantId: ctx.tenant.id, reportingManagerId: ctx.employee.id, status: { in: [...LIVE] } },
      orderBy: { fullName: "asc" },
      select: personSelect,
    }),
    canSwitch
      ? prisma.employee.findMany({
          where: { tenantId: ctx.tenant.id, id: { in: below }, status: { in: [...LIVE] } },
          orderBy: { fullName: "asc" },
          select: personSelect,
          take: 8,
        })
      : Promise.resolve([] as PersonRow[]),
  ]);
  return {
    headcount: reports.length,
    reports: reports.map(lite),
    canSwitch,
    allCount: canSwitch ? below.length : reports.length,
    allReports: allReports.map(lite),
  };
}

async function mdSection(ctx: AppContext, t: IstToday) {
  const tenantId = ctx.tenant.id;
  const [employees, departments] = await Promise.all([
    prisma.employee.findMany({
      where: { tenantId, status: { in: [...LIVE] } },
      select: { ...personSelect, status: true, departmentId: true, reportingManagerId: true, dateOfJoining: true, dateOfExit: true },
    }),
    prisma.department.findMany({
      where: { tenantId, isActive: true },
      select: { id: true, name: true, head: { select: { ...personSelect, status: true } } },
      orderBy: { name: "asc" },
    }),
  ]);
  const employed = employees.filter((e) => (EMPLOYED as readonly string[]).includes(e.status));
  const deptName = new Map(departments.map((d) => [d.id, d.name]));
  const byDeptMap = new Map<string, number>();
  for (const e of employed) {
    const k = e.departmentId ? (deptName.get(e.departmentId) ?? "Other") : "No department";
    byDeptMap.set(k, (byDeptMap.get(k) ?? 0) + 1);
  }
  const byDepartment = [...byDeptMap.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);

  const joiners = employed
    .filter((e) => e.dateOfJoining && e.dateOfJoining >= t.monthStart && e.dateOfJoining < t.nextMonthStart)
    .map((e) => ({ ...lite(e), date: e.dateOfJoining! }));
  const onNotice = employees.filter((e) => e.status === "ON_NOTICE").map((e) => ({ ...lite(e), date: e.dateOfExit }));

  // Department heads and the size of everyone below them in the reporting tree.
  const edges = employees.map((e) => ({ id: e.id, managerId: e.reportingManagerId }));
  // One row per head (a person can head several departments); the viewer's own
  // row is left out since their "team" is the whole company.
  const byHead = new Map<string, { departments: string[]; head: PersonLite; teamSize: number }>();
  for (const d of departments) {
    if (!d.head || d.head.status === "EXITED" || d.head.id === ctx.employee?.id) continue;
    const row = byHead.get(d.head.id);
    if (row) row.departments.push(d.name);
    else byHead.set(d.head.id, { departments: [d.name], head: lite(d.head), teamSize: getReportingTree(edges, d.head.id).size });
  }
  const heads = [...byHead.values()]
    .map((h) => ({ department: h.departments.join(", "), head: h.head, teamSize: h.teamSize }))
    .sort((a, b) => b.teamSize - a.teamSize);

  return { headcount: employed.length, byDepartment, joiners, onNotice, heads };
}

async function hrSection(ctx: AppContext, t: IstToday) {
  const tenantId = ctx.tenant.id;
  const [employees, mdUsers] = await Promise.all([
    prisma.employee.findMany({
      where: { tenantId, status: { not: "EXITED" } },
      select: {
        ...personSelect,
        status: true,
        reportingManagerId: true,
        biometricCode: true,
        dateOfJoining: true,
        dateOfBirth: true,
        dateOfExit: true,
        confirmationDueDate: true,
        probationStatus: true,
        user: { select: { id: true } },
      },
    }),
    prisma.userRole.findMany({ where: { tenantId, role: "MD", revokedAt: null }, select: { user: { select: { employeeId: true } } } }),
  ]);
  const mdEmployeeIds = new Set(mdUsers.map((m) => m.user.employeeId).filter(Boolean));
  const live = employees.filter((e) => (LIVE as readonly string[]).includes(e.status));

  const withoutMachineId = await prisma.employee.count({
    where: { tenantId, status: { in: [...LIVE] as never }, ...missingMachineIdWhere(new Date(new Date().toISOString().slice(0, 10))) },
  });
  const setup = {
    withoutManager: live.filter((e) => !e.reportingManagerId && !mdEmployeeIds.has(e.id)).length,
    withoutBiometric: withoutMachineId,
    withoutLogin: live.filter((e) => !e.user).length,
    drafts: employees.filter((e) => e.status === "DRAFT").length,
  };

  const in30 = addDays(t.date, 30);
  const joiners = employees
    .filter((e) => e.dateOfJoining && e.dateOfJoining >= addDays(t.date, -30) && e.dateOfJoining <= in30)
    .sort((a, b) => a.dateOfJoining!.getTime() - b.dateOfJoining!.getTime())
    .map((e) => ({ ...lite(e), date: e.dateOfJoining!, upcoming: e.dateOfJoining! > t.date, draft: e.status === "DRAFT" }));

  const confirmations = live
    .filter(
      (e) =>
        (e.probationStatus === "ON_PROBATION" || e.probationStatus === "EXTENDED") &&
        e.confirmationDueDate &&
        e.confirmationDueDate <= in30,
    )
    .sort((a, b) => a.confirmationDueDate!.getTime() - b.confirmationDueDate!.getTime())
    .map((e) => ({ ...lite(e), date: e.confirmationDueDate!, overdue: e.confirmationDueDate! < t.date }));

  const birthdays = live
    .filter((e) => e.dateOfBirth && e.dateOfBirth.getUTCMonth() === t.month)
    .sort((a, b) => a.dateOfBirth!.getUTCDate() - b.dateOfBirth!.getUTCDate())
    .map((e) => ({ ...lite(e), day: e.dateOfBirth!.getUTCDate() }));

  const anniversaries = live
    .filter((e) => e.dateOfJoining && e.dateOfJoining.getUTCMonth() === t.month && e.dateOfJoining.getUTCFullYear() < t.year)
    .sort((a, b) => a.dateOfJoining!.getUTCDate() - b.dateOfJoining!.getUTCDate())
    .map((e) => ({ ...lite(e), day: e.dateOfJoining!.getUTCDate(), years: t.year - e.dateOfJoining!.getUTCFullYear() }));

  const onNotice = live.filter((e) => e.status === "ON_NOTICE").map((e) => ({ ...lite(e), date: e.dateOfExit }));

  const employedCount = live.filter((e) => (EMPLOYED as readonly string[]).includes(e.status)).length;
  return { headcount: employedCount, setup, joiners, confirmations, birthdays, anniversaries, onNotice };
}

async function payrollSection(ctx: AppContext) {
  const tenantId = ctx.tenant.id;
  const where = { tenantId, status: { in: [...EMPLOYED] } };
  const [total, missingPan, missingUan, missingBank, missingEsic] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.count({ where: { ...where, panEnc: null } }),
    prisma.employee.count({ where: { ...where, pfApplicable: true, OR: [{ uan: null }, { uan: "" }] } }),
    prisma.employee.count({ where: { ...where, bankAccounts: { none: { isCurrent: true } } } }),
    prisma.employee.count({ where: { ...where, esiApplicable: true, OR: [{ esicIp: null }, { esicIp: "" }] } }),
  ]);
  return { total, missingPan, missingUan, missingBank, missingEsic };
}

async function auditorSection(ctx: AppContext) {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const where = { tenantId: ctx.tenant.id, createdAt: { gte: since } };
  const [recent, headcount, latest] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.employee.count({ where: { tenantId: ctx.tenant.id, status: { in: [...EMPLOYED] } } }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, action: true, entityType: true, createdAt: true, user: { select: { name: true } } },
    }),
  ]);
  return {
    recentEntries: recent,
    headcount,
    latest: latest.map((l) => ({ id: l.id, action: l.action, entityType: l.entityType, at: l.createdAt, who: l.user?.name ?? "System" })),
  };
}

// ─── Loader ────────────────────────────────────────────────────────────────

export async function getHomeData(ctx: AppContext) {
  const t = istToday();
  const r = ctx.roles;
  const [my, team, md, hr, payroll, auditor, modules] = await Promise.all([
    mySection(ctx),
    teamSection(ctx),
    r.includes("MD") ? mdSection(ctx, t) : null,
    r.includes("HR_ADMIN") ? hrSection(ctx, t) : null,
    r.includes("PAYROLL_ADMIN") ? payrollSection(ctx) : null,
    r.includes("AUDITOR") ? auditorSection(ctx) : null,
    getHomeModuleData(ctx),
  ]);
  const approvalsWaiting = can(r, "approvals.inbox") ? await countWaiting(ctx).catch(() => 0) : 0;
  return {
    today: t.date,
    quickActions: quickActionsFor(r),
    canSeeAudit: can(r, "audit.view"),
    canSeeReports: can(r, "reports.all") || can(r, "reports.team"),
    approvalsWaiting,
    my,
    team,
    md,
    hr,
    payroll,
    auditor,
    modules,
  };
}

export type HomeData = Awaited<ReturnType<typeof getHomeData>>;
