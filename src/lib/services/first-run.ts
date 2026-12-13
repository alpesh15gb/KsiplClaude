// First-run setup for an empty installation: creates the company (tenant) and
// its first administrator. Works only while the database has no company yet,
// and only with the one-time setup code in the SETUP_TOKEN environment variable.
import "server-only";
import { timingSafeEqual, createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { hashPassword, passwordProblem } from "@/lib/auth/password";
import { createSession, type RequestMeta } from "@/lib/auth/service";

export async function needsFirstRunSetup(): Promise<boolean> {
  return (await prisma.tenant.count()) === 0;
}

export function setupCodeConfigured(): boolean {
  return (process.env.SETUP_TOKEN ?? "").trim().length >= 8;
}

function codeMatches(given: string): boolean {
  const expected = (process.env.SETUP_TOKEN ?? "").trim();
  if (expected.length < 8) return false;
  const a = createHash("sha256").update(given.trim()).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const Input = z
  .object({
    setupCode: z.string().min(1, "Enter the setup code."),
    companyName: z.string().trim().min(2, "Enter your company's name.").max(120),
    name: z.string().trim().min(2, "Enter your name.").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email address."),
    password: z.string(),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The two passwords don't match." });

export type FirstRunInput = z.input<typeof Input>;
export type FirstRunResult = { ok: true; token: string } | { ok: false; error: string };

export async function completeFirstRunSetup(raw: FirstRunInput, meta: RequestMeta = {}): Promise<FirstRunResult> {
  const parsed = Input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the form and try again." };
  const v = parsed.data;
  if (!codeMatches(v.setupCode)) return { ok: false, error: "That setup code isn't right." };
  const problem = passwordProblem(v.password);
  if (problem) return { ok: false, error: problem };
  const passwordHash = await hashPassword(v.password);

  const user = await prisma.$transaction(
    async (tx) => {
      // Serialise concurrent attempts, then re-check that nobody finished setup first.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(424242)`;
      if ((await tx.tenant.count()) > 0) return null;
      const tenant = await tx.tenant.create({ data: { name: v.companyName } });
      // HR fills in PAN, TAN, PF and ESI codes later under Organisation.
      await tx.legalEntity.create({ data: { tenantId: tenant.id, name: v.companyName, isDefault: true } });
      const u = await tx.user.create({
        data: { tenantId: tenant.id, name: v.name, email: v.email, passwordHash },
      });
      await tx.userRole.createMany({
        data: (["MD", "HR_ADMIN", "PAYROLL_ADMIN"] as const).map((role) => ({ tenantId: tenant.id, userId: u.id, role })),
      });
      await tx.auditLog.create({
        data: {
          tenantId: tenant.id,
          userId: u.id,
          action: "setup.first_run",
          entityType: "Tenant",
          entityId: tenant.id,
          afterJson: { companyName: v.companyName, adminEmail: v.email, roles: ["MD", "HR_ADMIN", "PAYROLL_ADMIN"] },
          ip: meta.ip?.slice(0, 64),
          userAgent: meta.userAgent?.slice(0, 300),
          channel: "WEB",
        },
      });
      return u;
    },
    { timeout: 20_000 },
  );
  if (!user) return { ok: false, error: "This system is already set up. Sign in instead." };
  const { token } = await createSession(user, meta);
  return { ok: true, token };
}
