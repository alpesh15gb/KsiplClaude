// Login email, password and role set from the employee master.
import { beforeEach, describe, expect, it } from "vitest";
import type { User } from "@prisma/client";
import { createSession, loginWithPassword } from "@/lib/auth/service";
import { buildContext, type AppContext } from "@/lib/auth/session";
import { checkNewEmployeeLogin, getEmployeeLogin, saveEmployeeLogin, AccessError } from "@/lib/services/access";
import { createEmployee, createTenant, createUser, prisma, resetDb, TEST_PASSWORD, type TestTenant } from "./helpers/db";

async function contextFor(user: User): Promise<AppContext> {
  const { token } = await createSession(user, { channel: "API" });
  const c = await buildContext(token);
  if (!c) throw new Error("no context");
  return c;
}

async function rolesOf(userId: string) {
  const rows = await prisma.userRole.findMany({ where: { userId, revokedAt: null }, select: { role: true } });
  return rows.map((r) => r.role).sort();
}

let t: TestTenant;
let md: User;
let hr: User;
let mdCtx: AppContext;
let hrCtx: AppContext;

beforeEach(async () => {
  await resetDb();
  t = await createTenant();
  md = await createUser(t, { name: "Meera MD", roles: ["MD"], withEmployee: true });
  hr = await createUser(t, { name: "Harish HR", roles: ["HR_ADMIN"], withEmployee: true });
  mdCtx = await contextFor(md);
  hrCtx = await contextFor(hr);
});

describe("creating a login from the employee master", () => {
  it("creates the login with the admin's password, and they can sign in with it", async () => {
    const emp = await createEmployee(t, { fullName: "Ravi Site", mobile: "9876500001" });
    const r = await saveEmployeeLogin(hrCtx, emp.id, { email: "Ravi@Example.test", password: "Site2026a", role: "EMPLOYEE", mustChangePassword: false });
    expect(r.message).toMatch(/Login created/);

    const u = await prisma.user.findUniqueOrThrow({ where: { employeeId: emp.id } });
    expect(u.email).toBe("ravi@example.test");
    expect(u.phone).toBe("9876500001");
    expect(u.passwordHash).not.toBe("Site2026a");
    expect(u.mustChangePassword).toBe(false);
    expect(await rolesOf(u.id)).toEqual([]);

    expect((await loginWithPassword("ravi@example.test", "Site2026a")).ok).toBe(true);
    expect((await loginWithPassword("9876500001", "Site2026a")).ok).toBe(true);
    expect((await loginWithPassword("ravi@example.test", "wrong-pass1")).ok).toBe(false);

    const log = await prisma.auditLog.findFirst({ where: { action: "user.create", entityId: u.id } });
    expect(JSON.stringify(log?.afterJson)).not.toContain("Site2026a");
  });

  it("gives the chosen role across the whole company", async () => {
    const emp = await createEmployee(t, { fullName: "Pooja Payroll" });
    await saveEmployeeLogin(hrCtx, emp.id, { email: "pooja@example.test", password: "Payroll123", role: "PAYROLL_ADMIN" });
    const u = await prisma.user.findUniqueOrThrow({ where: { employeeId: emp.id } });
    const roles = await prisma.userRole.findMany({ where: { userId: u.id, revokedAt: null } });
    expect(roles).toHaveLength(1);
    expect(roles[0]).toMatchObject({ role: "PAYROLL_ADMIN", scopeType: "COMPANY", grantedById: hr.id });
    expect(u.mustChangePassword).toBe(true);
  });

  it("allows mobile-only logins when there is no email", async () => {
    const emp = await createEmployee(t, { fullName: "Kiran Mason", mobile: "9876500002" });
    await saveEmployeeLogin(hrCtx, emp.id, { email: "", password: "Mason2026", role: "EMPLOYEE" });
    expect((await loginWithPassword("9876500002", "Mason2026")).ok).toBe(true);
  });

  it("refuses weak passwords, a missing password, taken emails and nothing to sign in with", async () => {
    const emp = await createEmployee(t, { fullName: "No Phone" });
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: "np@example.test", password: "short1" })).rejects.toMatchObject({ field: "loginPassword" });
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: "np@example.test", password: "" })).rejects.toMatchObject({ field: "loginPassword" });
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: md.email!, password: "Good1234" })).rejects.toMatchObject({ field: "loginEmail" });
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: "", password: "Good1234" })).rejects.toMatchObject({ field: "loginEmail" });
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: "not-an-email", password: "Good1234" })).rejects.toMatchObject({ field: "loginEmail" });
    expect(await prisma.user.count({ where: { employeeId: emp.id } })).toBe(0);
  });

  it("checks a new login before the employee is saved", async () => {
    await expect(checkNewEmployeeLogin(hrCtx, { email: "", password: "Good1234", mobile: "" })).rejects.toBeInstanceOf(AccessError);
    await expect(checkNewEmployeeLogin(hrCtx, { email: "", password: "Good1234", mobile: "9876500003" })).resolves.toBeUndefined();
    await expect(checkNewEmployeeLogin(hrCtx, { email: "x@example.test", password: "Good1234", role: "MD" })).rejects.toMatchObject({ field: "loginRole" });
    await expect(checkNewEmployeeLogin(mdCtx, { email: "x@example.test", password: "Good1234", role: "MD" })).resolves.toBeUndefined();
  });

  it("doesn't give a login to someone who has left", async () => {
    const emp = await createEmployee(t, { fullName: "Gone Person" });
    await prisma.employee.update({ where: { id: emp.id }, data: { status: "EXITED" } });
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: "gone@example.test", password: "Good1234" })).rejects.toThrow(/left the company/);
  });
});

describe("role checks stay on the server", () => {
  it("HR Admin can't give MD or HR Admin; the MD can", async () => {
    const emp = await createEmployee(t, { fullName: "Asha" });
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: "asha@example.test", password: "Good1234", role: "HR_ADMIN" })).rejects.toThrow(/Only the MD/);
    await expect(saveEmployeeLogin(hrCtx, emp.id, { email: "asha@example.test", password: "Good1234", role: "MD" })).rejects.toThrow(/Only the MD/);
    await saveEmployeeLogin(mdCtx, emp.id, { email: "asha@example.test", password: "Good1234", role: "HR_ADMIN" });
    const u = await prisma.user.findUniqueOrThrow({ where: { employeeId: emp.id } });
    expect(await rolesOf(u.id)).toEqual(["HR_ADMIN"]);
  });

  it("people without access.manage can't use it", async () => {
    const payroll = await createUser(t, { name: "Pay Admin", roles: ["PAYROLL_ADMIN"], withEmployee: true });
    const plain = await createUser(t, { name: "Plain", withEmployee: true });
    const emp = await createEmployee(t, { fullName: "Target" });
    for (const u of [payroll, plain]) {
      const c = await contextFor(u);
      await expect(saveEmployeeLogin(c, emp.id, { email: "t@example.test", password: "Good1234" })).rejects.toBeInstanceOf(AccessError);
      expect(await getEmployeeLogin(c, emp.id)).toBeNull();
    }
  });

  it("HR Admin can't change an MD's login", async () => {
    const info = await getEmployeeLogin(hrCtx, md.employeeId!);
    expect(info?.canManage).toBe(false);
    await expect(saveEmployeeLogin(hrCtx, md.employeeId!, { email: md.email!, password: "Takeover1", role: "KEEP" })).rejects.toThrow(/Only the MD/);
  });

  it("only lists the roles the signed-in person can give", async () => {
    const emp = await createEmployee(t, { fullName: "Lister" });
    expect((await getEmployeeLogin(hrCtx, emp.id))!.roleOptions.map((o) => o.value)).toEqual(["EMPLOYEE", "PAYROLL_ADMIN", "AUDITOR"]);
    expect((await getEmployeeLogin(mdCtx, emp.id))!.roleOptions.map((o) => o.value)).toEqual(["EMPLOYEE", "MD", "HR_ADMIN", "PAYROLL_ADMIN", "AUDITOR"]);
  });

  it("nobody changes their own role, and the last MD stays", async () => {
    await expect(saveEmployeeLogin(mdCtx, md.employeeId!, { email: md.email!, role: "EMPLOYEE" })).rejects.toThrow(/your own role/);
    expect(await rolesOf(md.id)).toEqual(["MD"]);
  });
});

describe("changing an existing login", () => {
  it("keeps existing logins working when nothing is changed", async () => {
    const user = await createUser(t, { name: "Old Login", email: "old@example.test", roles: ["AUDITOR"], withEmployee: true });
    const info = await getEmployeeLogin(hrCtx, user.employeeId!);
    expect(info).toMatchObject({ hasLogin: true, email: "old@example.test", role: "AUDITOR", canManage: true });
    const r = await saveEmployeeLogin(hrCtx, user.employeeId!, { email: info!.email, password: "", role: info!.role, isActive: true });
    expect(r.message).toBe("Nothing changed.");
    expect((await loginWithPassword("old@example.test", TEST_PASSWORD)).ok).toBe(true);
    expect(await rolesOf(user.id)).toEqual(["AUDITOR"]);
  });

  it("sets a new password, unlocks, and signs them out elsewhere", async () => {
    const user = await createUser(t, { name: "Locked Out", email: "lock@example.test", withEmployee: true });
    await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 5, lockedUntil: new Date(Date.now() + 3600_000) } });
    const { token } = await createSession(user);
    await saveEmployeeLogin(hrCtx, user.employeeId!, { email: "lock@example.test", password: "Fresh2026", role: "KEEP" });
    expect(await buildContext(token)).toBeNull();
    const res = await loginWithPassword("lock@example.test", "Fresh2026");
    expect(res.ok).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).mustChangePassword).toBe(true);
  });

  it("changes the email and the role, replacing old roles", async () => {
    const user = await createUser(t, { name: "Switcher", email: "sw@example.test", roles: ["AUDITOR"], withEmployee: true });
    await saveEmployeeLogin(hrCtx, user.employeeId!, { email: "switch@example.test", role: "PAYROLL_ADMIN" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).email).toBe("switch@example.test");
    expect(await rolesOf(user.id)).toEqual(["PAYROLL_ADMIN"]);
    await saveEmployeeLogin(hrCtx, user.employeeId!, { email: "switch@example.test", role: "EMPLOYEE" });
    expect(await rolesOf(user.id)).toEqual([]);
    expect(await prisma.auditLog.count({ where: { action: "role.revoke" } })).toBe(2);
  });

  it("leaves several or branch-only roles alone unless a role is picked", async () => {
    const user = await createUser(t, { name: "Many Hats", email: "hats@example.test", roles: ["AUDITOR", "PAYROLL_ADMIN"], withEmployee: true });
    const info = await getEmployeeLogin(hrCtx, user.employeeId!);
    expect(info?.role).toBe("KEEP");
    expect(info?.roleNote).toMatch(/Auditor/);
    await saveEmployeeLogin(hrCtx, user.employeeId!, { email: "hats@example.test", role: "KEEP" });
    expect(await rolesOf(user.id)).toEqual(["AUDITOR", "PAYROLL_ADMIN"]);
  });

  it("switches sign-in off and on, but never for themselves", async () => {
    const user = await createUser(t, { name: "Leaver", email: "leaver@example.test", withEmployee: true });
    await saveEmployeeLogin(hrCtx, user.employeeId!, { email: "leaver@example.test", role: "KEEP", isActive: false });
    expect((await loginWithPassword("leaver@example.test", TEST_PASSWORD)).ok).toBe(false);
    await saveEmployeeLogin(hrCtx, user.employeeId!, { email: "leaver@example.test", role: "KEEP", isActive: true });
    expect((await loginWithPassword("leaver@example.test", TEST_PASSWORD)).ok).toBe(true);
    await expect(saveEmployeeLogin(hrCtx, hr.employeeId!, { email: hr.email!, role: "KEEP", isActive: false })).rejects.toThrow(/your own login/);
  });

  it("refuses an email another login uses", async () => {
    const user = await createUser(t, { name: "Clash", email: "clash@example.test", withEmployee: true });
    await expect(saveEmployeeLogin(hrCtx, user.employeeId!, { email: md.email!, role: "KEEP" })).rejects.toMatchObject({ field: "loginEmail" });
  });
});
