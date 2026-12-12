// Roles & access (spec §3.1, §3.11, §3.12): users, stored roles, logins and
// access grants. Plain async functions `(ctx, input)` so the web actions and
// the JSON API share the same permission checks, tenant scoping and audit.
import "server-only";
import { randomInt } from "node:crypto";
import { z } from "zod";
import type { GrantAction, RoleKey, ScopeType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { can, canGrantRole, canRevokeRole, ROLE_LABEL, type AppRole } from "@/lib/rbac";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { revokeAllSessions } from "@/lib/auth/service";
import { normalizeEmail, normalizePhone } from "@/lib/auth/identifier";
import { GRANT_ACTION_LABEL, GRANT_ACTIONS, GRANTABLE_ROLES, scopeInWords } from "./access-shared";

/** A message that is safe to show the person who tried the action. */
export class AccessError extends Error {}

const LIVE_STATUSES = ["ACTIVE", "ON_NOTICE", "INVITED"] as const;

function assertManage(ctx: AppContext) {
  if (!can(ctx.roles, "access.manage")) throw new AccessError("You don't have access to manage roles. Ask the MD if you need it.");
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name;
}

// ─── Reading ───────────────────────────────────────────────────────────────

export type UserStatus = "active" | "locked" | "disabled";

export type AccessUserRow = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  isSelf: boolean;
  employee: { id: string; fullName: string; code: string; designation: string | null; status: string } | null;
  roles: { id: string; role: RoleKey; label: string; scopeType: ScopeType; scopeText: string; canSeeSalary: boolean; grantedAt: Date; canRevoke: boolean }[];
  derived: ("MANAGER" | "EMPLOYEE")[];
  directReports: number;
  lastSignIn: Date | null;
  status: UserStatus;
  /** Can the actor reset password / switch off / sign out this user? */
  canManageAccount: boolean;
};

type ScopeNames = { branches: Map<string, string>; departments: Map<string, string>; employees: Map<string, string> };

async function loadScopeNames(tenantId: string, rows: { scopeType: ScopeType; scopeIds: string[] }[]): Promise<ScopeNames> {
  const ids = (t: ScopeType) => [...new Set(rows.filter((r) => r.scopeType === t).flatMap((r) => r.scopeIds))];
  const [b, d, e] = await Promise.all([
    ids("BRANCH").length ? prisma.branch.findMany({ where: { tenantId, id: { in: ids("BRANCH") } }, select: { id: true, name: true } }) : [],
    ids("DEPARTMENT").length ? prisma.department.findMany({ where: { tenantId, id: { in: ids("DEPARTMENT") } }, select: { id: true, name: true } }) : [],
    ids("EMPLOYEES").length ? prisma.employee.findMany({ where: { tenantId, id: { in: ids("EMPLOYEES") } }, select: { id: true, fullName: true } }) : [],
  ]);
  return {
    branches: new Map(b.map((x) => [x.id, x.name])),
    departments: new Map(d.map((x) => [x.id, x.name])),
    employees: new Map(e.map((x) => [x.id, x.fullName])),
  };
}

function scopeText(names: ScopeNames, scopeType: ScopeType, scopeIds: string[]): string {
  const map = scopeType === "BRANCH" ? names.branches : scopeType === "DEPARTMENT" ? names.departments : names.employees;
  const list = scopeIds.map((id) => map.get(id)).filter((x): x is string => !!x);
  return scopeInWords(scopeType, list);
}

async function activeMdCount(tenantId: string) {
  return prisma.userRole.count({ where: { tenantId, role: "MD", revokedAt: null, user: { isActive: true } } });
}

/** HR Admin can't touch the login of an MD or another HR Admin; only an MD can. */
function canManageAccountOf(ctx: AppContext, target: { id: string; storedRoles: RoleKey[] }) {
  if (!can(ctx.roles, "access.manage")) return false;
  if (target.id === ctx.user.id) return true;
  if (target.storedRoles.some((r) => r === "MD" || r === "HR_ADMIN")) return ctx.roles.includes("MD");
  return true;
}

export async function listAccessUsers(ctx: AppContext, input: { q?: string; role?: string } = {}): Promise<AccessUserRow[]> {
  assertManage(ctx);
  const tenantId = ctx.tenant.id;
  const users = await prisma.user.findMany({
    where: { tenantId },
    orderBy: { name: "asc" },
    select: {
      id: true, name: true, email: true, phone: true, isActive: true, lockedUntil: true, lastLoginAt: true,
      roles: { where: { revokedAt: null }, orderBy: { grantedAt: "asc" } },
      sessions: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      employee: {
        select: {
          id: true, fullName: true, code: true, status: true, designation: { select: { name: true } },
          _count: { select: { directReports: { where: { status: { in: [...LIVE_STATUSES] } } } } },
        },
      },
    },
  });
  const mdCount = users.filter((u) => u.isActive && u.roles.some((r) => r.role === "MD")).length;
  const names = await loadScopeNames(tenantId, users.flatMap((u) => u.roles));
  const now = new Date();

  let rows: AccessUserRow[] = users.map((u) => {
    const directReports = u.employee?._count.directReports ?? 0;
    const derived: AccessUserRow["derived"] = [];
    if (directReports > 0) derived.push("MANAGER");
    if (u.employee) derived.push("EMPLOYEE");
    const storedRoles = u.roles.map((r) => r.role);
    return {
      id: u.id,
      name: u.employee?.fullName ?? u.name,
      email: u.email,
      phone: u.phone,
      isSelf: u.id === ctx.user.id,
      employee: u.employee
        ? { id: u.employee.id, fullName: u.employee.fullName, code: u.employee.code, designation: u.employee.designation?.name ?? null, status: u.employee.status }
        : null,
      roles: u.roles.map((r) => ({
        id: r.id,
        role: r.role,
        label: ROLE_LABEL[r.role],
        scopeType: r.scopeType,
        scopeText: scopeText(names, r.scopeType, r.scopeIds),
        canSeeSalary: r.canSeeSalary,
        grantedAt: r.grantedAt,
        canRevoke: canRevokeRole(ctx.roles, r.role, mdCount),
      })),
      derived,
      directReports,
      lastSignIn: u.sessions[0]?.createdAt ?? u.lastLoginAt ?? null,
      status: !u.isActive ? "disabled" : u.lockedUntil && u.lockedUntil > now ? "locked" : "active",
      canManageAccount: canManageAccountOf(ctx, { id: u.id, storedRoles }),
    };
  });

  const q = input.q?.trim().toLowerCase();
  if (q) {
    const digits = q.replace(/[^0-9]/g, "");
    rows = rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.email?.includes(q) ||
        (digits.length >= 3 && r.phone?.includes(digits)) ||
        r.employee?.code.toLowerCase().includes(q),
    );
  }
  const role = input.role;
  if (role && role !== "ALL") {
    rows = rows.filter((r) => {
      if (role === "NONE") return r.roles.length === 0;
      if (role === "MANAGER" || role === "EMPLOYEE") return r.derived.includes(role);
      return r.roles.some((x) => x.role === role);
    });
  }
  return rows;
}

export type NoLoginEmployee = { id: string; fullName: string; code: string; designation: string | null; workEmail: string | null; mobile: string | null; status: string };

export async function listEmployeesWithoutLogin(ctx: AppContext): Promise<NoLoginEmployee[]> {
  assertManage(ctx);
  const rows = await prisma.employee.findMany({
    where: { tenantId: ctx.tenant.id, status: { not: "EXITED" }, user: { is: null } },
    orderBy: { fullName: "asc" },
    select: { id: true, fullName: true, code: true, workEmail: true, mobile: true, status: true, designation: { select: { name: true } } },
  });
  return rows.map((r) => ({ ...r, designation: r.designation?.name ?? null }));
}

export type AccessOptions = {
  branches: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  employees: { id: string; name: string; code: string }[];
  users: { id: string; name: string }[];
};

export async function getAccessOptions(ctx: AppContext): Promise<AccessOptions> {
  assertManage(ctx);
  const tenantId = ctx.tenant.id;
  const [branches, departments, employees, users] = await Promise.all([
    prisma.branch.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.department.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.employee.findMany({
      where: { tenantId, status: { in: [...LIVE_STATUSES] } },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, code: true },
    }),
    prisma.user.findMany({ where: { tenantId, isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return { branches, departments, employees: employees.map((e) => ({ id: e.id, name: e.fullName, code: e.code })), users };
}

// ─── Scope validation ──────────────────────────────────────────────────────

const scopeSchema = z.object({
  scopeType: z.enum(["COMPANY", "BRANCH", "DEPARTMENT", "EMPLOYEES"]),
  scopeIds: z.array(z.string().min(1)).max(500).default([]),
});

async function validateScope(tenantId: string, scopeType: ScopeType, scopeIds: string[]): Promise<string[]> {
  if (scopeType === "COMPANY") return [];
  const ids = [...new Set(scopeIds)];
  if (ids.length === 0) {
    throw new AccessError(
      scopeType === "BRANCH" ? "Pick at least one branch." : scopeType === "DEPARTMENT" ? "Pick at least one department." : "Pick at least one employee.",
    );
  }
  const found =
    scopeType === "BRANCH"
      ? await prisma.branch.count({ where: { tenantId, id: { in: ids } } })
      : scopeType === "DEPARTMENT"
        ? await prisma.department.count({ where: { tenantId, id: { in: ids } } })
        : await prisma.employee.count({ where: { tenantId, id: { in: ids } } });
  if (found !== ids.length) throw new AccessError("Some of the picked items no longer exist. Refresh the page and pick again.");
  return ids;
}

async function findTenantUser(ctx: AppContext, userId: string) {
  const user = await prisma.user.findFirst({
    where: { id: userId, tenantId: ctx.tenant.id },
    include: { roles: { where: { revokedAt: null } } },
  });
  if (!user) throw new AccessError("We couldn't find that person. Refresh the page and try again.");
  return user;
}

// ─── Roles ─────────────────────────────────────────────────────────────────

const grantRoleSchema = scopeSchema.extend({
  userId: z.string().min(1),
  role: z.enum(GRANTABLE_ROLES as [RoleKey, ...RoleKey[]]),
  canSeeSalary: z.boolean().default(true),
});
export type GrantRoleInput = z.input<typeof grantRoleSchema>;

export async function grantRole(ctx: AppContext, raw: GrantRoleInput) {
  assertManage(ctx);
  const input = grantRoleSchema.parse(raw);
  if (!canGrantRole(ctx.roles, input.role)) {
    throw new AccessError(`Only the MD can give the ${ROLE_LABEL[input.role]} role.`);
  }
  const user = await findTenantUser(ctx, input.userId);
  if (!user.isActive) throw new AccessError(`${user.name}'s login is switched off. Switch it on before giving a role.`);

  // MD and Auditor always cover the whole company.
  const scopeType: ScopeType = input.role === "MD" || input.role === "AUDITOR" ? "COMPANY" : input.scopeType;
  const scopeIds = await validateScope(ctx.tenant.id, scopeType, input.scopeIds);
  const canSeeSalary = input.role === "HR_ADMIN" ? input.canSeeSalary : true;

  const existing = user.roles.find((r) => r.role === input.role);
  if (existing) {
    const before = { scopeType: existing.scopeType, scopeIds: existing.scopeIds, canSeeSalary: existing.canSeeSalary };
    const after = { scopeType, scopeIds, canSeeSalary };
    const updated = await prisma.userRole.update({ where: { id: existing.id }, data: after });
    await audit(ctx, "role.update", "UserRole", updated.id, {
      before: { user: user.name, role: input.role, ...before },
      after: { user: user.name, role: input.role, ...after },
    });
    return { id: updated.id, updated: true };
  }

  const created = await prisma.userRole.create({
    data: { tenantId: ctx.tenant.id, userId: user.id, role: input.role, scopeType, scopeIds, canSeeSalary, grantedById: ctx.user.id },
  });
  await audit(ctx, "role.grant", "UserRole", created.id, {
    after: { user: user.name, userId: user.id, role: input.role, scopeType, scopeIds, canSeeSalary },
  });
  return { id: created.id, updated: false };
}

export async function revokeRole(ctx: AppContext, input: { userRoleId: string; reason?: string }) {
  assertManage(ctx);
  const row = await prisma.userRole.findFirst({
    where: { id: input.userRoleId, tenantId: ctx.tenant.id, revokedAt: null },
    include: { user: { select: { id: true, name: true } } },
  });
  if (!row) throw new AccessError("That role was already removed. Refresh the page.");
  const mdCount = await activeMdCount(ctx.tenant.id);
  if (!canRevokeRole(ctx.roles, row.role, mdCount)) {
    if (row.role === "MD" && mdCount <= 1) throw new AccessError("You can't remove the last MD. Make someone else MD first.");
    throw new AccessError(`Only the MD can remove the ${ROLE_LABEL[row.role]} role.`);
  }
  await prisma.userRole.update({ where: { id: row.id }, data: { revokedAt: new Date() } });
  await audit(ctx, "role.revoke", "UserRole", row.id, {
    before: { user: row.user.name, userId: row.user.id, role: row.role, scopeType: row.scopeType, scopeIds: row.scopeIds },
    after: { revoked: true },
    reason: input.reason?.trim() || undefined,
  });
  return { ok: true };
}

/** The HR Admin "Can see salary and bank details" switch (spec §3.5). */
export async function setCanSeeSalary(ctx: AppContext, input: { userRoleId: string; value: boolean }) {
  assertManage(ctx);
  if (!canGrantRole(ctx.roles, "HR_ADMIN")) throw new AccessError("Only the MD can change what an HR Admin can see.");
  const row = await prisma.userRole.findFirst({
    where: { id: input.userRoleId, tenantId: ctx.tenant.id, revokedAt: null, role: "HR_ADMIN" },
    include: { user: { select: { name: true } } },
  });
  if (!row) throw new AccessError("That HR Admin role no longer exists. Refresh the page.");
  if (row.canSeeSalary === input.value) return { ok: true };
  await prisma.userRole.update({ where: { id: row.id }, data: { canSeeSalary: input.value } });
  await audit(ctx, "role.salary_access", "UserRole", row.id, {
    before: { user: row.user.name, canSeeSalary: row.canSeeSalary },
    after: { user: row.user.name, canSeeSalary: input.value },
  });
  return { ok: true };
}

// ─── Logins ────────────────────────────────────────────────────────────────

const TEMP_LETTERS = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ";
const TEMP_DIGITS = "23456789";

/** Easy-to-read temporary password like "Rkmt-48Qa-pz": letters + digits, no 0/O/1/l. */
export function generateTempPassword(): string {
  const l = () => TEMP_LETTERS[randomInt(TEMP_LETTERS.length)];
  const dg = () => TEMP_DIGITS[randomInt(TEMP_DIGITS.length)];
  return `${l().toUpperCase()}${l()}${l()}${l()}-${dg()}${dg()}${l()}${l()}-${dg()}${l()}`;
}

function checkChosenPassword(pw: string | undefined): string {
  if (!pw) return generateTempPassword();
  const problem = passwordProblem(pw);
  if (problem) throw new AccessError(problem);
  return pw;
}

async function manageableUser(ctx: AppContext, userId: string) {
  assertManage(ctx);
  const user = await findTenantUser(ctx, userId);
  if (!canManageAccountOf(ctx, { id: user.id, storedRoles: user.roles.map((r) => r.role) })) {
    throw new AccessError("Only the MD can change the login of an MD or HR Admin.");
  }
  return user;
}

const giveAccessSchema = z.object({
  employeeId: z.string().min(1),
  email: z.string().optional(),
  phone: z.string().optional(),
  password: z.string().optional(),
});
export type GiveAccessInput = z.input<typeof giveAccessSchema>;

/** Creates a login for an employee. Returns the temporary password ONCE; only its hash is stored. */
export async function giveAppAccess(ctx: AppContext, raw: GiveAccessInput) {
  assertManage(ctx);
  const input = giveAccessSchema.parse(raw);
  const emp = await prisma.employee.findFirst({
    where: { id: input.employeeId, tenantId: ctx.tenant.id },
    include: { user: { select: { id: true } } },
  });
  if (!emp) throw new AccessError("We couldn't find that employee. Refresh the page and try again.");
  if (emp.user) throw new AccessError(`${emp.fullName} already has a login.`);
  if (emp.status === "EXITED") throw new AccessError(`${emp.fullName} has left the company, so they can't get app access.`);

  const emailRaw = (input.email ?? emp.workEmail ?? "").trim();
  const phoneRaw = (input.phone ?? emp.mobile ?? "").trim();
  const email = emailRaw ? normalizeEmail(emailRaw) : null;
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (emailRaw && !email) throw new AccessError("Enter a valid email address.");
  if (phoneRaw && !phone) throw new AccessError("Enter a valid 10-digit mobile number.");
  if (!email && !phone) throw new AccessError("Add a work email or mobile number so they have something to sign in with.");

  const clash = await prisma.user.findFirst({
    where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] },
    select: { email: true, phone: true },
  });
  if (clash) {
    throw new AccessError(
      email && clash.email === email ? "Another login already uses this email. Use a different one." : "Another login already uses this mobile number. Use a different one.",
    );
  }

  const tempPassword = checkChosenPassword(input.password?.trim() || undefined);
  const user = await prisma.user.create({
    data: {
      tenantId: ctx.tenant.id,
      name: emp.fullName,
      email,
      phone,
      passwordHash: await hashPassword(tempPassword),
      mustChangePassword: true,
      employeeId: emp.id,
    },
  });
  await audit(ctx, "user.create", "User", user.id, {
    after: { name: user.name, employeeId: emp.id, email, phone: phone ? `••••••${phone.slice(-4)}` : null, mustChangePassword: true },
  });
  return { userId: user.id, name: emp.fullName, firstName: emp.preferredName ?? firstName(emp.fullName), tempPassword, email, phone };
}

export async function resetPassword(ctx: AppContext, input: { userId: string; password?: string }) {
  const user = await manageableUser(ctx, input.userId);
  const tempPassword = checkChosenPassword(input.password?.trim() || undefined);
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(tempPassword), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null },
  });
  await revokeAllSessions(user.id);
  await audit(ctx, "user.password_reset", "User", user.id, { after: { name: user.name, mustChangePassword: true, sessionsEnded: true } });
  return { name: user.name, firstName: firstName(user.name), tempPassword };
}

export async function setUserActive(ctx: AppContext, input: { userId: string; active: boolean }) {
  const user = await manageableUser(ctx, input.userId);
  if (user.isActive === input.active) return { ok: true };
  if (!input.active) {
    if (user.id === ctx.user.id) throw new AccessError("You can't switch off your own login.");
    if (user.roles.some((r) => r.role === "MD") && (await activeMdCount(ctx.tenant.id)) <= 1) {
      throw new AccessError("You can't switch off the last MD's login. Make someone else MD first.");
    }
  }
  await prisma.user.update({ where: { id: user.id }, data: { isActive: input.active } });
  if (!input.active) await revokeAllSessions(user.id);
  await audit(ctx, input.active ? "user.enable" : "user.disable", "User", user.id, {
    before: { name: user.name, isActive: user.isActive },
    after: { name: user.name, isActive: input.active },
  });
  return { ok: true };
}

export async function unlockUser(ctx: AppContext, input: { userId: string }) {
  const user = await manageableUser(ctx, input.userId);
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
  await audit(ctx, "user.unlock", "User", user.id, {
    before: { name: user.name, failedLoginCount: user.failedLoginCount, lockedUntil: user.lockedUntil },
    after: { name: user.name, failedLoginCount: 0, lockedUntil: null },
  });
  return { ok: true };
}

export async function signOutEverywhere(ctx: AppContext, input: { userId: string }) {
  const user = await manageableUser(ctx, input.userId);
  const active = await prisma.session.count({ where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } } });
  await revokeAllSessions(user.id);
  await audit(ctx, "user.sessions_revoked", "User", user.id, { after: { name: user.name, sessionsEnded: active } });
  return { ended: active };
}

// ─── Access grants ─────────────────────────────────────────────────────────

export type GrantRow = {
  id: string;
  granteeUserId: string;
  granteeName: string;
  action: GrantAction;
  actionText: string;
  scopeType: ScopeType;
  scopeText: string;
  validFrom: Date;
  validTo: Date | null;
  expired: boolean;
  sentence: string;
  createdAt: Date;
};

export async function listGrants(ctx: AppContext): Promise<GrantRow[]> {
  assertManage(ctx);
  const rows = await prisma.accessGrant.findMany({
    where: { tenantId: ctx.tenant.id, revokedAt: null },
    orderBy: { createdAt: "desc" },
    include: { grantee: { select: { name: true, employee: { select: { fullName: true, preferredName: true } } } } },
  });
  const names = await loadScopeNames(ctx.tenant.id, rows);
  const today = todayIstDate();
  return rows.map((g) => {
    const granteeName = g.grantee.employee?.fullName ?? g.grantee.name;
    const scope = scopeText(names, g.scopeType, g.scopeIds);
    const actionText = GRANT_ACTION_LABEL[g.action];
    const short = g.grantee.employee?.preferredName ?? firstName(granteeName);
    return {
      id: g.id,
      granteeUserId: g.granteeUserId,
      granteeName,
      action: g.action,
      actionText,
      scopeType: g.scopeType,
      scopeText: scope,
      validFrom: g.validFrom,
      validTo: g.validTo,
      expired: !!g.validTo && g.validTo < today,
      sentence: `${short} can ${actionText} for ${scope}`,
      createdAt: g.createdAt,
    };
  });
}

/** Today's calendar date in IST, as a UTC-midnight Date (matches @db.Date columns). */
function todayIstDate(): Date {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}

const createGrantSchema = scopeSchema.extend({
  granteeUserId: z.string().min(1),
  action: z.enum(GRANT_ACTIONS as [GrantAction, ...GrantAction[]]),
  validTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("")),
});
export type CreateGrantInput = z.input<typeof createGrantSchema>;

export async function createGrant(ctx: AppContext, raw: CreateGrantInput) {
  assertManage(ctx);
  const input = createGrantSchema.parse(raw);
  const grantee = await findTenantUser(ctx, input.granteeUserId);
  if (!grantee.isActive) throw new AccessError(`${grantee.name}'s login is switched off.`);
  const scopeIds = await validateScope(ctx.tenant.id, input.scopeType, input.scopeIds);
  let validTo: Date | null = null;
  if (input.validTo) {
    validTo = new Date(`${input.validTo}T00:00:00.000Z`);
    if (Number.isNaN(validTo.getTime())) throw new AccessError("Enter a valid end date.");
    if (validTo < todayIstDate()) throw new AccessError("The end date is in the past. Pick today or a later date.");
  }
  const dup = await prisma.accessGrant.findFirst({
    where: { tenantId: ctx.tenant.id, granteeUserId: grantee.id, action: input.action, scopeType: input.scopeType, revokedAt: null },
  });
  if (dup && [...dup.scopeIds].sort().join() === [...scopeIds].sort().join()) {
    throw new AccessError(`${grantee.name} already has this access.`);
  }
  const g = await prisma.accessGrant.create({
    data: {
      tenantId: ctx.tenant.id,
      granteeUserId: grantee.id,
      action: input.action,
      scopeType: input.scopeType,
      scopeIds,
      validTo,
      createdById: ctx.user.id,
    },
  });
  await audit(ctx, "access_grant.create", "AccessGrant", g.id, {
    after: { grantee: grantee.name, granteeUserId: grantee.id, action: input.action, scopeType: input.scopeType, scopeIds, validTo: input.validTo || null },
  });
  return { id: g.id };
}

export async function revokeGrant(ctx: AppContext, input: { grantId: string }) {
  assertManage(ctx);
  const g = await prisma.accessGrant.findFirst({
    where: { id: input.grantId, tenantId: ctx.tenant.id, revokedAt: null },
    include: { grantee: { select: { name: true } } },
  });
  if (!g) throw new AccessError("That access was already removed. Refresh the page.");
  await prisma.accessGrant.update({ where: { id: g.id }, data: { revokedAt: new Date() } });
  await audit(ctx, "access_grant.revoke", "AccessGrant", g.id, {
    before: { grantee: g.grantee.name, action: g.action, scopeType: g.scopeType, scopeIds: g.scopeIds, validTo: g.validTo },
    after: { revoked: true },
  });
  return { ok: true };
}

export type { AppRole };
