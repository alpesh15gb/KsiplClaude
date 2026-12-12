// Organization services: company (tenant) settings, legal entities, state
// registrations and shared lookups (spec §4.1, §4.2). Masters live in
// org-structure.ts (branches, departments, designations) and org-masters.ts
// (grades, cost centres, projects, employment types, exit reasons); the setup
// checklist is in org-setup.ts. Everything is re-exported from here.
import { z } from "zod";
import type { LegalEntity, RegistrationType } from "@prisma/client";
import { prisma } from "@/lib/db";
import { can } from "@/lib/rbac";
import type { AppContext } from "@/lib/auth/session";
import { PATTERNS, STATE_BY_CODE } from "@/lib/constants/india";
import {
  ACTIVE_STATUSES,
  NOT_FOUND,
  ORG_PATTERNS,
  denied,
  diff,
  fail,
  ok,
  parse,
  prismaFailure,
  writeAudit,
  zBool,
  zInt,
  zIntList,
  zOpt,
  zOptDate,
  zOptId,
  zReq,
  type Result,
} from "./org-common";

export * from "./org-common";
export * from "./org-structure";
export * from "./org-masters";
export * from "./org-setup";

// ─── Company settings ──────────────────────────────────────────────────────

export const TIMEZONES = [
  { value: "Asia/Kolkata", label: "India (IST, UTC+5:30)" },
  { value: "Asia/Dubai", label: "Dubai (UTC+4)" },
  { value: "Asia/Singapore", label: "Singapore (UTC+8)" },
  { value: "Asia/Kathmandu", label: "Nepal (UTC+5:45)" },
  { value: "Asia/Dhaka", label: "Bangladesh (UTC+6)" },
  { value: "Europe/London", label: "London (UK time)" },
] as const;

export type WorkingWeek = { weekOff: number[]; alternateSaturdaysOff: number[] };

export function readWorkingWeek(v: unknown): WorkingWeek {
  const o = (v && typeof v === "object" ? v : {}) as Partial<WorkingWeek>;
  return {
    weekOff: Array.isArray(o.weekOff) ? o.weekOff.filter((n) => Number.isInteger(n) && n >= 0 && n <= 6) : [0],
    alternateSaturdaysOff: Array.isArray(o.alternateSaturdaysOff) ? o.alternateSaturdaysOff.filter((n) => Number.isInteger(n) && n >= 1 && n <= 5) : [],
  };
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th"];

/** "Mon–Sat, Sunday off, 2nd and 4th Saturday off" style summary. */
export function describeWorkingWeek(w: WorkingWeek): string {
  const offs = [...w.weekOff].sort();
  const parts = [offs.length ? `${offs.map((d) => DAY_NAMES[d]).join(" and ")} off` : "No weekly off"];
  if (!offs.includes(6) && w.alternateSaturdaysOff.length) {
    parts.push(`${w.alternateSaturdaysOff.sort().map((n) => ORDINAL[n]).join(" and ")} Saturday off`);
  }
  return parts.join(", ");
}

export const companySettingsSchema = z
  .object({
    name: zReq("the company name", 120),
    employeeCodePrefix: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
      z.string({ error: "Enter a code prefix" }).regex(/^[A-Z][A-Z0-9]{0,5}$/, "Use 1 to 6 letters or numbers, starting with a letter"),
    ),
    leaveYearStartMonth: z.preprocess((v) => Number(v), z.union([z.literal(1), z.literal(4)], { error: "Pick January or April" })),
    payDayOfMonth: zInt("pay day", 1, 28),
    weekOff: zIntList.pipe(z.array(z.number().min(0).max(6))),
    alternateSaturdaysOff: zIntList.pipe(z.array(z.number().min(1).max(5))),
    retirementAge: zInt("retirement age", 50, 75),
    managerScopeAllLevels: z.preprocess((v) => v === "all" || v === true || v === "true", z.boolean()),
    timezone: z.enum(TIMEZONES.map((t) => t.value) as [string, ...string[]], { error: "Pick a time zone" }),
  })
  .superRefine((v, c) => {
    if (v.weekOff.length > 3) c.addIssue({ code: "custom", path: ["weekOff"], message: "Keep at least 4 working days in the week" });
  });

export type CompanySettingsInput = z.input<typeof companySettingsSchema>;

export async function getCompanySettings(ctx: AppContext) {
  const t = await prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenant.id } });
  return {
    name: t.name,
    employeeCodePrefix: t.employeeCodePrefix,
    nextEmployeeSeq: t.nextEmployeeSeq,
    leaveYearStartMonth: t.leaveYearStartMonth,
    payDayOfMonth: t.payDayOfMonth,
    workingWeek: readWorkingWeek(t.workingWeek),
    retirementAge: t.retirementAge,
    managerScopeAllLevels: t.managerScopeAllLevels,
    timezone: t.timezone,
    setupCompletedAt: t.setupCompletedAt,
  };
}

export async function updateCompanySettings(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(companySettingsSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const current = await prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenant.id } });
  const workingWeek: WorkingWeek = {
    weekOff: [...new Set(v.weekOff)].sort(),
    alternateSaturdaysOff: v.weekOff.includes(6) ? [] : [...new Set(v.alternateSaturdaysOff)].sort(),
  };
  const next = {
    name: v.name,
    employeeCodePrefix: v.employeeCodePrefix,
    leaveYearStartMonth: v.leaveYearStartMonth,
    payDayOfMonth: v.payDayOfMonth,
    workingWeek,
    retirementAge: v.retirementAge,
    managerScopeAllLevels: v.managerScopeAllLevels,
    timezone: v.timezone,
  };
  const d = diff({ ...current, workingWeek: readWorkingWeek(current.workingWeek) } as unknown as Record<string, unknown>, next);
  if (!d.changed) return ok({ id: current.id }, "No changes to save.");
  await prisma.tenant.update({ where: { id: ctx.tenant.id }, data: next });
  await writeAudit(ctx, "org.settings.update", "Tenant", ctx.tenant.id, { before: d.before, after: d.after });
  return ok({ id: current.id }, "Company settings saved.");
}

// ─── Legal entities ────────────────────────────────────────────────────────

const STATUTORY_KEYS = ["pan", "tan", "gstin", "cin", "pfEstablishmentCode", "esicCode"] as const;
const GENERAL_KEYS = ["name", "tradeName", "addressLine1", "addressLine2", "city", "stateCode", "pincode", "isDefault"] as const;

const zState = z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" ? v.trim().toUpperCase() : null),
  z.string().refine((s) => !!STATE_BY_CODE[s], "Pick a state from the list").nullable(),
);

export const legalEntitySchema = z
  .object({
    name: zReq("the legal name", 160),
    tradeName: zOpt(120),
    addressLine1: zOpt(200),
    addressLine2: zOpt(200),
    city: zOpt(80),
    stateCode: zState,
    pincode: zOptId(PATTERNS.pincode, "PIN code is 6 digits and can't start with 0"),
    isDefault: zBool,
    pan: zOptId(PATTERNS.pan, "PAN looks like AAAAA9999A (5 letters, 4 digits, 1 letter)"),
    tan: zOptId(PATTERNS.tan, "TAN looks like AAAA99999A (4 letters, 5 digits, 1 letter)"),
    gstin: zOptId(PATTERNS.gstin, "GSTIN is 15 characters, like 27AAKCS4821M1Z5"),
    cin: zOptId(ORG_PATTERNS.cin, "CIN is 21 characters, like U74999PN2014PTC151234 (or an LLPIN like AAB-1234)"),
    pfEstablishmentCode: zOptId(ORG_PATTERNS.pfCode, "PF code is 15 characters, like MHPUN1234567000"),
    esicCode: zOptId(ORG_PATTERNS.esicEmployer, "ESIC employer code is 17 digits"),
  })
  .superRefine((v, c) => {
    if (v.gstin && v.pan && v.gstin.slice(2, 12) !== v.pan) {
      c.addIssue({ code: "custom", path: ["gstin"], message: "GSTIN characters 3 to 12 should match the PAN" });
    }
  });

export type LegalEntityInput = z.input<typeof legalEntitySchema>;

export async function listLegalEntities(ctx: AppContext) {
  const [rows, empCounts] = await Promise.all([
    prisma.legalEntity.findMany({
      where: { tenantId: ctx.tenant.id },
      orderBy: [{ isDefault: "desc" }, { isActive: "desc" }, { name: "asc" }],
      include: {
        stateRegistrations: { orderBy: [{ stateCode: "asc" }, { type: "asc" }] },
        _count: { select: { branches: true, costCentres: true } },
        branches: { where: { isActive: true }, select: { stateCode: true } },
      },
    }),
    prisma.employee.groupBy({ by: ["legalEntityId"], where: { tenantId: ctx.tenant.id, status: { in: ACTIVE_STATUSES } }, _count: true }),
  ]);
  const byEntity = new Map(empCounts.map((c) => [c.legalEntityId, c._count]));
  return rows.map((r) => ({
    ...r,
    branchStates: [...new Set(r.branches.map((b) => b.stateCode))].sort(),
    employeeCount: byEntity.get(r.id) ?? 0,
  }));
}

function pickData(v: z.output<typeof legalEntitySchema>, general: boolean, statutory: boolean) {
  const data: Partial<Record<(typeof GENERAL_KEYS)[number] | (typeof STATUTORY_KEYS)[number], unknown>> = {};
  if (general) for (const k of GENERAL_KEYS) data[k] = v[k];
  if (statutory) for (const k of STATUTORY_KEYS) data[k] = v[k];
  return data as Partial<LegalEntity>;
}

export async function createLegalEntity(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(legalEntitySchema, input);
  if (!p.ok) return p;
  const statutory = can(ctx.roles, "org.statutory.manage");
  const data = pickData(p.data, true, statutory);
  const existing = await prisma.legalEntity.count({ where: { tenantId: ctx.tenant.id } });
  const makeDefault = existing === 0 || !!data.isDefault;
  const created = await prisma.$transaction(async (tx) => {
    if (makeDefault) await tx.legalEntity.updateMany({ where: { tenantId: ctx.tenant.id }, data: { isDefault: false } });
    return tx.legalEntity.create({
      data: { ...(data as object), name: p.data.name, isDefault: makeDefault, tenantId: ctx.tenant.id },
    });
  });
  await writeAudit(ctx, "org.legalEntity.create", "LegalEntity", created.id, { after: data });
  return ok({ id: created.id }, `${created.name} added.`);
}

export async function updateLegalEntity(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, ["org.manage", "org.statutory.manage"]);
  if (no) return no;
  const id = typeof (input as { id?: unknown })?.id === "string" ? (input as { id: string }).id : "";
  const current = await prisma.legalEntity.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!current) return fail(404, NOT_FOUND);
  const general = can(ctx.roles, "org.manage");
  const statutory = can(ctx.roles, "org.statutory.manage");
  // Fields the actor can't edit keep their stored values, so validation sees the full record.
  const merged = { ...current, ...(input as object) } as Record<string, unknown>;
  if (!general) for (const k of GENERAL_KEYS) merged[k] = current[k];
  if (!statutory) for (const k of STATUTORY_KEYS) merged[k] = current[k];
  const p = parse(legalEntitySchema, merged);
  if (!p.ok) return p;
  const data = pickData(p.data, general, statutory);
  if (current.isDefault && data.isDefault === false) {
    return fail(400, "One legal entity must stay the default. Make another entity the default first.", { isDefault: ["Make another entity the default instead"] });
  }
  if (data.isDefault && !current.isActive) return fail(400, "Reactivate this entity before making it the default.");
  const d = diff(current as unknown as Record<string, unknown>, data as Record<string, unknown>);
  if (!d.changed) return ok({ id }, "No changes to save.");
  await prisma.$transaction(async (tx) => {
    if (data.isDefault && !current.isDefault) {
      await tx.legalEntity.updateMany({ where: { tenantId: ctx.tenant.id, NOT: { id } }, data: { isDefault: false } });
    }
    await tx.legalEntity.update({ where: { id }, data });
  });
  await writeAudit(ctx, "org.legalEntity.update", "LegalEntity", id, { before: d.before, after: d.after });
  return ok({ id }, "Legal entity saved.");
}

const idActive = z.object({ id: z.string().min(1), active: zBool });
const idOnly = z.object({ id: z.string().min(1) });

export async function setLegalEntityActive(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idActive, input);
  if (!p.ok) return p;
  const { id, active } = p.data;
  const le = await prisma.legalEntity.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!le) return fail(404, NOT_FOUND);
  if (!active) {
    if (le.isDefault) return fail(400, "This is the default legal entity. Make another entity the default before deactivating it.");
    const [branches, employees] = await Promise.all([
      prisma.branch.count({ where: { tenantId: ctx.tenant.id, legalEntityId: id, isActive: true } }),
      prisma.employee.count({ where: { tenantId: ctx.tenant.id, legalEntityId: id, status: { in: ACTIVE_STATUSES } } }),
    ]);
    if (branches || employees) {
      return fail(409, `${le.name} still has ${employees} active employee${employees === 1 ? "" : "s"} and ${branches} active branch${branches === 1 ? "" : "es"}. Move them first.`);
    }
  }
  await prisma.legalEntity.update({ where: { id }, data: { isActive: active } });
  await writeAudit(ctx, active ? "org.legalEntity.reactivate" : "org.legalEntity.deactivate", "LegalEntity", id, {
    before: { isActive: le.isActive },
    after: { isActive: active },
  });
  return ok({ id }, active ? `${le.name} reactivated.` : `${le.name} deactivated.`);
}

export async function deleteLegalEntity(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const le = await prisma.legalEntity.findFirst({
    where: { id: p.data.id, tenantId: ctx.tenant.id },
    include: { _count: { select: { branches: true, costCentres: true, employees: true, jobs: true } } },
  });
  if (!le) return fail(404, NOT_FOUND);
  if (le.isDefault) return fail(400, "The default legal entity can't be deleted.");
  const used = le._count.branches + le._count.costCentres + le._count.employees + le._count.jobs;
  if (used) return fail(409, `${le.name} is used by branches, cost centres or employees, so it can't be deleted. Deactivate it instead.`);
  try {
    await prisma.legalEntity.delete({ where: { id: le.id } });
  } catch (e) {
    return prismaFailure(e, "legal entity");
  }
  await writeAudit(ctx, "org.legalEntity.delete", "LegalEntity", le.id, { before: { name: le.name, pan: le.pan } });
  return ok({ id: le.id }, `${le.name} deleted.`);
}

// ─── State registrations (PT, LWF, Shops & Establishments) ─────────────────

export const REGISTRATION_LABEL: Record<RegistrationType, string> = {
  PT: "Professional Tax",
  LWF: "Labour Welfare Fund",
  SE: "Shops & Establishments",
};

export const stateRegistrationSchema = z
  .object({
    legalEntityId: z.string({ error: "Pick a legal entity" }).min(1, "Pick a legal entity"),
    stateCode: zState.refine((s) => s !== null, "Pick a state"),
    type: z.enum(["PT", "LWF", "SE"], { error: "Pick a registration type" }),
    number: zReq("the registration number", 60),
    validUntil: zOptDate("valid-until date"),
  })
  .superRefine((v, c) => {
    if (v.type === "PT" && v.stateCode && !STATE_BY_CODE[v.stateCode]?.pt) {
      c.addIssue({ code: "custom", path: ["type"], message: `${STATE_BY_CODE[v.stateCode]?.name} doesn't levy Professional Tax` });
    }
  });

export async function saveStateRegistration(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.statutory.manage");
  if (no) return no;
  const p = parse(stateRegistrationSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const le = await prisma.legalEntity.findFirst({ where: { id: v.legalEntityId, tenantId: ctx.tenant.id } });
  if (!le) return fail(404, NOT_FOUND);
  const stateCode = v.stateCode as string;
  const existing = await prisma.stateRegistration.findFirst({
    where: { tenantId: ctx.tenant.id, legalEntityId: le.id, stateCode, type: v.type },
  });
  const data = { number: v.number, validUntil: v.validUntil };
  if (existing) {
    const d = diff(existing as unknown as Record<string, unknown>, data);
    if (!d.changed) return ok({ id: existing.id }, "No changes to save.");
    await prisma.stateRegistration.update({ where: { id: existing.id }, data });
    await writeAudit(ctx, "org.stateRegistration.update", "StateRegistration", existing.id, { before: d.before, after: d.after });
    return ok({ id: existing.id }, `${REGISTRATION_LABEL[v.type]} registration updated.`);
  }
  const created = await prisma.stateRegistration.create({
    data: { tenantId: ctx.tenant.id, legalEntityId: le.id, stateCode, type: v.type, ...data },
  });
  await writeAudit(ctx, "org.stateRegistration.create", "StateRegistration", created.id, {
    after: { legalEntityId: le.id, stateCode, type: v.type, ...data },
  });
  return ok({ id: created.id }, `${REGISTRATION_LABEL[v.type]} registration added.`);
}

export async function deleteStateRegistration(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  const no = denied(ctx, "org.statutory.manage");
  if (no) return no;
  const p = parse(idOnly, input);
  if (!p.ok) return p;
  const reg = await prisma.stateRegistration.findFirst({ where: { id: p.data.id, tenantId: ctx.tenant.id } });
  if (!reg) return fail(404, NOT_FOUND);
  await prisma.stateRegistration.delete({ where: { id: reg.id } });
  await writeAudit(ctx, "org.stateRegistration.delete", "StateRegistration", reg.id, {
    before: { legalEntityId: reg.legalEntityId, stateCode: reg.stateCode, type: reg.type, number: reg.number },
  });
  return ok({ id: reg.id }, "Registration removed.");
}

// ─── Shared lookups ────────────────────────────────────────────────────────

export type EmployeeOption = { id: string; name: string; code: string; designation: string | null };

/** Active employees by name or code, for pickers (department head, project manager…). */
export async function searchEmployees(ctx: AppContext, input: { q?: string; limit?: number }): Promise<Result<EmployeeOption[]>> {
  const no = denied(ctx, ["org.manage", "org.statutory.manage"]);
  if (no) return no;
  const q = (input.q ?? "").trim().slice(0, 60);
  const rows = await prisma.employee.findMany({
    where: {
      tenantId: ctx.tenant.id,
      status: { in: ACTIVE_STATUSES },
      ...(q
        ? {
            OR: [
              { fullName: { contains: q, mode: "insensitive" } },
              { preferredName: { contains: q, mode: "insensitive" } },
              { code: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: { fullName: "asc" },
    take: Math.min(input.limit ?? 12, 30),
    select: { id: true, fullName: true, preferredName: true, code: true, designation: { select: { name: true } } },
  });
  return ok(
    rows.map((r) => ({
      id: r.id,
      name: r.preferredName && r.preferredName !== r.fullName ? `${r.fullName} (${r.preferredName})` : r.fullName,
      code: r.code,
      designation: r.designation?.name ?? null,
    })),
  );
}

/** Small option lists used by several master forms. */
export async function getOrgLookups(ctx: AppContext) {
  const T = ctx.tenant.id;
  const [legalEntities, branches, costCentres, grades] = await Promise.all([
    prisma.legalEntity.findMany({ where: { tenantId: T }, orderBy: [{ isDefault: "desc" }, { name: "asc" }], select: { id: true, name: true, isActive: true, isDefault: true } }),
    prisma.branch.findMany({ where: { tenantId: T }, orderBy: { name: "asc" }, select: { id: true, name: true, code: true, isActive: true } }),
    prisma.costCentre.findMany({ where: { tenantId: T }, orderBy: { code: "asc" }, select: { id: true, name: true, code: true, isActive: true, legalEntityId: true } }),
    prisma.grade.findMany({ where: { tenantId: T }, orderBy: { rank: "asc" }, select: { id: true, name: true, rank: true, isActive: true } }),
  ]);
  return { legalEntities, branches, costCentres, grades };
}
