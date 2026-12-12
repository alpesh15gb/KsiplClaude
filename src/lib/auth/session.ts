// Server-only helpers to read the signed-in user inside Server Components,
// Server Actions and Route Handlers. Web uses the session cookie; the mobile
// app sends the same kind of token as `Authorization: Bearer <token>`.
import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect, forbidden } from "next/navigation";
import type { Tenant } from "@prisma/client";
import { prisma } from "@/lib/db";
import { can, canAccessPath, canAny, effectiveRoles, primaryRole, type Actor, type AppRole, type Permission } from "@/lib/rbac";
import { getSessionByToken, SESSION_TTL_DAYS, type RequestMeta } from "./service";

export const SESSION_COOKIE = "hrms_session";

export async function setSessionCookie(token: string) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_DAYS * 24 * 3600,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

export async function getRequestMeta(channel: RequestMeta["channel"] = "WEB"): Promise<RequestMeta> {
  const h = await headers();
  return {
    userAgent: h.get("user-agent") ?? undefined,
    ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? h.get("x-real-ip") ?? undefined,
    channel,
  };
}

export type AppContext = {
  sessionId: string;
  user: { id: string; name: string; email: string | null; phone: string | null; employeeId: string | null; mustChangePassword: boolean };
  roles: AppRole[]; // effective, highest first
  primaryRole: AppRole;
  actor: Actor;
  tenant: Tenant;
  employee: { id: string; fullName: string; preferredName: string | null; photoUrl: string | null; designation: string | null; code: string } | null;
};

/** Builds the context for a session token (cookie or bearer). */
export async function buildContext(token: string | null | undefined): Promise<AppContext | null> {
  const session = await getSessionByToken(token);
  if (!session) return null;
  const u = session.user;

  const [tenant, roleRows, employee] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: u.tenantId } }),
    prisma.userRole.findMany({ where: { userId: u.id, revokedAt: null } }),
    u.employeeId
      ? prisma.employee.findUnique({
          where: { id: u.employeeId },
          select: { id: true, status: true, fullName: true, preferredName: true, photoUrl: true, code: true, designation: { select: { name: true } } },
        })
      : null,
  ]);
  // A closed employment record ends app access, even on an existing session.
  if (employee?.status === "EXITED") return null;

  // Team scope from reporting lines (active employees only).
  let teamIds = new Set<string>();
  let dottedIds = new Set<string>();
  let directReportCount = 0;
  let directIds = new Set<string>();
  if (employee) {
    // Recursive query so this stays fast at thousands of employees (no full table load per request).
    const rows = await prisma.$queryRaw<{ id: string; depth: number; dotted: boolean }[]>`
      WITH RECURSIVE team AS (
        SELECT e.id, 1 AS depth FROM "Employee" e
        WHERE e."tenantId" = ${u.tenantId} AND e."reportingManagerId" = ${employee.id}
          AND e.status IN ('ACTIVE','ON_NOTICE','INVITED')
        UNION ALL
        SELECT e.id, t.depth + 1 FROM "Employee" e JOIN team t ON e."reportingManagerId" = t.id
        WHERE e."tenantId" = ${u.tenantId} AND e.status IN ('ACTIVE','ON_NOTICE','INVITED') AND t.depth < 50
      )
      SELECT id, depth, false AS dotted FROM team
      UNION ALL
      SELECT id, 1 AS depth, true AS dotted FROM "Employee"
      WHERE "tenantId" = ${u.tenantId} AND "dottedLineManagerId" = ${employee.id}
        AND status IN ('ACTIVE','ON_NOTICE','INVITED')`;
    const solid = rows.filter((r) => !r.dotted);
    directIds = new Set(solid.filter((r) => r.depth === 1).map((r) => r.id));
    directReportCount = directIds.size;
    // Data scope: everyone below when the company allows it (the UI still opens on direct reports).
    teamIds = tenant.managerScopeAllLevels ? new Set(solid.map((r) => r.id)) : new Set(directIds);
    dottedIds = new Set(rows.filter((r) => r.dotted).map((r) => r.id));
  }

  const roles = effectiveRoles({ stored: roleRows.map((r) => r.role), hasEmployee: !!employee, directReportCount });
  const hrRow = roleRows.find((r) => r.role === "HR_ADMIN");

  return {
    sessionId: session.id,
    user: { id: u.id, name: u.name, email: u.email, phone: u.phone, employeeId: u.employeeId, mustChangePassword: u.mustChangePassword },
    roles,
    primaryRole: primaryRole(roles),
    actor: { userId: u.id, roles, employeeId: u.employeeId, teamIds, directIds, dottedIds, hrCanSeeSalary: hrRow ? hrRow.canSeeSalary : undefined },
    tenant,
    employee: employee
      ? { id: employee.id, fullName: employee.fullName, preferredName: employee.preferredName, photoUrl: employee.photoUrl, code: employee.code, designation: employee.designation?.name ?? null }
      : null,
  };
}

/** Reads the token from the cookie or an `Authorization: Bearer` header. */
async function readToken(): Promise<string | null> {
  const h = await headers();
  const auth = h.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  const jar = await cookies();
  return jar.get(SESSION_COOKIE)?.value ?? null;
}

/** The signed-in user's context, or null. Cached for one request. */
export const getContext = cache(async (): Promise<AppContext | null> => buildContext(await readToken()));

/** Redirects to /login when signed out. */
export async function requireContext(): Promise<AppContext> {
  const ctx = await getContext();
  if (!ctx) redirect("/login");
  return ctx;
}

/** Signed in AND holds the permission (any of, for an array). Otherwise the 403 page. */
export async function requirePermission(permission: Permission | Permission[]): Promise<AppContext> {
  const ctx = await requireContext();
  const ok = Array.isArray(permission) ? canAny(ctx.roles, permission) : can(ctx.roles, permission);
  if (!ok) forbidden();
  return ctx;
}

/**
 * Signed in AND allowed on this path by ROUTE_PERMISSIONS (core routes plus
 * every module's `routes` in src/lib/modules). Use it at the top of a page whose
 * guard is the route rule itself, e.g. `await requireRoute("/leave")`.
 */
export async function requireRoute(pathname: string): Promise<AppContext> {
  const ctx = await requireContext();
  if (!canAccessPath(ctx.roles, pathname)) forbidden();
  return ctx;
}

export class AuthError extends Error {
  constructor(
    message: string,
    public status: 401 | 403,
  ) {
    super(message);
  }
}

/** For server actions and API handlers: throws AuthError instead of rendering. */
export async function assertPermission(permission?: Permission | Permission[]): Promise<AppContext> {
  const ctx = await getContext();
  if (!ctx) throw new AuthError("You're signed out. Sign in again and retry.", 401);
  if (permission) {
    const ok = Array.isArray(permission) ? canAny(ctx.roles, permission) : can(ctx.roles, permission);
    if (!ok) throw new AuthError("You don't have access to do this. Ask HR Admin if you need it.", 403);
  }
  return ctx;
}

/** Append-only audit entry (spec §3.12). Mask sensitive values before passing them. */
export async function audit(
  ctx: AppContext,
  action: string,
  entityType: string,
  entityId?: string | null,
  change?: { before?: unknown; after?: unknown; reason?: string },
) {
  // Outside a web request (scheduled jobs, scripts, tests) there are no headers: record it as a job.
  let meta: RequestMeta | null = null;
  let channel: "WEB" | "API" | "JOB" = "JOB";
  try {
    meta = await getRequestMeta();
    channel = (await headers()).get("authorization") ? "API" : "WEB";
  } catch {
    meta = null;
  }
  const j = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  await prisma.auditLog.create({
    data: {
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      action,
      entityType,
      entityId: entityId ?? null,
      beforeJson: j(change?.before),
      afterJson: j(change?.after),
      reason: change?.reason,
      ip: meta?.ip?.slice(0, 64),
      userAgent: meta?.userAgent?.slice(0, 300),
      channel,
    },
  });
}
