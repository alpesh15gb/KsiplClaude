// What a module's seed gets from the core seed. Module seeds run after the
// core demo data exists (prisma/seed.ts) and their wipe runs before the core wipe.
import type { PrismaClient } from "@prisma/client";

export type SeedContext = {
  prisma: PrismaClient;
  tenantId: string;
  /** Employee ids by demo key, e.g. emp.deepa, emp.arjun (see prisma/seed.ts). */
  emp: Record<string, string>;
  /** User ids by demo key (only people who can sign in). */
  users: Record<string, string>;
  /** Department ids by code, e.g. dept.QS. */
  dept: Record<string, string>;
  /** Branch ids by code. */
  branch: Record<string, string>;
  /** Project ids by code. */
  project: Record<string, string>;
};

export type ModuleSeed = {
  key: string;
  /** Delete this module's rows (children first). Runs before the core wipe. */
  wipe: (prisma: PrismaClient) => Promise<void>;
  /** Insert demo rows. Runs after the core seed. */
  seed: (ctx: SeedContext) => Promise<void>;
};
