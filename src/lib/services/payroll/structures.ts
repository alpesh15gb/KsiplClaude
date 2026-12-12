// Payroll: pay components and salary structures (spec §9.1-9.3).
import "server-only";
import { z } from "zod";
import type { PayrollCalcType, PayrollComponentKind } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, parse, prismaFailure, writeAudit, zReq, type Result } from "@/lib/services/org-common";
import {
  computeMonthlyPay,
  defaultRates,
  type ComponentDef,
  type ComponentRates,
  type EmployeeProfile,
  type EngineContext,
} from "@/lib/payroll/engine";
import { engineContext, noCompanyAccess, payrollAccess, canSeeCompanyPay, r2 } from "./common";

// ─── Components ────────────────────────────────────────────────────────────

const KIND_OF: Record<string, PayrollComponentKind> = {
  earning: "EARNING",
  deduction: "DEDUCTION",
  reimbursement: "REIMBURSEMENT",
  employer_contribution: "EMPLOYER",
  perquisite: "EMPLOYER",
  benefit_pretax: "EMPLOYER",
  correction: "EARNING",
};

/** Fixed monthly earnings a structure may contain (variable pay comes in as run inputs). */
export const STRUCTURE_CODES = ["BASIC", "DA", "RETAIN", "HRA", "CONV", "LTA", "MEDALW", "CEA", "MEAL", "SPECIAL"];
const STATUTORY_CODES = new Set(["EE_PF", "EE_ESI", "PT", "EE_LWF", "TDS", "ER_PF", "ER_PF_ADMIN", "ER_ESI", "ER_LWF", "GRAT_PROV", "STATBONUS"]);

export type ComponentView = {
  id: string;
  code: string;
  name: string;
  nameInPayslip: string;
  kind: PayrollComponentKind;
  labourCodeClass: string;
  prorate: boolean;
  partOfGross: boolean;
  taxable: boolean;
  isStatutory: boolean;
  isCustom: boolean;
  active: boolean;
  payslipOrder: number;
  inStructures: boolean;
};

/** Creates the standard components from the engine catalogue the first time. */
export async function ensureDefaultComponents(tenantId: string) {
  const n = await prisma.payrollComponent.count({ where: { tenantId } });
  if (n) return;
  await prisma.payrollComponent.createMany({
    data: defaultRates().components.map((c) => ({
      tenantId,
      code: c.code,
      name: c.name,
      nameInPayslip: c.nameInPayslip ?? c.name,
      kind: KIND_OF[c.type] ?? "EARNING",
      labourCodeClass: c.labourCodeClass,
      prorate: c.prorate,
      partOfGross: c.partOfGross,
      taxable: c.taxableNew,
      isStatutory: STATUTORY_CODES.has(c.code),
      isCustom: false,
      payslipOrder: c.payslipOrder,
      active: !["RETAIN", "CEA", "MEAL", "ER_NPS", "INSUR", "LOAN_PERQ"].includes(c.code),
    })),
    skipDuplicates: true,
  });
}

export async function listComponents(ctx: AppContext): Promise<Result<ComponentView[]>> {
  const a = payrollAccess(ctx);
  if (!canSeeCompanyPay(a)) return noCompanyAccess(ctx);
  await ensureDefaultComponents(ctx.tenant.id);
  const [rows, used] = await Promise.all([
    prisma.payrollComponent.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: [{ payslipOrder: "asc" }, { code: "asc" }] }),
    prisma.payrollSalaryTemplateLine.findMany({ where: { tenantId: ctx.tenant.id }, select: { componentCode: true }, distinct: ["componentCode"] }),
  ]);
  const usedSet = new Set(used.map((u) => u.componentCode));
  return ok(rows.map((r) => ({ ...r, inStructures: usedSet.has(r.code) })));
}

/** Company component changes passed to the engine: custom components and payslip names. */
export async function componentOverrides(tenantId: string): Promise<Partial<ComponentDef>[]> {
  const rows = await prisma.payrollComponent.findMany({ where: { tenantId } });
  const base = new Map(defaultRates().components.map((c) => [c.code, c]));
  const out: Partial<ComponentDef>[] = [];
  for (const r of rows) {
    const std = base.get(r.code);
    if (std && !r.isCustom) {
      if ((std.nameInPayslip ?? std.name) !== r.nameInPayslip) out.push({ code: r.code, nameInPayslip: r.nameInPayslip });
      continue;
    }
    out.push({
      code: r.code,
      name: r.name,
      nameInPayslip: r.nameInPayslip,
      type: r.kind === "DEDUCTION" ? "deduction" : r.kind === "REIMBURSEMENT" ? "reimbursement" : "earning",
      labourCodeClass: r.labourCodeClass as ComponentDef["labourCodeClass"],
      prorate: r.prorate,
      partOfGross: r.partOfGross,
      ptGross: r.partOfGross,
      taxableNew: r.taxable,
      taxableOld: r.taxable,
      payslipOrder: r.payslipOrder,
    });
  }
  return out;
}

const componentSchema = z.object({
  id: z.string().max(40).optional(),
  code: z.preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v), z.string().regex(/^[A-Z][A-Z0-9_]{1,19}$/, "Use 2 to 20 capital letters, digits or _")).optional(),
  name: zReq("a name", 60),
  nameInPayslip: zReq("the payslip name", 60),
  kind: z.enum(["EARNING", "DEDUCTION"]).optional(),
  labourCodeClass: z.enum(["WAGE", "EXCL_ADDBACK", "EXCL_NEVER", "NOT_REMUNERATION"]).optional(),
  prorate: z.boolean().optional(),
  taxable: z.boolean().optional(),
  payslipOrder: z.coerce.number().int().min(1).max(999).optional(),
  active: z.boolean().optional(),
});

export async function saveComponent(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(componentSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  try {
    if (d.id) {
      const before = await prisma.payrollComponent.findFirst({ where: { id: d.id, tenantId: T } });
      if (!before) return fail(404, "That component isn't there any more. Refresh and try again.");
      if (before.isStatutory && d.active === false) return fail(400, "Statutory components can't be switched off. They only show on a payslip when they apply.");
      const after = await prisma.payrollComponent.update({
        where: { id: before.id },
        data: {
          name: before.isCustom ? d.name : before.name,
          nameInPayslip: d.nameInPayslip,
          payslipOrder: d.payslipOrder ?? before.payslipOrder,
          active: d.active ?? before.active,
          ...(before.isCustom
            ? { labourCodeClass: d.labourCodeClass ?? before.labourCodeClass, prorate: d.prorate ?? before.prorate, taxable: d.taxable ?? before.taxable }
            : {}),
        },
      });
      await writeAudit(ctx, "payroll.component.update", "PayrollComponent", after.id, { before, after });
      return ok({ id: after.id }, "Component saved.");
    }
    if (!d.code) return fail(400, "Enter a code for the new component.", { code: ["Enter a code"] });
    const exists = await prisma.payrollComponent.findUnique({ where: { tenantId_code: { tenantId: T, code: d.code } } });
    if (exists) return fail(409, `There's already a component with code ${d.code}.`, { code: ["This code is taken"] });
    const kind = d.kind ?? "EARNING";
    const row = await prisma.payrollComponent.create({
      data: {
        tenantId: T,
        code: d.code,
        name: d.name,
        nameInPayslip: d.nameInPayslip,
        kind,
        labourCodeClass: kind === "DEDUCTION" ? "RECOVERY" : (d.labourCodeClass ?? "WAGE"),
        prorate: kind === "EARNING" ? (d.prorate ?? true) : false,
        partOfGross: kind === "EARNING",
        taxable: kind === "EARNING" ? (d.taxable ?? true) : false,
        isCustom: true,
        payslipOrder: d.payslipOrder ?? (kind === "EARNING" ? 50 : 140),
      },
    });
    await writeAudit(ctx, "payroll.component.create", "PayrollComponent", row.id, { after: row });
    return ok({ id: row.id }, "Component added.");
  } catch (e) {
    return prismaFailure(e, "component");
  }
}

// ─── Salary structures (templates) ─────────────────────────────────────────

export type TemplateLineInput = { componentCode: string; calcType: PayrollCalcType; value: number; baseComponentCode?: string | null };

export type TemplateView = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  lines: (TemplateLineInput & { id: string; componentName: string })[];
  employees: number;
  updatedAt: string;
};

export async function listTemplates(ctx: AppContext): Promise<Result<TemplateView[]>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  await ensureDefaultComponents(T);
  const [rows, comps, counts] = await Promise.all([
    prisma.payrollSalaryTemplate.findMany({ where: { tenantId: T }, include: { lines: { orderBy: { sortOrder: "asc" } } }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
    prisma.payrollComponent.findMany({ where: { tenantId: T }, select: { code: true, name: true } }),
    prisma.payrollEmployeeSalary.groupBy({ by: ["templateId"], where: { tenantId: T, status: "ACTIVE" }, _count: { _all: true } }),
  ]);
  const name = new Map(comps.map((c) => [c.code, c.name]));
  const count = new Map(counts.map((c) => [c.templateId, c._count._all]));
  return ok(
    rows.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      active: t.active,
      employees: count.get(t.id) ?? 0,
      updatedAt: t.updatedAt.toISOString(),
      lines: t.lines.map((l) => ({
        id: l.id,
        componentCode: l.componentCode,
        componentName: name.get(l.componentCode) ?? l.componentCode,
        calcType: l.calcType,
        value: Number(l.value),
        baseComponentCode: l.baseComponentCode,
      })),
    })),
  );
}

const lineSchema = z.object({
  componentCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,19}$/),
  calcType: z.enum(["PERCENT_OF_CTC", "PERCENT_OF_COMPONENT", "FIXED", "BALANCING"]),
  value: z.coerce.number().min(0, "Can't be negative").max(10_000_000),
  baseComponentCode: z.string().max(20).nullish(),
});
const templateSchema = z.object({
  id: z.string().max(40).optional(),
  name: zReq("a name", 80),
  description: z.string().max(300).nullish(),
  active: z.boolean().default(true),
  lines: z.array(lineSchema).min(1, "Add at least Basic and a balancing line").max(20),
});

/** Checks that make a structure usable. Returns a message per problem (empty when fine). */
export function checkTemplateLines(lines: TemplateLineInput[]): string[] {
  const errs: string[] = [];
  const codes = lines.map((l) => l.componentCode);
  if (new Set(codes).size !== codes.length) errs.push("Each component can appear only once.");
  if (!codes.includes("BASIC")) errs.push("Add Basic. PF and gratuity are worked out on it.");
  const bal = lines.filter((l) => l.calcType === "BALANCING");
  if (bal.length !== 1) errs.push("Mark exactly one component as the balancing one (usually Special Allowance).");
  lines.forEach((l, i) => {
    if (l.calcType === "PERCENT_OF_COMPONENT") {
      const idx = codes.indexOf(l.baseComponentCode ?? "");
      if (idx < 0 || idx >= i) errs.push(`${l.componentCode} is a percent of a component that has to come above it.`);
    }
    if ((l.calcType === "PERCENT_OF_CTC" || l.calcType === "PERCENT_OF_COMPONENT") && l.value > 100) errs.push(`${l.componentCode} can't be more than 100%.`);
  });
  return errs;
}

export async function saveTemplate(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(templateSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const T = ctx.tenant.id;
  const problems = checkTemplateLines(d.lines);
  if (problems.length) return fail(400, problems[0], { lines: problems });
  const known = new Set((await prisma.payrollComponent.findMany({ where: { tenantId: T, kind: "EARNING" }, select: { code: true } })).map((c) => c.code));
  const unknown = d.lines.find((l) => !known.has(l.componentCode));
  if (unknown) return fail(400, `${unknown.componentCode} isn't one of your earning components.`);
  try {
    const lines = d.lines.map((l, i) => ({
      tenantId: T,
      componentCode: l.componentCode,
      calcType: l.calcType,
      value: l.calcType === "BALANCING" ? 0 : l.value,
      baseComponentCode: l.calcType === "PERCENT_OF_COMPONENT" ? (l.baseComponentCode ?? null) : null,
      sortOrder: i,
    }));
    if (d.id) {
      const before = await prisma.payrollSalaryTemplate.findFirst({ where: { id: d.id, tenantId: T }, include: { lines: true } });
      if (!before) return fail(404, "That structure isn't there any more. Refresh and try again.");
      await prisma.$transaction([
        prisma.payrollSalaryTemplateLine.deleteMany({ where: { templateId: before.id } }),
        prisma.payrollSalaryTemplate.update({
          where: { id: before.id },
          data: { name: d.name, description: d.description ?? null, active: d.active, lines: { create: lines.map(({ tenantId: _t, ...l }) => ({ tenantId: T, ...l })) } },
        }),
      ]);
      await writeAudit(ctx, "payroll.structure.update", "PayrollSalaryTemplate", before.id, { before, after: d });
      return ok({ id: before.id }, "Structure saved. It applies to new salaries and revisions; current salaries stay as they are.");
    }
    const row = await prisma.payrollSalaryTemplate.create({
      data: { tenantId: T, name: d.name, description: d.description ?? null, active: d.active, createdById: ctx.user.id, lines: { create: lines.map(({ tenantId: _t, ...l }) => ({ tenantId: T, ...l })) } },
    });
    await writeAudit(ctx, "payroll.structure.create", "PayrollSalaryTemplate", row.id, { after: d });
    return ok({ id: row.id }, "Structure created.");
  } catch (e) {
    return prismaFailure(e, "structure");
  }
}

// ─── CTC split ─────────────────────────────────────────────────────────────

export const GENERIC_PROFILE: EmployeeProfile = { state: "MH", dob: "1990-01-01", doj: "2020-01-01", gender: "M", pan: "ABCDE1234F", uan: "100000000000" };

export type SplitLine = { code: string; name: string; monthly: number; annual: number };
export type SplitResult = {
  lines: SplitLine[];
  monthlyCtc: number;
  monthlyGross: number;
  employerPf: number;
  employerEsi: number;
  employeePf: number;
  employeeEsi: number;
  professionalTax: number;
  estimatedTds: number;
  estimatedNet: number;
  wagesPct: number;
  /** Allowances above half of pay were added back to wages (PF and gratuity go up). */
  addback: number;
  warnings: string[];
};

/**
 * Splits an annual CTC with a structure. CTC = gross + employer PF + employer ESI; the balancing
 * line takes what is left after the other lines and the employer contributions on that gross.
 */
export function splitCtc(
  annualCtc: number,
  lines: TemplateLineInput[],
  names: Record<string, string>,
  profile: EmployeeProfile = GENERIC_PROFILE,
  engine?: EngineContext,
  month = "2026-12",
): Result<SplitResult> {
  const problems = checkTemplateLines(lines);
  if (problems.length) return fail(400, problems[0]);
  if (!(annualCtc > 0)) return fail(400, "Enter the annual CTC.", { annualCtc: ["Enter the annual CTC"] });
  const monthlyCtc = r2(annualCtc / 12);
  const fixed: ComponentRates = {};
  const bal = lines.find((l) => l.calcType === "BALANCING")!;
  for (const l of lines) {
    if (l.calcType === "BALANCING") continue;
    const v =
      l.calcType === "PERCENT_OF_CTC" ? (monthlyCtc * l.value) / 100 : l.calcType === "PERCENT_OF_COMPONENT" ? ((fixed[l.baseComponentCode!] ?? 0) * l.value) / 100 : l.value;
    fixed[l.componentCode] = Math.round(v);
  }
  const fixedSum = Object.values(fixed).reduce((a, b) => a + b, 0);
  let er = 0;
  let rates: ComponentRates = { ...fixed };
  let res = null as ReturnType<typeof computeMonthlyPay> | null;
  for (let i = 0; i < 8; i++) {
    const balance = Math.round(monthlyCtc - er - fixedSum);
    if (balance < 0) return fail(400, `The fixed parts come to ₹${fixedSum.toLocaleString("en-IN")} a month, more than the CTC allows. Lower them or raise the CTC.`);
    rates = { ...fixed, [bal.componentCode]: balance };
    res = computeMonthlyPay({ month, employee: profile, salary: rates, attendance: { lopDays: 0 } }, engine);
    const next = r2(res.employerContributions.pfEps + res.employerContributions.pfEpf + res.employerContributions.esi);
    if (Math.abs(next - er) < 0.5) {
      er = next;
      break;
    }
    er = next;
  }
  // One more pass with tax inputs, for an even monthly TDS estimate across the year (annual tax / 12).
  const fyIndex = (Number(month.slice(5, 7)) + 8) % 12;
  const grossNow = Object.values(rates).reduce((a, b) => a + b, 0);
  const withTax = computeMonthlyPay({ month, employee: profile, salary: rates, attendance: { lopDays: 0 }, tax: { ytdTaxableGross: grossNow * fyIndex, tdsDeductedToDate: 0 } }, engine);
  const r = res!;
  const ordered = lines.map((l) => ({ code: l.componentCode, name: names[l.componentCode] ?? l.componentCode, monthly: rates[l.componentCode] ?? 0, annual: (rates[l.componentCode] ?? 0) * 12 }));
  const gross = ordered.reduce((a, l) => a + l.monthly, 0);
  const lc = r.labourCodeWagesFullRate ?? r.labourCodeWages;
  const wagesPct = lc.totalRemuneration ? r2(((lc.included) / lc.totalRemuneration) * 100) : 100;
  const warnings: string[] = [];
  if (lc.addback > 0)
    warnings.push(
      `Basic and other wage parts are ${Math.round(wagesPct)}% of pay, below the Labour Code's 50%. ₹${Math.round(lc.addback).toLocaleString("en-IN")} is added back to wages, so PF and gratuity are a little higher.`,
    );
  if ((rates.BASIC ?? 0) < gross * 0.4) warnings.push("Basic is under 40% of gross. Many companies keep it at 40 to 50%.");
  return ok({
    lines: ordered,
    monthlyCtc,
    monthlyGross: gross,
    employerPf: r2(r.employerContributions.pfEps + r.employerContributions.pfEpf),
    employerEsi: r.employerContributions.esi,
    employeePf: r2(r.pf.ee + r.pf.vpf),
    employeeEsi: r.esi.ee,
    professionalTax: r.professionalTax.amount,
    estimatedTds: withTax.tds ? Math.round(withTax.tds.annualTax / 12) : 0,
    estimatedNet: r.netPay,
    wagesPct,
    addback: lc.addback,
    warnings,
  });
}

const previewSchema = z.object({
  annualCtc: z.coerce.number().positive("Enter the annual CTC").max(1_000_000_000),
  lines: z.array(lineSchema).min(1).max(20),
});

export async function previewSplit(ctx: AppContext, input: unknown, profile?: EmployeeProfile): Promise<Result<SplitResult>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const p = parse(previewSchema, input);
  if (!p.ok) return p;
  const comps = await prisma.payrollComponent.findMany({ where: { tenantId: ctx.tenant.id }, select: { code: true, name: true } });
  const names = Object.fromEntries(comps.map((c) => [c.code, c.name]));
  const engine = await engineContext(ctx.tenant.id);
  return splitCtc(p.data.annualCtc, p.data.lines, names, profile, engine);
}

/** Template lines by id (for salary assignment). */
export async function templateLines(tenantId: string, templateId: string): Promise<TemplateLineInput[] | null> {
  const t = await prisma.payrollSalaryTemplate.findFirst({ where: { id: templateId, tenantId }, include: { lines: { orderBy: { sortOrder: "asc" } } } });
  if (!t) return null;
  return t.lines.map((l) => ({ componentCode: l.componentCode, calcType: l.calcType, value: Number(l.value), baseComponentCode: l.baseComponentCode }));
}
