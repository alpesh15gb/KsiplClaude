// Test-database factories. Every DB test file calls resetDb() in beforeEach
// (or beforeAll) so files never see each other's rows.
import type { RoleKey, User } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { assertTestDatabaseUrl } from "./env";

export { prisma };

export const TEST_PASSWORD = "Test@1234";

function guard() {
  // Belt and braces: never truncate anything but the test database.
  assertTestDatabaseUrl(process.env.DATABASE_URL);
  if (process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
    throw new Error("DATABASE_URL is not the TEST_DATABASE_URL inside tests. Refusing to touch the database.");
  }
}

/** Empties every app table (all tables in `public` except Prisma's migrations table). */
export async function resetDb() {
  guard();
  const rows = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  const list = rows.map((r) => `"public"."${r.tablename.replace(/"/g, '""')}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

let seq = 0;
const next = () => ++seq;

export async function createTenant(name = "Test Constructions Pvt Ltd") {
  const tenant = await prisma.tenant.create({ data: { name } });
  const legalEntity = await prisma.legalEntity.create({
    data: { tenantId: tenant.id, name: `${name} (LE)`, isDefault: true },
  });
  return { tenant, legalEntity };
}

export type TestTenant = Awaited<ReturnType<typeof createTenant>>;

export async function createEmployee(
  t: TestTenant,
  opts: { fullName?: string; managerId?: string | null; mobile?: string | null } = {},
) {
  const n = next();
  return prisma.employee.create({
    data: {
      tenantId: t.tenant.id,
      legalEntityId: t.legalEntity.id,
      code: `T${String(n).padStart(4, "0")}`,
      fullName: opts.fullName ?? `Test Person ${n}`,
      mobile: opts.mobile ?? null,
      reportingManagerId: opts.managerId ?? null,
    },
  });
}

export type CreateUserOpts = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  password?: string | null; // null = OTP-only
  isActive?: boolean;
  roles?: RoleKey[];
  withEmployee?: boolean;
  managerId?: string | null;
};

export async function createUser(t: TestTenant, opts: CreateUserOpts = {}): Promise<User> {
  const n = next();
  const employee = opts.withEmployee
    ? await createEmployee(t, { fullName: opts.name, managerId: opts.managerId, mobile: opts.phone ?? null })
    : null;
  const user = await prisma.user.create({
    data: {
      tenantId: t.tenant.id,
      name: opts.name ?? `Test User ${n}`,
      email: opts.email === undefined ? `user${n}@example.test` : opts.email,
      phone: opts.phone ?? null,
      passwordHash: opts.password === null ? null : await hashPassword(opts.password ?? TEST_PASSWORD),
      isActive: opts.isActive ?? true,
      employeeId: employee?.id ?? null,
    },
  });
  for (const role of opts.roles ?? []) {
    await prisma.userRole.create({ data: { tenantId: t.tenant.id, userId: user.id, role } });
  }
  return user;
}
