// Company payroll settings (PayrollSetting, one row per tenant): the five
// interpretation points pending CA confirmation plus the other company
// choices the payroll engine reads (packages/payroll-engine CompanySettings).
// Functions take `(ctx, input)`, check permissions, audit every change and
// return a plain Result.
import "server-only";
import { z } from "zod";
import type { PayrollSetting } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit, type AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { fail, ok, parse, type Result } from "./org-common";

export function canManagePayrollSettings(ctx: AppContext) {
  return can(ctx.roles, "payroll.run") || can(ctx.roles, "settings.manage");
}

/** The five points the CA must confirm; changing any of them asks for confirmation again. */
export const CA_POINTS = [
  "unnamedAllowancesAs",
  "includeGratuityInTotalFor50PctTest",
  "esiWageBasis",
  "dailyRateDivisor",
  "noticeRecoveryWithin50PctCap",
] as const;

export type PayrollSettingsView = {
  unnamedAllowancesAs: "WAGE" | "EXCLUSION";
  includeGratuityInTotalFor50PctTest: boolean;
  esiWageBasis: "LABOUR_CODE_WAGES" | "GROSS";
  dailyRateDivisor: number;
  noticeRecoveryWithin50PctCap: boolean;
  pfWageBasis: "CAPPED" | "FULL";
  pfEmployerOnFullWagesToo: boolean;
  transferStateRule: "MONTH_END" | "MOST_DAYS";
  esiCoverageFromPeriodStart: boolean;
  parallelRunMonths: number;
  confirmedByCaAt: string | null;
  confirmedByName: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
  /** No row yet: these are the engine defaults. */
  isDefault: boolean;
};

const DEFAULTS = {
  unnamedAllowancesAs: "WAGE",
  includeGratuityInTotalFor50PctTest: false,
  esiWageBasis: "LABOUR_CODE_WAGES",
  dailyRateDivisor: 26,
  noticeRecoveryWithin50PctCap: true,
  pfWageBasis: "CAPPED",
  pfEmployerOnFullWagesToo: true,
  transferStateRule: "MONTH_END",
  esiCoverageFromPeriodStart: true,
  parallelRunMonths: 1,
} as const;

function pick(row: PayrollSetting | null) {
  const r = row ?? DEFAULTS;
  return {
    unnamedAllowancesAs: r.unnamedAllowancesAs,
    includeGratuityInTotalFor50PctTest: r.includeGratuityInTotalFor50PctTest,
    esiWageBasis: r.esiWageBasis,
    dailyRateDivisor: r.dailyRateDivisor,
    noticeRecoveryWithin50PctCap: r.noticeRecoveryWithin50PctCap,
    pfWageBasis: r.pfWageBasis,
    pfEmployerOnFullWagesToo: r.pfEmployerOnFullWagesToo,
    transferStateRule: r.transferStateRule,
    esiCoverageFromPeriodStart: r.esiCoverageFromPeriodStart,
    parallelRunMonths: r.parallelRunMonths,
  };
}

export async function getPayrollSettings(ctx: AppContext): Promise<Result<PayrollSettingsView>> {
  if (!canManagePayrollSettings(ctx)) return fail(403, "Only HR Admin and Payroll Admin can see payroll settings.");
  const T = ctx.tenant.id;
  const row = await prisma.payrollSetting.findUnique({ where: { tenantId: T } });
  // Who confirmed: the latest confirmation entry in the audit log (the row keeps only when).
  const [confirmLog, editor] = await Promise.all([
    row?.confirmedByCaAt
      ? prisma.auditLog.findFirst({
          where: { tenantId: T, action: "payroll.settings.ca_confirm", entityType: "PayrollSetting", entityId: T },
          orderBy: { createdAt: "desc" },
          select: { user: { select: { name: true } } },
        })
      : null,
    row?.updatedById ? prisma.user.findFirst({ where: { id: row.updatedById, tenantId: T }, select: { name: true } }) : null,
  ]);
  return ok({
    ...pick(row),
    confirmedByCaAt: row?.confirmedByCaAt?.toISOString() ?? null,
    confirmedByName: confirmLog?.user?.name ?? null,
    updatedAt: row && row.updatedById ? row.updatedAt.toISOString() : null,
    updatedByName: editor?.name ?? null,
    isDefault: !row,
  });
}

const bool = z.preprocess((v) => (v === "true" || v === "on" ? true : v === "false" ? false : v), z.boolean({ error: "Pick yes or no." }));

const saveSchema = z.object({
  unnamedAllowancesAs: z.enum(["WAGE", "EXCLUSION"], { message: "Pick one." }),
  includeGratuityInTotalFor50PctTest: bool,
  esiWageBasis: z.enum(["LABOUR_CODE_WAGES", "GROSS"], { message: "Pick one." }),
  dailyRateDivisor: z.coerce
    .number({ error: "Enter a number of days." })
    .int("Use a whole number of days.")
    .min(20, "Use between 20 and 31 days.")
    .max(31, "Use between 20 and 31 days."),
  noticeRecoveryWithin50PctCap: bool,
  pfWageBasis: z.enum(["CAPPED", "FULL"], { message: "Pick one." }),
  pfEmployerOnFullWagesToo: bool,
  transferStateRule: z.enum(["MONTH_END", "MOST_DAYS"], { message: "Pick one." }),
  esiCoverageFromPeriodStart: bool,
  parallelRunMonths: z.coerce.number({ error: "Enter months." }).int("Use whole months.").min(0, "Use 0 to 6 months.").max(6, "Use 0 to 6 months."),
});
export type SavePayrollSettingsInput = z.input<typeof saveSchema>;

export async function savePayrollSettings(ctx: AppContext, input: unknown): Promise<Result<{ caConfirmationCleared: boolean }>> {
  if (!canManagePayrollSettings(ctx)) return fail(403, "Only HR Admin and Payroll Admin can change payroll settings.");
  const p = parse(saveSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const row = await prisma.payrollSetting.findUnique({ where: { tenantId: T } });
  const before = pick(row);
  const after = p.data;
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter((k) => before[k] !== after[k]);
  if (row && changed.length === 0) return ok({ caConfirmationCleared: false }, "No changes to save.");
  // A CA confirmed specific answers; changing one of the five needs a fresh confirmation.
  const caChanged = changed.some((k) => (CA_POINTS as readonly string[]).includes(k));
  const clear = caChanged && !!row?.confirmedByCaAt;
  await prisma.payrollSetting.upsert({
    where: { tenantId: T },
    create: { tenantId: T, ...after, updatedById: ctx.user.id },
    update: { ...after, updatedById: ctx.user.id, ...(clear ? { confirmedByCaAt: null } : {}) },
  });
  const diff = (o: Record<string, unknown>) => Object.fromEntries(changed.map((k) => [k, o[k]]));
  await audit(ctx, row ? "payroll.settings.update" : "payroll.settings.create", "PayrollSetting", T, {
    before: row ? { ...diff(before), ...(clear ? { confirmedByCaAt: row.confirmedByCaAt } : {}) } : undefined,
    after: { ...diff(after), ...(clear ? { confirmedByCaAt: null } : {}) },
  });
  return ok({ caConfirmationCleared: clear }, clear ? "Saved. Ask your CA to confirm the changed points again." : "Payroll settings saved.");
}

/** Records that the company's CA has confirmed the five interpretation points as they stand now. */
export async function confirmByCa(ctx: AppContext): Promise<Result<{ confirmedByCaAt: string }>> {
  if (!canManagePayrollSettings(ctx)) return fail(403, "Only HR Admin and Payroll Admin can record the CA's confirmation.");
  const T = ctx.tenant.id;
  const now = new Date();
  const row = await prisma.payrollSetting.upsert({
    where: { tenantId: T },
    create: { tenantId: T, confirmedByCaAt: now, updatedById: ctx.user.id },
    update: { confirmedByCaAt: now, updatedById: ctx.user.id },
  });
  const points = pick(row);
  await audit(ctx, "payroll.settings.ca_confirm", "PayrollSetting", T, {
    after: { confirmedByCaAt: now, ...Object.fromEntries(CA_POINTS.map((k) => [k, points[k]])) },
  });
  return ok({ confirmedByCaAt: now.toISOString() }, "Recorded as confirmed by your CA.");
}

/** Takes back a confirmation (e.g. marked by mistake). */
export async function clearCaConfirmation(ctx: AppContext): Promise<Result<undefined>> {
  if (!canManagePayrollSettings(ctx)) return fail(403, "Only HR Admin and Payroll Admin can change this.");
  const T = ctx.tenant.id;
  const row = await prisma.payrollSetting.findUnique({ where: { tenantId: T } });
  if (!row?.confirmedByCaAt) return ok(undefined, "It wasn't marked as confirmed.");
  await prisma.payrollSetting.update({ where: { tenantId: T }, data: { confirmedByCaAt: null, updatedById: ctx.user.id } });
  await audit(ctx, "payroll.settings.ca_unconfirm", "PayrollSetting", T, { before: { confirmedByCaAt: row.confirmedByCaAt }, after: { confirmedByCaAt: null } });
  return ok(undefined, "Marked as pending CA confirmation again.");
}
