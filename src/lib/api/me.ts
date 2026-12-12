// "Who am I" payloads: the sign-in response and GET /me.
import "server-only";
import { prisma } from "@/lib/db";
import { permissionsOf } from "@/lib/rbac";
import type { AppContext } from "@/lib/auth/session";
import type { AuthUser, LoginResponse, MeResponse } from "@/shared/schemas";
import { employeeSummary, summarySelect, toPerson, toSummary, personSelect, ACTIVE_STATUSES } from "./people";
import { navHint } from "./modules";

function authUser(ctx: AppContext): AuthUser {
  const u = ctx.user;
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, mustChangePassword: u.mustChangePassword };
}

export async function loginPayload(token: string, ctx: AppContext): Promise<LoginResponse> {
  const [session, employee] = await Promise.all([
    prisma.session.findUniqueOrThrow({ where: { id: ctx.sessionId }, select: { expiresAt: true } }),
    employeeSummary(ctx.tenant.id, ctx.user.employeeId),
  ]);
  return {
    token,
    expiresAt: session.expiresAt.toISOString(),
    user: authUser(ctx),
    roles: ctx.roles,
    primaryRole: ctx.primaryRole,
    permissions: permissionsOf(ctx.roles),
    employee,
  };
}

export async function buildMe(ctx: AppContext): Promise<MeResponse> {
  const tenantId = ctx.tenant.id;
  const emp = ctx.user.employeeId
    ? await prisma.employee.findFirst({
        where: { id: ctx.user.employeeId, tenantId },
        select: {
          ...summarySelect,
          reportingManager: { select: personSelect },
          legalEntity: { select: { id: true, name: true, tradeName: true, logoUrl: true } },
          branch: {
            select: { id: true, code: true, name: true, type: true, city: true, stateCode: true, latitude: true, longitude: true, geofenceRadiusM: true },
          },
          _count: { select: { directReports: { where: { status: { in: ACTIVE_STATUSES } } } } },
        },
      })
    : null;

  // People without an employee record (e.g. an external auditor) see the default entity.
  const legalEntity =
    emp?.legalEntity ??
    (await prisma.legalEntity.findFirst({
      where: { tenantId, isActive: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      select: { id: true, name: true, tradeName: true, logoUrl: true },
    }));

  return {
    user: authUser(ctx),
    roles: ctx.roles,
    primaryRole: ctx.primaryRole,
    permissions: permissionsOf(ctx.roles),
    employee: emp ? toSummary({ ...emp, branch: emp.branch ? { id: emp.branch.id, name: emp.branch.name, code: emp.branch.code } : null }) : null,
    manager: emp?.reportingManager ? toPerson(emp.reportingManager) : null,
    directReportsCount: emp?._count.directReports ?? 0,
    teamCount: ctx.actor.teamIds.size,
    tenant: { id: ctx.tenant.id, name: ctx.tenant.name, timezone: ctx.tenant.timezone, managerScopeAllLevels: ctx.tenant.managerScopeAllLevels },
    legalEntity: legalEntity ?? null,
    branch: emp?.branch ?? null,
    nav: navHint(ctx.roles, ctx.primaryRole),
  };
}
