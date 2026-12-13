import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma, resetDb, createTenant } from "./helpers/db";
import { completeFirstRunSetup, needsFirstRunSetup, setupCodeConfigured } from "@/lib/services/first-run";
import { loginWithPassword } from "@/lib/auth/service";

const good = {
  setupCode: "first-run-code",
  companyName: "Peoplenexa Test Pvt Ltd",
  name: "First Admin",
  email: "Admin@Example.in",
  password: "Strong123x",
  confirm: "Strong123x",
};

describe("first-run setup", () => {
  beforeEach(async () => {
    await resetDb();
    process.env.SETUP_TOKEN = "first-run-code";
  });
  afterEach(() => {
    delete process.env.SETUP_TOKEN;
  });

  it("creates the company, a default legal entity and an admin who can sign in", async () => {
    expect(await needsFirstRunSetup()).toBe(true);
    const r = await completeFirstRunSetup(good);
    expect(r.ok).toBe(true);
    expect(await needsFirstRunSetup()).toBe(false);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "admin@example.in" }, include: { roles: true } });
    expect(user.roles.map((x) => x.role).sort()).toEqual(["HR_ADMIN", "MD", "PAYROLL_ADMIN"]);
    expect(await prisma.legalEntity.count({ where: { tenantId: user.tenantId, isDefault: true } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "setup.first_run" } })).toBe(1);
    const login = await loginWithPassword("admin@example.in", "Strong123x", {});
    expect(login.ok).toBe(true);
  });

  it("refuses a wrong code, a weak password and mismatched passwords", async () => {
    expect((await completeFirstRunSetup({ ...good, setupCode: "nope-nope-nope" })).ok).toBe(false);
    expect((await completeFirstRunSetup({ ...good, password: "short1", confirm: "short1" })).ok).toBe(false);
    expect((await completeFirstRunSetup({ ...good, confirm: "Different123" })).ok).toBe(false);
    expect(await prisma.tenant.count()).toBe(0);
  });

  it("stays locked without a setup code of 8+ characters", async () => {
    process.env.SETUP_TOKEN = "short";
    expect(setupCodeConfigured()).toBe(false);
    expect((await completeFirstRunSetup({ ...good, setupCode: "short" })).ok).toBe(false);
    delete process.env.SETUP_TOKEN;
    expect((await completeFirstRunSetup({ ...good, setupCode: "" })).ok).toBe(false);
  });

  it("does nothing once a company exists, even with the right code", async () => {
    await createTenant();
    const r = await completeFirstRunSetup(good);
    expect(r).toEqual({ ok: false, error: "This system is already set up. Sign in instead." });
    expect(await prisma.user.count()).toBe(0);
  });

  it("lets only one of two simultaneous attempts through", async () => {
    const [a, b] = await Promise.all([
      completeFirstRunSetup(good),
      completeFirstRunSetup({ ...good, email: "other@example.in" }),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(await prisma.tenant.count()).toBe(1);
  });
});
