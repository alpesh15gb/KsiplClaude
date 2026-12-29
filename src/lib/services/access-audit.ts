// Audit log viewer (spec §3.12). Read-only: there is deliberately no update or
// delete function here, and the AuditLog table is append-only.
import "server-only";
import type { Channel, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { AccessError } from "./access";
import { formatDateTimeIst } from "./access-shared";

export { formatDateTimeIst };

export const AUDIT_PAGE_SIZE = 30;

// Known action keys in plain words. Unknown keys fall back to the key itself.
const ACTION_TEXT: Record<string, string> = {
  "auth.login.success": "Signed in",
  "auth.login.failed": "Sign-in failed",
  "auth.logout": "Signed out",
  "auth.otp.request": "Asked for a sign-in code",
  "auth.password.change": "Changed their password",
  "role.grant": "Gave a role",
  "role.update": "Changed a role's scope",
  "role.revoke": "Removed a role",
  "role.salary_access": "Changed “Can see salary” for an HR Admin",
  "access_grant.create": "Gave extra access",
  "access_grant.revoke": "Removed extra access",
  "user.create": "Gave app access",
  "user.enable": "Switched a login on",
  "user.disable": "Switched a login off",
  "user.unlock": "Unlocked a login",
  "user.password_reset": "Reset a password",
  "user.sessions_revoked": "Signed someone out of all devices",
  "employee.create": "Added an employee",
  "employee.update": "Edited an employee",
  "employee.activate": "Activated an employee",
  "employee.deactivate": "Deactivated an employee",
  "employee.exit": "Recorded an exit",
  "employee.reveal": "Revealed a masked field",
  "employee.sensitive.reveal": "Revealed a masked field",
  "employee.export": "Exported employees",
  "hierarchy.change": "Changed a reporting line",
  "hierarchy.bulk_change": "Changed reporting lines in bulk",
  "hierarchy.import": "Imported reporting lines",
  "hierarchy.undo": "Undid a reporting line change",
  "reporting_line.change": "Changed a reporting line",
  "reporting_line.cancel": "Cancelled a scheduled reporting line change",
  "department.create": "Added a department",
  "department.update": "Edited a department",
  "department.delete": "Deleted a department",
  "designation.create": "Added a designation",
  "designation.update": "Edited a designation",
  "designation.delete": "Deleted a designation",
  "branch.create": "Added a branch",
  "branch.update": "Edited a branch",
  "branch.delete": "Deleted a branch",
  "legal_entity.create": "Added a legal entity",
  "legal_entity.update": "Edited a legal entity",
  "tenant.update": "Changed company settings",
  "settings.update": "Changed company settings",
};

const VERB_TEXT: Record<string, string> = {
  create: "Added",
  update: "Edited",
  delete: "Deleted",
  archive: "Archived",
  restore: "Restored",
  activate: "Activated",
  deactivate: "Deactivated",
  approve: "Approved",
  reject: "Rejected",
};

/** "employee.update" -> "Edited an employee"; unknown keys stay as they are. */
export function actionText(action: string): string {
  if (ACTION_TEXT[action]) return ACTION_TEXT[action];
  const [noun, verb, ...rest] = action.split(".");
  if (rest.length === 0 && verb && VERB_TEXT[verb] && noun) {
    const n = noun.replace(/_/g, " ");
    return `${VERB_TEXT[verb]} ${/^[aeiou]/i.test(n) ? "an" : "a"} ${n}`;
  }
  return action;
}

/** IST calendar date "YYYY-MM-DD" -> the UTC instant that day starts in IST. */
function istDayStart(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) - 5.5 * 3600_000);
}

export type AuditFilters = {
  actor?: string;
  action?: string; // prefix, e.g. "employee."
  entityType?: string;
  from?: string;
  to?: string;
  channel?: string;
  entityId?: string;
  page?: number;
};

export type AuditChange = { key: string; before: unknown; after: unknown };

export type AuditRow = {
  id: string;
  when: string;
  createdAt: Date;
  actorName: string;
  action: string;
  actionText: string;
  entityType: string | null;
  entityId: string | null;
  entityLabel: string | null;
  entityHref: string | null;
  channel: Channel;
  ip: string | null;
  reason: string | null;
  changes: AuditChange[];
};

/** Keys whose value differs between before and after (all keys when only one side exists). */
export function changedKeys(before: unknown, after: unknown): AuditChange[] {
  const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const b = obj(before);
  const a = obj(after);
  if (!b && !a) {
    if (before === undefined && after === undefined) return [];
    if (before === null && after === null) return [];
    return [{ key: "value", before: before ?? null, after: after ?? null }];
  }
  const keys = [...new Set([...Object.keys(b ?? {}), ...Object.keys(a ?? {})])];
  return keys
    .filter((k) => JSON.stringify(b?.[k]) !== JSON.stringify(a?.[k]))
    .map((k) => ({ key: k, before: b ? (b[k] ?? null) : undefined, after: a ? (a[k] ?? null) : undefined }));
}

function assertView(ctx: AppContext) {
  if (!can(ctx.roles, "audit.view")) throw new AccessError("You don't have access to the audit log.");
}

export async function listAuditLogs(ctx: AppContext, f: AuditFilters) {
  assertView(ctx);
  const tenantId = ctx.tenant.id;
  const where: Prisma.AuditLogWhereInput = { tenantId };
  if (f.actor) where.userId = f.actor;
  if (f.action) where.action = { startsWith: f.action.trim() };
  if (f.entityType) where.entityType = f.entityType;
  if (f.entityId?.trim()) where.entityId = f.entityId.trim();
  if (f.channel === "WEB" || f.channel === "API" || f.channel === "JOB") where.channel = f.channel;
  const from = f.from ? istDayStart(f.from) : null;
  const toStart = f.to ? istDayStart(f.to) : null;
  if (from || toStart) {
    where.createdAt = {
      ...(from ? { gte: from } : {}),
      ...(toStart ? { lt: new Date(toStart.getTime() + 24 * 3600_000) } : {}),
    };
  }
  const page = Math.max(1, Math.floor(f.page ?? 1));
  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * AUDIT_PAGE_SIZE,
      take: AUDIT_PAGE_SIZE,
      include: { user: { select: { name: true } } },
    }),
  ]);

  // Resolve readable names for the entities on this page (tenant-scoped).
  const idsOf = (t: string) => [...new Set(logs.filter((l) => l.entityType === t && l.entityId).map((l) => l.entityId!))];
  const [emps, users, roles, grants] = await Promise.all([
    idsOf("Employee").length ? prisma.employee.findMany({ where: { tenantId, id: { in: idsOf("Employee") } }, select: { id: true, fullName: true, code: true } }) : [],
    idsOf("User").length ? prisma.user.findMany({ where: { tenantId, id: { in: idsOf("User") } }, select: { id: true, name: true, employeeId: true } }) : [],
    idsOf("UserRole").length
      ? prisma.userRole.findMany({ where: { tenantId, id: { in: idsOf("UserRole") } }, select: { id: true, role: true, user: { select: { name: true } } } })
      : [],
    idsOf("AccessGrant").length
      ? prisma.accessGrant.findMany({ where: { tenantId, id: { in: idsOf("AccessGrant") } }, select: { id: true, grantee: { select: { name: true } } } })
      : [],
  ]);
  const empMap = new Map(emps.map((e) => [e.id, e]));
  const userMap = new Map(users.map((u) => [u.id, u]));
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  const grantMap = new Map(grants.map((g) => [g.id, g]));

  // Links to Roles & access only for people who can open it (the auditor reads the log but not that page).
  const canOpenAccess = can(ctx.roles, "access.manage");
  const rows: AuditRow[] = logs.map((l) => {
    let entityLabel: string | null = l.entityType ? `${l.entityType}${l.entityId ? ` ${l.entityId.slice(-6)}` : ""}` : null;
    let entityHref: string | null = null;
    if (l.entityType === "Employee" && l.entityId) {
      const e = empMap.get(l.entityId);
      if (e) {
        entityLabel = `${e.fullName} (${e.code})`;
        entityHref = `/people/${l.entityId}`;
      }
    } else if (l.entityType === "User" && l.entityId) {
      const u = userMap.get(l.entityId);
      if (u) {
        entityLabel = `${u.name} (login)`;
        entityHref = u.employeeId ? `/people/${u.employeeId}` : "/access";
      }
    } else if (l.entityType === "UserRole" && l.entityId) {
      const r = roleMap.get(l.entityId);
      if (r) entityLabel = `${r.user.name}'s role`;
      entityHref = "/access";
    } else if (l.entityType === "AccessGrant" && l.entityId) {
      const g = grantMap.get(l.entityId);
      if (g) entityLabel = `${g.grantee.name}'s access`;
      entityHref = "/access?tab=grants";
    }
    return {
      id: l.id,
      when: formatDateTimeIst(l.createdAt),
      createdAt: l.createdAt,
      actorName: l.user?.name ?? "System",
      action: l.action,
      actionText: actionText(l.action),
      entityType: l.entityType,
      entityId: l.entityId,
      entityLabel,
      entityHref: entityHref?.startsWith("/access") && !canOpenAccess ? null : entityHref,
      channel: l.channel,
      ip: l.ip,
      reason: l.reason,
      changes: changedKeys(l.beforeJson ?? undefined, l.afterJson ?? undefined),
    };
  });

  return { rows, total, page, pageSize: AUDIT_PAGE_SIZE, pages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)) };
}

/** Choices for the filter bar, from what this tenant's log actually holds. */
export async function getAuditFilterOptions(ctx: AppContext) {
  assertView(ctx);
  const tenantId = ctx.tenant.id;
  const [actions, entityTypes, actorIds] = await Promise.all([
    prisma.auditLog.groupBy({ by: ["action"], where: { tenantId } }),
    prisma.auditLog.groupBy({ by: ["entityType"], where: { tenantId, entityType: { not: null } } }),
    prisma.auditLog.groupBy({ by: ["userId"], where: { tenantId, userId: { not: null } } }),
  ]);
  const actors = await prisma.user.findMany({
    where: { tenantId, id: { in: actorIds.map((a) => a.userId!).filter(Boolean) } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const prefixes = [...new Set(actions.map((a) => a.action.split(".")[0]))].sort();
  return {
    actors,
    actionPrefixes: prefixes.map((p) => ({ value: `${p}.`, label: MODULE_TEXT[p] ?? p })),
    entityTypes: entityTypes.map((e) => e.entityType!).sort(),
  };
}

const MODULE_TEXT: Record<string, string> = {
  auth: "Sign-in",
  role: "Roles",
  access_grant: "Access grants",
  user: "Logins",
  employee: "Employees",
  hierarchy: "Hierarchy",
  reporting_line: "Reporting lines",
  department: "Departments",
  designation: "Designations",
  branch: "Branches",
  legal_entity: "Legal entities",
  tenant: "Company settings",
  settings: "Company settings",
};
