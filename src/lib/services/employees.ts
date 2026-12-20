// Employee master: data access, validation and mutations (spec §4.4, §4.6).
// Plain async functions `(ctx, input)` that check permissions, scope every
// query by tenant and write audit entries, so pages (via server actions) and
// a JSON API can share them. PAN and bank numbers are decrypted only here,
// only for "full"/revealable access, and never written to audit JSON.
import "server-only";
import type { z } from "zod";
import { Prisma, type EmployeeStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, audit, type AppContext } from "@/lib/auth/session";
import { can, canReveal, fieldAccess, profileAccess, type ProfileAccess, type Permission } from "@/lib/rbac";
import { encryptField, decryptField, last4 } from "@/lib/crypto";
import { wouldCreateCycle } from "@/lib/hierarchy";
import { STATE_BY_CODE } from "@/lib/constants/india";
import { formatDate, maskTail } from "@/lib/utils";
import { IdentityConflict, changeMachineId, missingMachineIdWhere, openFirstIdentity } from "@/lib/attendance/identity";
import {
  createEmployeeSchema,
  personalSchema,
  contactSchema,
  statutoryEditSchema,
  bankEditSchema,
  emergencyContactsSchema,
  jobChangeSchema,
  employmentDetailsSchema,
  noticeSchema,
  exitSchema,
  revealSchema,
  selfServiceSchema,
  issuesToFieldErrors,
  maskPan,
  maskAadhaar,
  maskAccount,
  LABELS,
  type ActionResult,
  type DirectoryParams,
  type AddressInput,
} from "./employee-schemas";

// ─── Errors & helpers ──────────────────────────────────────────────────────

export class EmployeeServiceError extends Error {
  constructor(
    message: string,
    public fieldErrors?: Record<string, string>,
    public status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

/** Runs a service call and turns known errors into a form-friendly result. */
export async function runServiceAction<T>(fn: () => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data, message };
  } catch (e) {
    if (e instanceof EmployeeServiceError) return { ok: false, error: e.message, fieldErrors: e.fieldErrors };
    if (e instanceof AuthError) return { ok: false, error: e.message };
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: false, error: "Another employee already uses one of these values (Employee ID, Machine ID or similar). Change it and try again." };
    }
    console.error("[employees]", e);
    return { ok: false, error: "We couldn't save this just now. Try again in a moment." };
  }
}

function need(ctx: AppContext, permission: Permission | Permission[]) {
  const list = Array.isArray(permission) ? permission : [permission];
  if (!list.some((p) => can(ctx.roles, p))) throw new AuthError("You don't have access to do this. Ask HR Admin if you need it.", 403);
}

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input);
  if (!r.success) throw new EmployeeServiceError("Some details need fixing. Check the highlighted fields.", issuesToFieldErrors(r.error.issues));
  return r.data;
}

/** audit() reads request headers; outside a request (scripts, jobs) write the row directly. */
async function writeAudit(ctx: AppContext, action: string, entityId: string, change: { before?: unknown; after?: unknown; reason?: string }) {
  try {
    await audit(ctx, action, "Employee", entityId, change);
  } catch (e) {
    if (!(e instanceof Error) || !/outside a request scope|headers/i.test(e.message)) throw e;
    const j = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    await prisma.auditLog.create({
      data: { tenantId: ctx.tenant.id, userId: ctx.user.id, action, entityType: "Employee", entityId, beforeJson: j(change.before), afterJson: j(change.after), reason: change.reason, channel: "JOB" },
    });
  }
}

const nul = (v: string | undefined | null) => (v === undefined || v === null || v.trim() === "" ? null : v.trim());
const toDate = (s: string | undefined | null) => (s ? new Date(`${s}T00:00:00Z`) : null);
const dayBefore = (d: Date) => new Date(d.getTime() - 24 * 3600 * 1000);
const addMonths = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, d.getUTCDate()));
/** Today's calendar date in IST as YYYY-MM-DD. */
export function todayIST(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
const fmt = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** Statuses that count as "in the company" for managers, teams and the plain directory. */
const LIVE: EmployeeStatus[] = ["ACTIVE", "ON_NOTICE", "INVITED"];

function cleanAddress(a: AddressInput | undefined | null): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (!a) return Prisma.DbNull;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(a)) if (typeof v === "string" && v.trim()) out[k] = v.trim();
  return Object.keys(out).length ? out : Prisma.DbNull;
}

/** Diff of two flat objects (only keys whose values differ), for audit before/after. */
function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    const x = JSON.stringify(before[k] ?? null);
    const y = JSON.stringify(after[k] ?? null);
    if (x !== y) {
      b[k] = before[k] ?? null;
      a[k] = after[k] ?? null;
    }
  }
  return { before: b, after: a, changed: Object.keys(a).length > 0 };
}

async function loadEmployee(ctx: AppContext, id: string) {
  const emp = await prisma.employee.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!emp) throw new EmployeeServiceError("We couldn't find this employee.", undefined, 404);
  return emp;
}

/** May the actor see everyone, including drafts and exited people? */
function seesAllStatuses(ctx: AppContext) {
  return can(ctx.roles, "employee.view.all") || ctx.roles.includes("AUDITOR");
}

// ─── Masters for pickers ───────────────────────────────────────────────────

export async function getEmployeeMasters(ctx: AppContext) {
  const t = ctx.tenant.id;
  const [legalEntities, branches, departments, designations, grades, employmentTypes, costCentres, exitReasons] = await Promise.all([
    prisma.legalEntity.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true, tradeName: true, isDefault: true }, orderBy: [{ isDefault: "desc" }, { name: "asc" }] }),
    prisma.branch.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true, code: true, legalEntityId: true, stateCode: true }, orderBy: { name: "asc" } }),
    prisma.department.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true, parentId: true }, orderBy: { name: "asc" } }),
    prisma.designation.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true, level: true, defaultGradeId: true }, orderBy: [{ level: "asc" }, { name: "asc" }] }),
    prisma.grade.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true }, orderBy: { rank: "asc" } }),
    prisma.employmentType.findMany({
      where: { tenantId: t, isActive: true },
      select: { id: true, name: true, pfDefault: true, esiDefault: true, defaultProbationMonths: true, noticeDays: true },
      orderBy: { name: "asc" },
    }),
    prisma.costCentre.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, code: true, name: true, legalEntityId: true }, orderBy: { code: "asc" } }),
    prisma.exitReason.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true, category: true }, orderBy: { name: "asc" } }),
  ]);
  return {
    legalEntities,
    branches: branches.map((b) => ({ ...b, stateName: STATE_BY_CODE[b.stateCode]?.name ?? b.stateCode, statePT: STATE_BY_CODE[b.stateCode]?.pt ?? false })),
    departments,
    designations,
    grades,
    employmentTypes,
    costCentres,
    exitReasons,
  };
}
export type EmployeeMasters = Awaited<ReturnType<typeof getEmployeeMasters>>;

export type ManagerOption = { id: string; name: string; code: string; designation: string | null };

/** People who can be picked as a manager: active, invited or on notice. */
export async function listManagerOptions(ctx: AppContext): Promise<ManagerOption[]> {
  need(ctx, ["employee.manage", "hierarchy.manage"]);
  const rows = await prisma.employee.findMany({
    where: { tenantId: ctx.tenant.id, status: { in: LIVE } },
    select: { id: true, fullName: true, code: true, designation: { select: { name: true } } },
    orderBy: { fullName: "asc" },
  });
  return rows.map((r) => ({ id: r.id, name: r.fullName, code: r.code, designation: r.designation?.name ?? null }));
}

// ─── Directory ─────────────────────────────────────────────────────────────

export const DIRECTORY_PAGE_SIZE = 50;

export function directoryWhere(ctx: AppContext, p: DirectoryParams): Prisma.EmployeeWhereInput {
  const all = seesAllStatuses(ctx);
  const and: Prisma.EmployeeWhereInput[] = [{ tenantId: ctx.tenant.id }];

  // Status: admins default to Active and may filter any status; everyone else sees live people only.
  if (all) {
    const s = p.status ?? "ACTIVE";
    if (s === "ALL") {
      /* every status */
    } else if (s === "CURRENT") and.push({ status: { not: "EXITED" } });
    else if ((["DRAFT", "INVITED", "ACTIVE", "ON_NOTICE", "EXITED"] as string[]).includes(s)) and.push({ status: s as EmployeeStatus });
    else and.push({ status: "ACTIVE" });
  } else {
    and.push({ status: { in: LIVE } });
  }

  if (p.department) and.push({ departmentId: p.department });
  if (p.branch) and.push({ branchId: p.branch });
  if (p.designation) and.push({ designationId: p.designation });
  if (p.entity) and.push({ legalEntityId: p.entity });
  if (p.type) and.push({ employmentTypeId: p.type });
  // Machine ID gaps are an HR worklist; others just get the plain list.
  if (p.missing === "biometric" && can(ctx.roles, "employee.view.all")) and.push(missingMachineIdWhere(toDate(todayIST())!));

  if (p.q) {
    const q = p.q.trim();
    const or: Prisma.EmployeeWhereInput[] = [
      { fullName: { contains: q, mode: "insensitive" } },
      { preferredName: { contains: q, mode: "insensitive" } },
      { code: { contains: q, mode: "insensitive" } },
      { biometricCode: { equals: q, mode: "insensitive" } },
      { workEmail: { contains: q, mode: "insensitive" } },
      { designation: { name: { contains: q, mode: "insensitive" } } },
      { department: { name: { contains: q, mode: "insensitive" } } },
    ];
    // Mobile and personal email are personal contact details: searchable only by people who see them for everyone.
    if (can(ctx.roles, "employee.view.all")) {
      const digits = q.replace(/\D/g, "");
      if (digits.length >= 4) or.push({ mobile: { contains: digits } });
      or.push({ personalEmail: { contains: q, mode: "insensitive" } });
    }
    and.push({ OR: or });
  }
  return { AND: and };
}

export function directoryOrder(sort: string | undefined): Prisma.EmployeeOrderByWithRelationInput[] {
  switch (sort) {
    case "-name":
      return [{ fullName: "desc" }];
    case "code":
      return [{ code: "asc" }];
    case "-doj":
      return [{ dateOfJoining: { sort: "desc", nulls: "last" } }, { fullName: "asc" }];
    case "doj":
      return [{ dateOfJoining: { sort: "asc", nulls: "last" } }, { fullName: "asc" }];
    case "department":
      return [{ department: { name: "asc" } }, { fullName: "asc" }];
    default:
      return [{ fullName: "asc" }];
  }
}

const directorySelect = {
  id: true,
  code: true,
  fullName: true,
  preferredName: true,
  photoUrl: true,
  status: true,
  workEmail: true,
  mobile: true,
  biometricCode: true,
  dateOfJoining: true,
  designation: { select: { name: true } },
  department: { select: { name: true } },
  branch: { select: { name: true } },
  legalEntity: { select: { name: true, tradeName: true } },
  employmentType: { select: { name: true } },
  reportingManager: { select: { id: true, fullName: true } },
} satisfies Prisma.EmployeeSelect;

export type DirectoryRow = {
  id: string;
  code: string;
  name: string;
  preferredName: string | null;
  photoUrl: string | null;
  designation: string | null;
  department: string | null;
  branch: string | null;
  workEmail: string | null;
  /** Machine ID (user ID on the biometric machine); only with deeper access. */
  machineId: string | null;
  access: ProfileAccess;
  /** Shown only to people who may know it (an unannounced notice period is confidential). */
  status: EmployeeStatus | null;
  mobile: string | null;
  dateOfJoining: Date | null;
  employmentType: string | null;
  legalEntity: string | null;
  manager: { id: string; name: string } | null;
};

function toDirectoryRow(ctx: AppContext, e: Prisma.EmployeeGetPayload<{ select: typeof directorySelect }>): DirectoryRow {
  const access = profileAccess(ctx.actor, e.id);
  const deep = access !== "directory";
  return {
    id: e.id,
    code: e.code,
    name: e.fullName,
    preferredName: e.preferredName,
    photoUrl: e.photoUrl,
    designation: e.designation?.name ?? null,
    department: e.department?.name ?? null,
    branch: e.branch?.name ?? null,
    workEmail: e.workEmail,
    machineId: deep ? e.biometricCode : null,
    access,
    status: deep || seesAllStatuses(ctx) ? e.status : null,
    mobile: fieldAccess(ctx.actor, e.id, "personalContact") === "full" ? e.mobile : null,
    dateOfJoining: deep ? e.dateOfJoining : null,
    employmentType: deep ? (e.employmentType?.name ?? null) : null,
    legalEntity: deep ? (e.legalEntity.tradeName ?? e.legalEntity.name) : null,
    manager: e.reportingManager ? { id: e.reportingManager.id, name: e.reportingManager.fullName } : null,
  };
}

export async function listEmployees(ctx: AppContext, params: DirectoryParams) {
  need(ctx, ["directory.view", "employee.view.all", "employee.view.team"]);
  const where = directoryWhere(ctx, params);
  const page = Math.max(1, params.page ?? 1);
  const [total, rows] = await Promise.all([
    prisma.employee.count({ where }),
    prisma.employee.findMany({ where, select: directorySelect, orderBy: directoryOrder(params.sort), skip: (page - 1) * DIRECTORY_PAGE_SIZE, take: DIRECTORY_PAGE_SIZE }),
  ]);
  return {
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / DIRECTORY_PAGE_SIZE)),
    rows: rows.map((r) => toDirectoryRow(ctx, r)),
    canFilterStatus: seesAllStatuses(ctx),
    statusFilter: seesAllStatuses(ctx) ? (params.status ?? "ACTIVE") : null,
  };
}

export async function getDirectoryFilterOptions(ctx: AppContext) {
  need(ctx, ["directory.view", "employee.view.all", "employee.view.team"]);
  const t = ctx.tenant.id;
  const [departments, branches, designations, legalEntities, employmentTypes] = await Promise.all([
    prisma.department.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.branch.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.designation.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true }, orderBy: [{ level: "asc" }, { name: "asc" }] }),
    prisma.legalEntity.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true, tradeName: true }, orderBy: { name: "asc" } }),
    prisma.employmentType.findMany({ where: { tenantId: t, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return {
    departments,
    branches,
    designations,
    legalEntities: legalEntities.map((l) => ({ id: l.id, name: l.tradeName ?? l.name })),
    employmentTypes,
  };
}

/** CSV of the filtered directory. Sensitive values follow fieldAccess and are always masked (never PAN/bank in clear). */
export async function exportEmployeesCsv(ctx: AppContext, params: DirectoryParams): Promise<{ csv: string; count: number }> {
  need(ctx, "employee.view.all");
  const where = directoryWhere(ctx, params);
  const rows = await prisma.employee.findMany({
    where,
    orderBy: directoryOrder(params.sort),
    take: 5000,
    select: {
      ...directorySelect,
      gender: true,
      dateOfBirth: true,
      panLast4: true,
      aadhaarLast4: true,
      uan: true,
      esicIp: true,
      pfApplicable: true,
      esiApplicable: true,
      ptApplicable: true,
      workMode: true,
      dateOfExit: true,
      bankAccounts: { where: { isCurrent: true }, select: { accountLast4: true, ifsc: true, bankName: true }, take: 1 },
    },
  });
  const header = [
    "Employee ID", "Full name", "Preferred name", "Status", "Designation", "Department", "Branch", "Legal entity", "Employment type",
    "Work mode", "Date of joining", "Date of exit", "Reporting manager", "Work email", "Mobile", "Machine ID",
    "Date of birth", "Gender", "PAN", "Aadhaar", "UAN", "ESIC IP", "PF", "ESI", "PT", "Bank account", "IFSC", "Bank",
  ];
  const out: string[][] = [header];
  const yn = (b: boolean) => (b ? "Yes" : "No");
  for (const e of rows) {
    const a = ctx.actor;
    const personal = fieldAccess(a, e.id, "personal") === "full";
    const pan = fieldAccess(a, e.id, "pan");
    const aad = fieldAccess(a, e.id, "aadhaar");
    const uan = fieldAccess(a, e.id, "uanEsic");
    const bank = fieldAccess(a, e.id, "bank");
    const acct = e.bankAccounts[0];
    out.push([
      e.code, e.fullName, e.preferredName ?? "", LABELS.status[e.status], e.designation?.name ?? "", e.department?.name ?? "", e.branch?.name ?? "",
      e.legalEntity.tradeName ?? e.legalEntity.name, e.employmentType?.name ?? "", LABELS.workMode[e.workMode], fmt(e.dateOfJoining) ?? "",
      fmt(e.dateOfExit) ?? "", e.reportingManager?.fullName ?? "", e.workEmail ?? "",
      fieldAccess(a, e.id, "personalContact") === "full" ? (e.mobile ?? "") : "", e.biometricCode ?? "",
      personal ? (fmt(e.dateOfBirth) ?? "") : "", personal && e.gender ? LABELS.gender[e.gender] : "",
      pan !== "none" && e.panLast4 ? maskPan(e.panLast4) : "",
      aad !== "none" && e.aadhaarLast4 ? maskAadhaar(e.aadhaarLast4) : "",
      uan === "full" ? (e.uan ?? "") : uan === "masked" && e.uan ? maskAccount(e.uan.slice(-4)) : "",
      uan === "full" ? (e.esicIp ?? "") : uan === "masked" && e.esicIp ? maskAccount(e.esicIp.slice(-4)) : "",
      yn(e.pfApplicable), yn(e.esiApplicable), yn(e.ptApplicable),
      bank !== "none" && acct ? maskAccount(acct.accountLast4) : "",
      bank !== "none" && acct ? acct.ifsc : "",
      bank !== "none" && acct ? (acct.bankName ?? "") : "",
    ]);
  }
  const cell = (v: string) => {
    let s = v ?? "";
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "﻿" + out.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  await writeAudit(ctx, "employee.export", ctx.tenant.id, { after: { rows: rows.length, filters: params, masked: true } });
  return { csv, count: rows.length };
}

// ─── Add employee ──────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(4, "0");

async function suggestCode(tenantId: string, prefix: string, seq: number) {
  for (let i = 0; i < 50; i++) {
    const code = `${prefix}${pad(seq + i)}`;
    const taken = await prisma.employee.findFirst({ where: { tenantId, code }, select: { id: true } });
    if (!taken) return code;
  }
  return `${prefix}${pad(seq)}`;
}

/** Next free numeric biometric ID (device user IDs are usually numbers). */
async function suggestBiometric(tenantId: string, seq: number) {
  const rows = await prisma.employee.findMany({ where: { tenantId, biometricCode: { not: null } }, select: { biometricCode: true } });
  const nums = rows.map((r) => Number(r.biometricCode)).filter((n) => Number.isInteger(n) && n > 0);
  return String(nums.length ? Math.max(...nums) + 1 : seq);
}

export async function getAddEmployeeFormData(ctx: AppContext) {
  need(ctx, "employee.manage");
  const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: ctx.tenant.id }, select: { employeeCodePrefix: true, nextEmployeeSeq: true } });
  const [masters, managers, code, biometricCode] = await Promise.all([
    getEmployeeMasters(ctx),
    listManagerOptions(ctx),
    suggestCode(ctx.tenant.id, tenant.employeeCodePrefix, tenant.nextEmployeeSeq),
    suggestBiometric(ctx.tenant.id, tenant.nextEmployeeSeq),
  ]);
  return { masters, managers, suggestedCode: code, suggestedBiometric: biometricCode, today: todayIST() };
}

type RefInput = {
  legalEntityId: string;
  branchId: string;
  departmentId: string;
  designationId: string;
  gradeId?: string | null;
  employmentTypeId: string;
  costCentreId?: string | null;
  reportingManagerId?: string | null;
  dottedLineManagerId?: string | null;
};

/** Every id from the client must belong to this tenant (and be active). */
async function checkRefs(ctx: AppContext, r: RefInput, employeeId?: string) {
  const t = ctx.tenant.id;
  const fe: Record<string, string> = {};
  const [le, br, dep, des, gr, et, cc, mgr, dot] = await Promise.all([
    prisma.legalEntity.findFirst({ where: { id: r.legalEntityId, tenantId: t, isActive: true }, select: { id: true } }),
    prisma.branch.findFirst({ where: { id: r.branchId, tenantId: t, isActive: true }, select: { id: true, legalEntityId: true, stateCode: true } }),
    prisma.department.findFirst({ where: { id: r.departmentId, tenantId: t, isActive: true }, select: { id: true } }),
    prisma.designation.findFirst({ where: { id: r.designationId, tenantId: t, isActive: true }, select: { id: true, defaultGradeId: true } }),
    r.gradeId ? prisma.grade.findFirst({ where: { id: r.gradeId, tenantId: t }, select: { id: true } }) : null,
    prisma.employmentType.findFirst({ where: { id: r.employmentTypeId, tenantId: t, isActive: true } }),
    r.costCentreId ? prisma.costCentre.findFirst({ where: { id: r.costCentreId, tenantId: t }, select: { id: true } }) : null,
    r.reportingManagerId ? prisma.employee.findFirst({ where: { id: r.reportingManagerId, tenantId: t }, select: { id: true, status: true, fullName: true } }) : null,
    r.dottedLineManagerId ? prisma.employee.findFirst({ where: { id: r.dottedLineManagerId, tenantId: t }, select: { id: true, status: true, fullName: true } }) : null,
  ]);
  if (!le) fe.legalEntityId = "Choose an active legal entity";
  if (!br) fe.branchId = "Choose an active branch or site";
  else if (le && br.legalEntityId !== r.legalEntityId) fe.branchId = "This branch belongs to another legal entity";
  if (!dep) fe.departmentId = "Choose an active department";
  if (!des) fe.designationId = "Choose an active designation";
  if (r.gradeId && !gr) fe.gradeId = "Choose a grade from the list";
  if (!et) fe.employmentTypeId = "Choose an active employment type";
  if (r.costCentreId && !cc) fe.costCentreId = "Choose a cost centre from the list";
  if (r.reportingManagerId) {
    if (!mgr) fe.reportingManagerId = "Choose a manager from the list";
    else if (!LIVE.includes(mgr.status)) fe.reportingManagerId = `${mgr.fullName} isn't active, so they can't be a manager`;
    else if (employeeId && mgr.id === employeeId) fe.reportingManagerId = "Someone can't report to themselves";
  }
  if (r.dottedLineManagerId) {
    if (!dot) fe.dottedLineManagerId = "Choose a manager from the list";
    else if (!LIVE.includes(dot.status)) fe.dottedLineManagerId = `${dot.fullName} isn't active, so they can't be a manager`;
    else if (employeeId && dot.id === employeeId) fe.dottedLineManagerId = "Someone can't be their own dotted-line manager";
  }
  if (Object.keys(fe).length) throw new EmployeeServiceError("Some job details need fixing.", fe);
  return { branch: br!, designation: des!, employmentType: et! };
}

/** Duplicate checks (spec §4.4): code, biometric code, work email, mobile, UAN, PAN. */
async function checkDuplicates(
  ctx: AppContext,
  v: { code?: string | null; biometricCode?: string | null; workEmail?: string | null; mobile?: string | null; uan?: string | null; pan?: string | null },
  exceptId?: string,
) {
  const t = ctx.tenant.id;
  const not = exceptId ? { id: { not: exceptId } } : {};
  const fe: Record<string, string> = {};
  const who = (e: { fullName: string; code: string; status: EmployeeStatus }) => `${e.fullName} (${e.code}${e.status === "EXITED" ? ", exited" : ""})`;
  const sel = { fullName: true, code: true, status: true } as const;
  const [byCode, byBio, byEmail, byMobile, byUan] = await Promise.all([
    v.code ? prisma.employee.findFirst({ where: { tenantId: t, code: { equals: v.code, mode: "insensitive" }, ...not }, select: sel }) : null,
    v.biometricCode ? prisma.employee.findFirst({ where: { tenantId: t, biometricCode: v.biometricCode, ...not }, select: sel }) : null,
    v.workEmail ? prisma.employee.findFirst({ where: { tenantId: t, workEmail: { equals: v.workEmail, mode: "insensitive" }, ...not }, select: sel }) : null,
    v.mobile ? prisma.employee.findFirst({ where: { tenantId: t, mobile: v.mobile, ...not }, select: sel }) : null,
    v.uan ? prisma.employee.findFirst({ where: { tenantId: t, uan: v.uan, ...not }, select: sel }) : null,
  ]);
  if (byCode) fe.code = `This code already belongs to ${who(byCode)}. Codes are never reused.`;
  if (byBio) fe.biometricCode = `This Machine ID is already used by ${who(byBio)}`;
  if (byEmail) fe.workEmail = `This work email already belongs to ${who(byEmail)}`;
  if (byMobile) fe.mobile = `This mobile number already belongs to ${who(byMobile)}`;
  if (byUan) fe.uan = `This UAN already belongs to ${who(byUan)}`;
  if (v.pan) {
    const candidates = await prisma.employee.findMany({ where: { tenantId: t, panLast4: last4(v.pan), panEnc: { not: null }, ...not }, select: { ...sel, panEnc: true } });
    const hit = candidates.find((c) => {
      try {
        return decryptField(c.panEnc) === v.pan;
      } catch {
        return false;
      }
    });
    if (hit) fe.pan = `This PAN already belongs to ${who(hit)}`;
  }
  if (Object.keys(fe).length) throw new EmployeeServiceError("This person may already be in the system. Check the highlighted fields.", fe, 409);
}

export async function createEmployee(ctx: AppContext, input: unknown): Promise<{ id: string; code: string }> {
  need(ctx, "employee.manage");
  const v = parse(createEmployeeSchema, input);
  const refs = await checkRefs(ctx, {
    legalEntityId: v.legalEntityId,
    branchId: v.branchId,
    departmentId: v.departmentId,
    designationId: v.designationId,
    gradeId: nul(v.gradeId),
    employmentTypeId: v.employmentTypeId,
    reportingManagerId: nul(v.reportingManagerId),
  });

  const pan = nul(v.pan);
  const biometricCode = nul(v.biometricCode);
  await checkDuplicates(ctx, {
    code: v.codeEdited ? v.code : null,
    biometricCode,
    workEmail: nul(v.workEmail),
    mobile: v.mobile,
    uan: nul(v.uan),
    pan,
  });

  const doj = toDate(v.dateOfJoining)!;
  const et = refs.employmentType;
  const onProbation = et.defaultProbationMonths > 0;
  const gradeId = nul(v.gradeId) ?? refs.designation.defaultGradeId ?? null;
  const dept = await prisma.department.findFirst({ where: { id: v.departmentId, tenantId: ctx.tenant.id }, select: { costCentreId: true } });
  const hasBank = !!(v.bankAccountNumber && v.ifsc && v.bankHolderName);

  const created = await prisma.$transaction(async (tx) => {
    let code = v.code;
    if (!v.codeEdited) {
      // Allocate from the tenant sequence; skip any code someone typed by hand earlier.
      for (let i = 0; ; i++) {
        const t = await tx.tenant.update({ where: { id: ctx.tenant.id }, data: { nextEmployeeSeq: { increment: 1 } }, select: { nextEmployeeSeq: true, employeeCodePrefix: true } });
        code = `${t.employeeCodePrefix}${pad(t.nextEmployeeSeq - 1)}`;
        const taken = await tx.employee.findFirst({ where: { tenantId: ctx.tenant.id, code }, select: { id: true } });
        if (!taken) break;
        if (i > 50) throw new EmployeeServiceError("We couldn't pick a free employee code. Type one in and try again.", { code: "Type a code" });
      }
    }
    const emp = await tx.employee.create({
      data: {
        tenantId: ctx.tenant.id,
        code,
        biometricCode,
        fullName: v.fullName,
        preferredName: nul(v.preferredName),
        mobile: v.mobile,
        workEmail: nul(v.workEmail),
        gender: v.gender ? v.gender : null,
        dateOfBirth: toDate(nul(v.dateOfBirth)),
        dateOfJoining: doj,
        legalEntityId: v.legalEntityId,
        branchId: v.branchId,
        departmentId: v.departmentId,
        designationId: v.designationId,
        gradeId,
        employmentTypeId: v.employmentTypeId,
        costCentreId: dept?.costCentreId ?? null,
        reportingManagerId: nul(v.reportingManagerId),
        workMode: v.workMode,
        probationStatus: onProbation ? "ON_PROBATION" : "NOT_APPLICABLE",
        confirmationDueDate: onProbation ? addMonths(doj, et.defaultProbationMonths) : null,
        noticeDays: et.noticeDays,
        panEnc: pan ? encryptField(pan) : null,
        panLast4: pan ? last4(pan) : null,
        aadhaarLast4: nul(v.aadhaarLast4),
        uan: nul(v.uan),
        esicIp: nul(v.esicIp),
        pfApplicable: v.pfApplicable,
        esiApplicable: v.esiApplicable,
        ptApplicable: v.ptApplicable,
        status: v.status,
      },
    });
    // Machine ID history: punches are matched through these rows by date.
    if (biometricCode) {
      try {
        await openFirstIdentity(tx, ctx.tenant.id, emp.id, biometricCode, doj);
      } catch (err) {
        if (err instanceof IdentityConflict) throw new EmployeeServiceError(err.message, { biometricCode: err.message }, 409);
        throw err;
      }
    }
    if (hasBank) {
      await tx.employeeBankAccount.create({
        data: {
          employeeId: emp.id,
          holderName: v.bankHolderName!.trim(),
          accountNumberEnc: encryptField(v.bankAccountNumber!),
          accountLast4: last4(v.bankAccountNumber!),
          ifsc: v.ifsc!,
          bankName: nul(v.bankName),
          accountType: v.accountType,
          effectiveFrom: doj,
          isCurrent: true,
        },
      });
    }
    await tx.employeeJob.create({
      data: {
        tenantId: ctx.tenant.id,
        employeeId: emp.id,
        effectiveFrom: doj,
        changeType: "JOIN",
        legalEntityId: emp.legalEntityId,
        branchId: emp.branchId,
        departmentId: emp.departmentId,
        designationId: emp.designationId,
        gradeId: emp.gradeId,
        employmentTypeId: emp.employmentTypeId,
        costCentreId: emp.costCentreId,
        reportingManagerId: emp.reportingManagerId,
        workMode: emp.workMode,
        createdById: ctx.user.id,
      },
    });
    return emp;
  });

  await writeAudit(ctx, "employee.create", created.id, {
    after: {
      code: created.code,
      fullName: created.fullName,
      status: created.status,
      dateOfJoining: fmt(created.dateOfJoining),
      legalEntityId: created.legalEntityId,
      branchId: created.branchId,
      departmentId: created.departmentId,
      designationId: created.designationId,
      employmentTypeId: created.employmentTypeId,
      reportingManagerId: created.reportingManagerId,
      biometricCode: created.biometricCode,
      panLast4: created.panLast4,
      aadhaarLast4: created.aadhaarLast4,
      bankAccountLast4: hasBank ? last4(v.bankAccountNumber!) : null,
    },
  });
  return { id: created.id, code: created.code };
}

// ─── Profile ───────────────────────────────────────────────────────────────

type Address = { line1?: string; line2?: string; city?: string; district?: string; stateCode?: string; pincode?: string } | null;

export async function getEmployeeProfile(ctx: AppContext, id: string) {
  need(ctx, ["directory.view", "employee.view.all", "employee.view.team"]);
  const e = await prisma.employee.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      designation: { select: { name: true } },
      department: { select: { name: true } },
      branch: { select: { name: true, stateCode: true } },
      legalEntity: { select: { name: true, tradeName: true } },
      grade: { select: { name: true } },
      employmentType: { select: { name: true } },
      costCentre: { select: { code: true, name: true } },
      reportingManager: { select: { id: true, fullName: true, designation: { select: { name: true } } } },
      dottedLineManager: { select: { id: true, fullName: true, designation: { select: { name: true } } } },
      emergencyContacts: { orderBy: { name: "asc" } },
      bankAccounts: { orderBy: [{ isCurrent: "desc" }, { effectiveFrom: "desc" }] },
      user: { select: { id: true, isActive: true, lastLoginAt: true } },
    },
  });
  if (!e) return null;
  const isSelf = ctx.actor.employeeId === e.id;
  // Drafts and exited people are hidden from the plain directory and from team views.
  if (!isSelf && !seesAllStatuses(ctx) && !LIVE.includes(e.status)) return null;

  const a = ctx.actor;
  const access = profileAccess(a, e.id);
  const deep = access !== "directory";
  const full = access === "full";
  const directReportsCount = await prisma.employee.count({ where: { tenantId: ctx.tenant.id, reportingManagerId: e.id, status: { in: LIVE } } });

  const personalOk = full && fieldAccess(a, e.id, "personal") === "full";
  const contactOk = deep && fieldAccess(a, e.id, "personalContact") === "full";
  const panAccess = full ? fieldAccess(a, e.id, "pan") : "none";
  const aadhaarAccess = full ? fieldAccess(a, e.id, "aadhaar") : "none";
  const uanAccess = full ? fieldAccess(a, e.id, "uanEsic") : "none";
  const bankAccess = full ? fieldAccess(a, e.id, "bank") : "none";
  const branchState = e.branch?.stateCode ? STATE_BY_CODE[e.branch.stateCode] : undefined;

  let jobHistory: {
    id: string; changeType: string; effectiveFrom: Date; effectiveTo: Date | null; designation: string | null; department: string | null;
    branch: string | null; grade: string | null; employmentType: string | null; manager: string | null; workMode: string; reason: string | null; legalEntity: string;
  }[] = [];
  let reportingHistory: { id: string; lineType: string; oldManager: string | null; newManager: string | null; effectiveFrom: Date; status: string; reason: string | null }[] = [];
  if (deep) {
    const [jobs, lines] = await Promise.all([
      prisma.employeeJob.findMany({
        where: { tenantId: ctx.tenant.id, employeeId: e.id },
        orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
        include: {
          designation: { select: { name: true } },
          department: { select: { name: true } },
          branch: { select: { name: true } },
          grade: { select: { name: true } },
          employmentType: { select: { name: true } },
          legalEntity: { select: { name: true, tradeName: true } },
        },
      }),
      prisma.reportingLineChange.findMany({ where: { tenantId: ctx.tenant.id, employeeId: e.id }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }] }),
    ]);
    const ids = new Set<string>();
    for (const j of jobs) if (j.reportingManagerId) ids.add(j.reportingManagerId);
    for (const l of lines) {
      if (l.oldManagerId) ids.add(l.oldManagerId);
      if (l.newManagerId) ids.add(l.newManagerId);
    }
    const names = new Map(
      (await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, id: { in: [...ids] } }, select: { id: true, fullName: true } })).map((x) => [x.id, x.fullName]),
    );
    jobHistory = jobs.map((j) => ({
      id: j.id,
      changeType: j.changeType,
      effectiveFrom: j.effectiveFrom,
      effectiveTo: j.effectiveTo,
      designation: j.designation?.name ?? null,
      department: j.department?.name ?? null,
      branch: j.branch?.name ?? null,
      grade: j.grade?.name ?? null,
      employmentType: j.employmentType?.name ?? null,
      manager: j.reportingManagerId ? (names.get(j.reportingManagerId) ?? "—") : null,
      workMode: j.workMode,
      reason: j.reason,
      legalEntity: j.legalEntity.tradeName ?? j.legalEntity.name,
    }));
    reportingHistory = lines.map((l) => ({
      id: l.id,
      lineType: l.lineType,
      oldManager: l.oldManagerId ? (names.get(l.oldManagerId) ?? "—") : null,
      newManager: l.newManagerId ? (names.get(l.newManagerId) ?? "—") : null,
      effectiveFrom: l.effectiveFrom,
      status: l.status,
      reason: l.reason,
    }));
  }

  const currentBank = e.bankAccounts.find((b) => b.isCurrent) ?? null;
  const showStatus = deep || seesAllStatuses(ctx);

  return {
    id: e.id,
    code: e.code,
    fullName: e.fullName,
    preferredName: e.preferredName,
    photoUrl: e.photoUrl,
    status: showStatus ? e.status : null,
    isSelf,
    access,
    designation: e.designation?.name ?? null,
    department: e.department?.name ?? null,
    branch: e.branch?.name ?? null,
    workEmail: e.workEmail,
    manager: e.reportingManager ? { id: e.reportingManager.id, name: e.reportingManager.fullName, designation: e.reportingManager.designation?.name ?? null } : null,
    dottedManager: deep && e.dottedLineManager
      ? { id: e.dottedLineManager.id, name: e.dottedLineManager.fullName, designation: e.dottedLineManager.designation?.name ?? null }
      : null,
    directReportsCount,
    canEdit: can(ctx.roles, "employee.manage"),
    work: deep
      ? {
          legalEntity: e.legalEntity.tradeName ?? e.legalEntity.name,
          branchState: branchState?.name ?? null,
          employmentType: e.employmentType?.name ?? null,
          contractorName: e.contractorName,
          grade: e.grade?.name ?? null,
          workMode: e.workMode,
          costCentre: e.costCentre ? `${e.costCentre.code} · ${e.costCentre.name}` : null,
          dateOfJoining: e.dateOfJoining,
          probationStatus: e.probationStatus,
          confirmationDueDate: e.confirmationDueDate,
          confirmationDate: e.confirmationDate,
          noticeDays: e.noticeDays,
          dateOfExit: e.dateOfExit,
          biometricCode: e.biometricCode,
          hasLogin: full ? !!e.user : null,
        }
      : null,
    personal: personalOk
      ? {
          dateOfBirth: e.dateOfBirth,
          gender: e.gender,
          maritalStatus: e.maritalStatus,
          bloodGroup: e.bloodGroup,
          nationality: e.nationality,
          fatherOrSpouseName: e.fatherOrSpouseName,
          disabilityCategory: e.disabilityCategory,
          currentAddress: e.currentAddress as Address,
          permanentAddress: e.permanentAddress as Address,
        }
      : null,
    contact: contactOk
      ? {
          mobile: e.mobile,
          altMobile: e.altMobile,
          personalEmail: e.personalEmail,
          whatsappOptIn: e.whatsappOptIn,
          emergencyContacts: e.emergencyContacts.map((c) => ({ id: c.id, name: c.name, relationship: c.relationship, mobile: c.mobile })),
        }
      : null,
    statutory:
      full && (panAccess !== "none" || aadhaarAccess !== "none" || uanAccess !== "none")
        ? {
            pan: panAccess === "none" ? null : { masked: maskPan(e.panLast4), has: !!e.panEnc, canReveal: !!e.panEnc && revealAllowed(ctx, e.id, "pan") },
            aadhaar: aadhaarAccess === "none" ? null : maskAadhaar(e.aadhaarLast4),
            uan: uanAccess === "full" ? e.uan : uanAccess === "masked" && e.uan ? maskAccount(e.uan.slice(-4)) : uanAccess === "none" ? undefined : null,
            esicIp: uanAccess === "full" ? e.esicIp : uanAccess === "masked" && e.esicIp ? maskAccount(e.esicIp.slice(-4)) : uanAccess === "none" ? undefined : null,
            prevPfMemberId: uanAccess === "full" ? e.prevPfMemberId : undefined,
            pfMemberId: uanAccess === "full" ? e.pfMemberId : undefined,
            paymentMode: LABELS.paymentMode[e.bankAccounts?.[0]?.paymentMode ?? e.paymentMode ?? "BANK_TRANSFER"],
            pfApplicable: e.pfApplicable,
            esiApplicable: e.esiApplicable,
            ptApplicable: e.ptApplicable,
            vpfPercent: e.vpfPercent,
            vpfAmount: e.vpfAmountPaise == null ? null : Number(e.vpfAmountPaise) / 100,
            pfOption: e.pfOption,
            internationalWorker: e.internationalWorker,
            epsMember: e.epsMember,
            higherPension: e.higherPension,
            ptState: branchState ? { name: branchState.name, levies: branchState.pt } : null,
          }
        : null,
    bank:
      bankAccess === "none"
        ? null
        : {
            current: currentBank
              ? {
                  holderName: currentBank.holderName,
                  account: maskAccount(currentBank.accountLast4),
                  ifsc: currentBank.ifsc,
                  bankName: currentBank.bankName,
                  branchName: currentBank.branchName,
                  accountType: currentBank.accountType,
                  paymentMode: currentBank.paymentMode,
                  effectiveFrom: currentBank.effectiveFrom,
                }
              : null,
            previous: e.bankAccounts
              .filter((b) => !b.isCurrent)
              .map((b) => ({ id: b.id, account: maskAccount(b.accountLast4), bankName: b.bankName, ifsc: b.ifsc, effectiveFrom: b.effectiveFrom })),
            canReveal: !!currentBank && revealAllowed(ctx, e.id, "bank"),
          },
    jobHistory: deep ? jobHistory : null,
    reportingHistory: deep ? reportingHistory : null,
  };
}
export type EmployeeProfile = NonNullable<Awaited<ReturnType<typeof getEmployeeProfile>>>;

/** Reveal is allowed where rbac.canReveal says so (and the field isn't hidden); people may also reveal their own PAN. */
function revealAllowed(ctx: AppContext, employeeId: string, field: "pan" | "bank") {
  const fa = fieldAccess(ctx.actor, employeeId, field);
  if (fa === "none") return false;
  if (profileAccess(ctx.actor, employeeId) !== "full") return false;
  if (canReveal(ctx.actor, field)) return true;
  return field === "pan" && ctx.actor.employeeId === employeeId && fa === "full";
}

/** Decrypts PAN or the current bank account number for an allowed viewer and logs it. */
export async function revealEmployeeField(ctx: AppContext, employeeId: string, input: unknown): Promise<{ value: string }> {
  const v = parse(revealSchema, input);
  const emp = await loadEmployee(ctx, employeeId);
  if (!revealAllowed(ctx, emp.id, v.field)) throw new AuthError("You don't have access to see this value.", 403);
  const isSelf = ctx.actor.employeeId === emp.id;
  const reason = (v.reason ?? "").trim() || (isSelf ? "Viewed own record" : "");
  if (reason.length < 3) throw new EmployeeServiceError("Tell us briefly why you need to see this.", { reason: "Enter a short reason (at least 3 characters)" });

  let value: string | null = null;
  let tail: string | null = null;
  if (v.field === "pan") {
    value = decryptField(emp.panEnc);
    tail = emp.panLast4;
  } else {
    const acct = await prisma.employeeBankAccount.findFirst({ where: { employeeId: emp.id, isCurrent: true }, orderBy: { effectiveFrom: "desc" } });
    value = decryptField(acct?.accountNumberEnc);
    tail = acct?.accountLast4 ?? null;
  }
  if (!value) throw new EmployeeServiceError("There's no value saved for this field yet.", undefined, 404);
  await writeAudit(ctx, "employee.field.reveal", emp.id, { after: { field: v.field, last4: tail }, reason });
  return { value };
}

// ─── Edit: load ────────────────────────────────────────────────────────────

export async function getEmployeeForEdit(ctx: AppContext, id: string) {
  need(ctx, "employee.manage");
  const e = await prisma.employee.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    include: {
      emergencyContacts: { orderBy: { name: "asc" } },
      bankAccounts: { where: { isCurrent: true }, take: 1 },
      designation: { select: { name: true } },
      department: { select: { name: true } },
      branch: { select: { name: true, stateCode: true } },
    },
  });
  if (!e) return null;
  const [masters, managers, directReports, lastJob] = await Promise.all([
    getEmployeeMasters(ctx),
    listManagerOptions(ctx),
    prisma.employee.findMany({
      where: { tenantId: ctx.tenant.id, reportingManagerId: e.id, status: { not: "EXITED" } },
      select: { id: true, fullName: true, code: true },
      orderBy: { fullName: "asc" },
    }),
    prisma.employeeJob.findFirst({ where: { tenantId: ctx.tenant.id, employeeId: e.id }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }] }),
  ]);
  const addr = (j: unknown): AddressInput => {
    const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
    const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
    return { line1: s("line1"), line2: s("line2"), city: s("city"), district: s("district"), stateCode: s("stateCode"), pincode: s("pincode") };
  };
  const bankAccess = fieldAccess(ctx.actor, e.id, "bank");
  const bank = e.bankAccounts[0];
  return {
    id: e.id,
    code: e.code,
    fullName: e.fullName,
    status: e.status,
    designation: e.designation?.name ?? null,
    department: e.department?.name ?? null,
    branch: e.branch?.name ?? null,
    masters,
    managers: managers.filter((m) => m.id !== e.id),
    directReports,
    lastJobDate: fmt(lastJob?.effectiveFrom ?? e.dateOfJoining),
    today: todayIST(),
    personal: {
      fullName: e.fullName,
      preferredName: e.preferredName ?? "",
      dateOfBirth: fmt(e.dateOfBirth) ?? "",
      gender: e.gender ?? "",
      maritalStatus: e.maritalStatus ?? "",
      bloodGroup: e.bloodGroup ?? "",
      nationality: e.nationality ?? "",
      fatherOrSpouseName: e.fatherOrSpouseName ?? "",
      disabilityCategory: e.disabilityCategory ?? "",
    },
    contact: {
      mobile: e.mobile ?? "",
      altMobile: e.altMobile ?? "",
      personalEmail: e.personalEmail ?? "",
      workEmail: e.workEmail ?? "",
      whatsappOptIn: e.whatsappOptIn,
      currentAddress: addr(e.currentAddress),
      permanentAddress: addr(e.permanentAddress),
    },
    statutory: {
      panMasked: maskPan(e.panLast4),
      hasPan: !!e.panEnc,
      aadhaarLast4: e.aadhaarLast4 ?? "",
      uan: e.uan ?? "",
      prevPfMemberId: e.prevPfMemberId ?? "",
      pfMemberId: e.pfMemberId ?? "",
      paymentMode: bank?.paymentMode ?? e.paymentMode ?? "BANK_TRANSFER",
      esicIp: e.esicIp ?? "",
      pfApplicable: e.pfApplicable,
      esiApplicable: e.esiApplicable,
      ptApplicable: e.ptApplicable,
      vpfPercent: e.vpfPercent == null ? "" : String(e.vpfPercent),
      vpfMode: (e.vpfAmountPaise != null ? "AMOUNT" : e.vpfPercent != null ? "PERCENT" : "NONE") as "NONE" | "PERCENT" | "AMOUNT",
      vpfAmount: e.vpfAmountPaise == null ? "" : String(Number(e.vpfAmountPaise) / 100),
      pfOption: e.pfOption,
      internationalWorker: e.internationalWorker,
      epsMember: e.epsMember,
      higherPension: e.higherPension,
      ptState: e.branch?.stateCode ? { name: STATE_BY_CODE[e.branch.stateCode]?.name ?? e.branch.stateCode, levies: STATE_BY_CODE[e.branch.stateCode]?.pt ?? false } : null,
    },
    bank: {
      canEdit: bankAccess !== "none",
      current: bankAccess !== "none" && bank
        ? { holderName: bank.holderName, account: maskAccount(bank.accountLast4), ifsc: bank.ifsc, bankName: bank.bankName ?? "", accountType: bank.accountType, paymentMode: bank.paymentMode }
        : null,
    },
    emergencyContacts: e.emergencyContacts.map((c) => ({ name: c.name, relationship: c.relationship, mobile: c.mobile })),
    job: {
      legalEntityId: e.legalEntityId,
      branchId: e.branchId ?? "",
      departmentId: e.departmentId ?? "",
      designationId: e.designationId ?? "",
      gradeId: e.gradeId ?? "",
      employmentTypeId: e.employmentTypeId ?? "",
      costCentreId: e.costCentreId ?? "",
      reportingManagerId: e.reportingManagerId ?? "",
      dottedLineManagerId: e.dottedLineManagerId ?? "",
      workMode: e.workMode,
    },
    employment: {
      biometricCode: e.biometricCode ?? "",
      machineIdFrom: todayIST(),
      dateOfJoining: fmt(e.dateOfJoining) ?? "",
      probationStatus: e.probationStatus,
      confirmationDueDate: fmt(e.confirmationDueDate) ?? "",
      confirmationDate: fmt(e.confirmationDate) ?? "",
      noticeDays: e.noticeDays == null ? "" : String(e.noticeDays),
      contractorName: e.contractorName ?? "",
    },
    dateOfExit: fmt(e.dateOfExit),
  };
}
export type EmployeeEditData = NonNullable<Awaited<ReturnType<typeof getEmployeeForEdit>>>;

function assertEditable(emp: { status: EmployeeStatus }) {
  if (emp.status === "EXITED") throw new EmployeeServiceError("This person has exited. Their record is read-only.");
}

// ─── Edit: sections ────────────────────────────────────────────────────────

export async function updatePersonal(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const v = parse(personalSchema, input);
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  const data = {
    fullName: v.fullName,
    preferredName: nul(v.preferredName),
    dateOfBirth: toDate(nul(v.dateOfBirth)),
    gender: v.gender ? v.gender : null,
    maritalStatus: v.maritalStatus ? v.maritalStatus : null,
    bloodGroup: nul(v.bloodGroup),
    nationality: nul(v.nationality) ?? "Indian",
    fatherOrSpouseName: nul(v.fatherOrSpouseName),
    disabilityCategory: nul(v.disabilityCategory),
  };
  if (data.dateOfBirth && emp.dateOfJoining && data.dateOfBirth >= emp.dateOfJoining)
    throw new EmployeeServiceError("Check the date of birth.", { dateOfBirth: "Date of birth must be before the joining date" });
  const d = diff({ ...emp, dateOfBirth: fmt(emp.dateOfBirth) }, { ...data, dateOfBirth: fmt(data.dateOfBirth) });
  if (!d.changed) return;
  await prisma.employee.update({ where: { id: emp.id }, data });
  await writeAudit(ctx, "employee.update.personal", emp.id, { before: d.before, after: d.after });
}

export async function updateContact(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const v = parse(contactSchema, input);
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  await checkDuplicates(ctx, { mobile: v.mobile !== emp.mobile ? v.mobile : null, workEmail: nul(v.workEmail) !== emp.workEmail ? nul(v.workEmail) : null }, emp.id);
  const data = {
    mobile: v.mobile,
    altMobile: nul(v.altMobile),
    personalEmail: nul(v.personalEmail),
    workEmail: nul(v.workEmail),
    whatsappOptIn: v.whatsappOptIn,
    currentAddress: cleanAddress(v.currentAddress),
    permanentAddress: cleanAddress(v.permanentAddress),
  };
  const norm = (x: unknown) => (x === Prisma.DbNull ? null : x);
  const d = diff(
    { ...emp },
    { ...data, currentAddress: norm(data.currentAddress), permanentAddress: norm(data.permanentAddress) },
  );
  if (!d.changed) return;
  await prisma.employee.update({ where: { id: emp.id }, data });
  await writeAudit(ctx, "employee.update.contact", emp.id, { before: d.before, after: d.after });
}

export async function updateStatutory(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const v = parse(statutoryEditSchema, input);
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  const pan = nul(v.pan);
  await checkDuplicates(ctx, { uan: nul(v.uan) !== emp.uan ? nul(v.uan) : null, pan }, emp.id);
  const data: Prisma.EmployeeUpdateInput = {
    aadhaarLast4: nul(v.aadhaarLast4),
    uan: nul(v.uan),
    prevPfMemberId: nul(v.prevPfMemberId),
    pfMemberId: nul(v.pfMemberId),
    esicIp: nul(v.esicIp),
    pfApplicable: v.pfApplicable,
    esiApplicable: v.esiApplicable,
    ptApplicable: v.ptApplicable,
    vpfPercent: v.vpfMode === "PERCENT" && nul(v.vpfPercent) ? Number(v.vpfPercent) : null,
    vpfAmountPaise: v.vpfMode === "AMOUNT" && nul(v.vpfAmount) ? BigInt(Math.round(Number(v.vpfAmount) * 100)) : null,
    pfOption: v.pfOption,
    internationalWorker: v.internationalWorker,
    epsMember: v.epsMember,
    higherPension: v.epsMember ? v.higherPension : false,
  };
  let panAfter = emp.panLast4;
  if (pan) {
    data.panEnc = encryptField(pan);
    data.panLast4 = last4(pan);
    panAfter = last4(pan);
  } else if (v.clearPan) {
    data.panEnc = null;
    data.panLast4 = null;
    panAfter = null;
  }
  const curBank = await prisma.employeeBankAccount.findFirst({ where: { employeeId: emp.id, isCurrent: true }, orderBy: { effectiveFrom: "desc" }, select: { id: true, paymentMode: true } });
  const modeBefore = curBank?.paymentMode ?? emp.paymentMode ?? "BANK_TRANSFER";
  if (v.paymentMode) data.paymentMode = v.paymentMode;
  const before = { panLast4: emp.panLast4, aadhaarLast4: emp.aadhaarLast4, uan: emp.uan, prevPfMemberId: emp.prevPfMemberId, pfMemberId: emp.pfMemberId, paymentMode: modeBefore, esicIp: emp.esicIp, pfApplicable: emp.pfApplicable, esiApplicable: emp.esiApplicable, ptApplicable: emp.ptApplicable, vpfPercent: emp.vpfPercent,
    // BigInt can't go into audit JSON: compare and log rupees as strings.
    vpfAmount: emp.vpfAmountPaise == null ? null : (Number(emp.vpfAmountPaise) / 100).toFixed(2),
    pfOption: emp.pfOption, internationalWorker: emp.internationalWorker, epsMember: emp.epsMember, higherPension: emp.higherPension };
  const after = { ...data, panEnc: undefined, panLast4: panAfter } as Record<string, unknown>;
  delete after.panEnc;
  delete after.vpfAmountPaise;
  after.vpfAmount = data.vpfAmountPaise == null ? null : (Number(data.vpfAmountPaise) / 100).toFixed(2);
  const d = diff(before, after);
  // A re-entered identical PAN still counts as a change worth noting.
  if (!d.changed && !pan) return;
  await prisma.$transaction(async (tx) => {
    await tx.employee.update({ where: { id: emp.id }, data });
    if (v.paymentMode && curBank && curBank.paymentMode !== v.paymentMode) await tx.employeeBankAccount.update({ where: { id: curBank.id }, data: { paymentMode: v.paymentMode } });
  });
  await writeAudit(ctx, "employee.update.statutory", emp.id, { before: d.before, after: { ...d.after, ...(pan ? { panLast4: panAfter, panUpdated: true } : {}) } });
}

export async function addBankAccount(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const emp = await loadEmployee(ctx, id);
  if (fieldAccess(ctx.actor, emp.id, "bank") === "none") throw new AuthError("Your HR role doesn't include bank details. Ask an HR Admin who can see salary and bank details.", 403);
  assertEditable(emp);
  const v = parse(bankEditSchema, input);
  const prev = await prisma.employeeBankAccount.findFirst({ where: { employeeId: emp.id, isCurrent: true }, orderBy: { effectiveFrom: "desc" } });
  const created = await prisma.$transaction(async (tx) => {
    await tx.employeeBankAccount.updateMany({ where: { employeeId: emp.id, isCurrent: true }, data: { isCurrent: false } });
    return tx.employeeBankAccount.create({
      data: {
        employeeId: emp.id,
        holderName: v.holderName,
        accountNumberEnc: encryptField(v.accountNumber),
        accountLast4: last4(v.accountNumber),
        ifsc: v.ifsc,
        bankName: nul(v.bankName),
        branchName: nul(v.branchName),
        accountType: v.accountType,
        paymentMode: v.paymentMode,
        effectiveFrom: toDate(v.effectiveFrom)!,
        isCurrent: true,
      },
    });
  });
  await writeAudit(ctx, "employee.update.bank", emp.id, {
    before: prev ? { accountLast4: prev.accountLast4, ifsc: prev.ifsc, bankName: prev.bankName, holderName: prev.holderName } : null,
    after: { bankAccountId: created.id, accountLast4: created.accountLast4, ifsc: created.ifsc, bankName: created.bankName, holderName: created.holderName, effectiveFrom: fmt(created.effectiveFrom) },
  });
}

async function replaceContacts(ctx: AppContext, empId: string, input: unknown, action: string) {
  const v = parse(emergencyContactsSchema, input);
  const before = await prisma.emergencyContact.findMany({ where: { employeeId: empId }, select: { name: true, relationship: true, mobile: true }, orderBy: { name: "asc" } });
  await prisma.$transaction([
    prisma.emergencyContact.deleteMany({ where: { employeeId: empId } }),
    prisma.emergencyContact.createMany({ data: v.contacts.map((c) => ({ employeeId: empId, name: c.name, relationship: c.relationship, mobile: c.mobile })) }),
  ]);
  const masked = (cs: { name: string; relationship: string; mobile: string }[]) => cs.map((c) => ({ ...c, mobile: maskTail(c.mobile) }));
  await writeAudit(ctx, action, empId, { before: { contacts: masked(before) }, after: { contacts: masked(v.contacts) } });
}

export async function updateEmergencyContacts(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  await replaceContacts(ctx, emp.id, input, "employee.update.emergency");
}

export async function updateEmploymentDetails(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const v = parse(employmentDetailsSchema, input);
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  const biometricCode = nul(v.biometricCode);
  if (biometricCode && biometricCode !== emp.biometricCode) await checkDuplicates(ctx, { biometricCode }, emp.id);
  const doj = toDate(v.dateOfJoining)!;
  const dojChanged = fmt(doj) !== fmt(emp.dateOfJoining);
  if (dojChanged) {
    const laterJobs = await prisma.employeeJob.count({ where: { tenantId: ctx.tenant.id, employeeId: emp.id, changeType: { not: "JOIN" } } });
    if (laterJobs > 0)
      throw new EmployeeServiceError("The joining date can't move after job changes were recorded.", { dateOfJoining: "Job changes exist after joining. Ask support to correct the history." });
    if (emp.dateOfBirth && doj <= emp.dateOfBirth) throw new EmployeeServiceError("Check the joining date.", { dateOfJoining: "Joining date must be after the date of birth" });
  }
  const data = {
    biometricCode,
    dateOfJoining: doj,
    probationStatus: v.probationStatus,
    confirmationDueDate: toDate(nul(v.confirmationDueDate)),
    confirmationDate: toDate(nul(v.confirmationDate)),
    noticeDays: nul(v.noticeDays) ? Number(v.noticeDays) : null,
    contractorName: nul(v.contractorName),
  };
  const dates = (o: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(o).map(([k, x]) => [k, x instanceof Date ? fmt(x) : x]));
  const d = diff(dates({ ...emp }), dates(data));
  if (!d.changed) return;
  const machineIdChanged = biometricCode !== emp.biometricCode;
  // A changed Machine ID takes effect from a date (default today); earlier punches stay with the old ID.
  const machineIdFrom = machineIdChanged ? (nul(v.machineIdFrom) ?? todayIST()) : null;
  if (machineIdFrom && machineIdFrom < (fmt(doj) ?? machineIdFrom))
    throw new EmployeeServiceError("Check the Machine ID date.", { machineIdFrom: "Can't be before the date of joining" });
  if (machineIdFrom && machineIdFrom > todayIST()) throw new EmployeeServiceError("Check the Machine ID date.", { machineIdFrom: "Can't be in the future" });
  await prisma.$transaction(async (tx) => {
    await tx.employee.update({ where: { id: emp.id }, data });
    if (dojChanged) await tx.employeeJob.updateMany({ where: { tenantId: ctx.tenant.id, employeeId: emp.id, changeType: "JOIN" }, data: { effectiveFrom: doj } });
    if (machineIdFrom) {
      try {
        await changeMachineId(tx, { tenantId: ctx.tenant.id, employeeId: emp.id, newCode: biometricCode, effective: machineIdFrom });
      } catch (err) {
        if (err instanceof IdentityConflict) throw new EmployeeServiceError(err.message, { biometricCode: err.message }, 409);
        throw err;
      }
    }
  });
  await writeAudit(ctx, "employee.update.employment", emp.id, { before: d.before, after: { ...d.after, ...(machineIdFrom ? { machineIdFrom } : {}) } });
}

/** Effective-dated job change (spec §4.6.6): closes the current EmployeeJob row and opens a new one. */
export async function changeJob(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const v = parse(jobChangeSchema, input);
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  const eff = toDate(v.effectiveFrom)!;
  if (v.effectiveFrom > todayIST())
    throw new EmployeeServiceError("Future-dated changes aren't supported yet.", { effectiveFrom: "Pick today or an earlier date. Future-dated changes will come with the scheduler." });
  const last = await prisma.employeeJob.findFirst({ where: { tenantId: ctx.tenant.id, employeeId: emp.id }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }] });
  if (last && eff <= last.effectiveFrom)
    throw new EmployeeServiceError("The effective date overlaps the last change.", { effectiveFrom: `Pick a date after ${formatDate(last.effectiveFrom)}, the date of the last recorded change` });
  if (emp.dateOfJoining && eff < emp.dateOfJoining) throw new EmployeeServiceError("Check the effective date.", { effectiveFrom: "The change can't be before the joining date" });

  const next = {
    legalEntityId: v.legalEntityId,
    branchId: v.branchId,
    departmentId: v.departmentId,
    designationId: v.designationId,
    gradeId: nul(v.gradeId),
    employmentTypeId: v.employmentTypeId,
    costCentreId: nul(v.costCentreId),
    reportingManagerId: nul(v.reportingManagerId),
    dottedLineManagerId: nul(v.dottedLineManagerId),
    workMode: v.workMode,
  };
  await checkRefs(ctx, next, emp.id);
  const d = diff(emp as unknown as Record<string, unknown>, next);
  if (!d.changed) throw new EmployeeServiceError("Nothing has changed. Change at least one job detail.");

  if (next.reportingManagerId && next.reportingManagerId !== emp.reportingManagerId) {
    const edges = await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, status: { not: "EXITED" } }, select: { id: true, reportingManagerId: true } });
    if (wouldCreateCycle(edges.map((x) => ({ id: x.id, managerId: x.reportingManagerId })), emp.id, next.reportingManagerId))
      throw new EmployeeServiceError("That would create a reporting loop.", { reportingManagerId: "This person reports (directly or indirectly) to the employee you're editing" });
  }
  if (!next.reportingManagerId && emp.reportingManagerId)
    throw new EmployeeServiceError("Choose a reporting manager.", { reportingManagerId: "Every active employee needs a reporting manager (only the top person has none)" });

  await prisma.$transaction(async (tx) => {
    if (last) await tx.employeeJob.update({ where: { id: last.id }, data: { effectiveTo: dayBefore(eff) } });
    await tx.employeeJob.create({
      data: {
        tenantId: ctx.tenant.id,
        employeeId: emp.id,
        effectiveFrom: eff,
        changeType: v.changeType,
        legalEntityId: next.legalEntityId,
        branchId: next.branchId,
        departmentId: next.departmentId,
        designationId: next.designationId,
        gradeId: next.gradeId,
        employmentTypeId: next.employmentTypeId,
        costCentreId: next.costCentreId,
        reportingManagerId: next.reportingManagerId,
        functionalManagerId: next.dottedLineManagerId,
        workMode: next.workMode,
        reason: nul(v.reason),
        createdById: ctx.user.id,
      },
    });
    await tx.employee.update({ where: { id: emp.id }, data: next });
    if (next.reportingManagerId !== emp.reportingManagerId)
      await tx.reportingLineChange.create({
        data: { tenantId: ctx.tenant.id, employeeId: emp.id, lineType: "REPORTING", oldManagerId: emp.reportingManagerId, newManagerId: next.reportingManagerId, effectiveFrom: eff, status: "APPLIED", reason: nul(v.reason), createdById: ctx.user.id },
      });
    if (next.dottedLineManagerId !== emp.dottedLineManagerId)
      await tx.reportingLineChange.create({
        data: { tenantId: ctx.tenant.id, employeeId: emp.id, lineType: "DOTTED", oldManagerId: emp.dottedLineManagerId, newManagerId: next.dottedLineManagerId, effectiveFrom: eff, status: "APPLIED", reason: nul(v.reason), createdById: ctx.user.id },
      });
  });
  await writeAudit(ctx, "employee.job.change", emp.id, { before: d.before, after: { ...d.after, changeType: v.changeType, effectiveFrom: v.effectiveFrom }, reason: nul(v.reason) ?? undefined });
}

// ─── Status ────────────────────────────────────────────────────────────────

export async function activateEmployee(ctx: AppContext, id: string) {
  need(ctx, "employee.manage");
  const emp = await loadEmployee(ctx, id);
  if (emp.status !== "DRAFT" && emp.status !== "INVITED") throw new EmployeeServiceError(`Only draft or invited people can be activated. ${emp.fullName} is ${LABELS.status[emp.status].toLowerCase()}.`);
  const missing: string[] = [];
  if (!emp.branchId) missing.push("branch");
  if (!emp.departmentId) missing.push("department");
  if (!emp.designationId) missing.push("designation");
  if (!emp.employmentTypeId) missing.push("employment type");
  if (!emp.dateOfJoining) missing.push("date of joining");
  if (missing.length) throw new EmployeeServiceError(`Add the ${missing.join(", ")} before activating.`);
  await prisma.employee.update({ where: { id: emp.id }, data: { status: "ACTIVE" } });
  await writeAudit(ctx, "employee.activate", emp.id, { before: { status: emp.status }, after: { status: "ACTIVE" } });
}

export async function markOnNotice(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const v = parse(noticeSchema, input);
  const emp = await loadEmployee(ctx, id);
  if (emp.status !== "ACTIVE") throw new EmployeeServiceError("Only active employees can be put on notice.");
  const lwd = toDate(v.lastWorkingDay)!;
  if (emp.dateOfJoining && lwd < emp.dateOfJoining) throw new EmployeeServiceError("Check the date.", { lastWorkingDay: "Last working day can't be before the joining date" });
  let reasonName: string | null = null;
  if (nul(v.exitReasonId)) {
    const r = await prisma.exitReason.findFirst({ where: { id: v.exitReasonId!, tenantId: ctx.tenant.id, isActive: true } });
    if (!r) throw new EmployeeServiceError("Choose an exit reason from the list.", { exitReasonId: "Choose a reason from the list" });
    reasonName = r.name;
  }
  await prisma.employee.update({ where: { id: emp.id }, data: { status: "ON_NOTICE", dateOfExit: lwd } });
  await writeAudit(ctx, "employee.notice", emp.id, {
    before: { status: emp.status, dateOfExit: fmt(emp.dateOfExit) },
    after: { status: "ON_NOTICE", lastWorkingDay: v.lastWorkingDay, exitReasonId: nul(v.exitReasonId), exitReason: reasonName },
    reason: nul(v.note) ?? reasonName ?? undefined,
  });
}

/** Exit (spec §4.6.9). Blocked while the person still has direct reports; dotted lines to them are cleared. */
export async function exitEmployee(ctx: AppContext, id: string, input: unknown) {
  need(ctx, "employee.manage");
  const v = parse(exitSchema, input);
  const emp = await loadEmployee(ctx, id);
  if (emp.status === "EXITED") throw new EmployeeServiceError(`${emp.fullName} has already exited.`);
  if (emp.id === ctx.actor.employeeId) throw new EmployeeServiceError("You can't exit your own record. Ask another HR Admin.");
  const reports = await prisma.employee.findMany({
    where: { tenantId: ctx.tenant.id, reportingManagerId: emp.id, status: { not: "EXITED" } },
    select: { fullName: true },
    orderBy: { fullName: "asc" },
  });
  if (reports.length) {
    const names = reports.slice(0, 5).map((r) => r.fullName).join(", ") + (reports.length > 5 ? ` and ${reports.length - 5} more` : "");
    throw new EmployeeServiceError(
      `${emp.fullName} still has ${reports.length} direct report${reports.length > 1 ? "s" : ""} (${names}). Move them to another manager in Hierarchy first, then come back to record the exit.`,
    );
  }
  const reason = await prisma.exitReason.findFirst({ where: { id: v.exitReasonId, tenantId: ctx.tenant.id, isActive: true } });
  if (!reason) throw new EmployeeServiceError("Choose an exit reason from the list.", { exitReasonId: "Choose a reason from the list" });
  const doe = toDate(v.dateOfExit)!;
  if (emp.dateOfJoining && doe < emp.dateOfJoining) throw new EmployeeServiceError("Check the date.", { dateOfExit: "Last working day can't be before the joining date" });

  const dotted = await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id, dottedLineManagerId: emp.id }, select: { id: true } });
  await prisma.$transaction(async (tx) => {
    await tx.employee.update({ where: { id: emp.id }, data: { status: "EXITED", dateOfExit: doe, rehireEligible: v.rehireEligible } });
    const open = await tx.employeeJob.findFirst({ where: { tenantId: ctx.tenant.id, employeeId: emp.id, effectiveTo: null }, orderBy: { effectiveFrom: "desc" } });
    if (open && open.effectiveFrom <= doe) await tx.employeeJob.update({ where: { id: open.id }, data: { effectiveTo: doe } });
    for (const x of dotted) {
      await tx.employee.update({ where: { id: x.id }, data: { dottedLineManagerId: null } });
      await tx.reportingLineChange.create({
        data: { tenantId: ctx.tenant.id, employeeId: x.id, lineType: "DOTTED", oldManagerId: emp.id, newManagerId: null, effectiveFrom: doe, status: "APPLIED", reason: `${emp.fullName} exited`, createdById: ctx.user.id },
      });
    }
  });
  await writeAudit(ctx, "employee.exit", emp.id, {
    before: { status: emp.status, dateOfExit: fmt(emp.dateOfExit), rehireEligible: emp.rehireEligible },
    after: { status: "EXITED", dateOfExit: v.dateOfExit, exitReasonId: reason.id, exitReason: reason.name, category: reason.category, rehireEligible: v.rehireEligible, dottedLinesCleared: dotted.length },
    reason: nul(v.note) ?? reason.name,
  });
  return { dottedLinesCleared: dotted.length };
}

// ─── Self-service (/me) ────────────────────────────────────────────────────

function selfEmployeeId(ctx: AppContext) {
  if (!ctx.actor.employeeId) throw new EmployeeServiceError("Your sign-in isn't linked to an employee record.", undefined, 404);
  return ctx.actor.employeeId;
}

export async function getMySelfServiceValues(ctx: AppContext) {
  const id = selfEmployeeId(ctx);
  const e = await prisma.employee.findFirst({ where: { id, tenantId: ctx.tenant.id }, include: { emergencyContacts: { orderBy: { name: "asc" } } } });
  if (!e) return null;
  const o = (e.currentAddress && typeof e.currentAddress === "object" ? e.currentAddress : {}) as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
  return {
    preferredName: e.preferredName ?? "",
    bloodGroup: e.bloodGroup ?? "",
    personalEmail: e.personalEmail ?? "",
    currentAddress: { line1: s("line1"), line2: s("line2"), city: s("city"), district: s("district"), stateCode: s("stateCode"), pincode: s("pincode") },
    emergencyContacts: e.emergencyContacts.map((c) => ({ name: c.name, relationship: c.relationship, mobile: c.mobile })),
  };
}

export async function updateMyDetails(ctx: AppContext, input: unknown) {
  const id = selfEmployeeId(ctx);
  const v = parse(selfServiceSchema, input);
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  const data = {
    preferredName: nul(v.preferredName),
    bloodGroup: nul(v.bloodGroup),
    personalEmail: nul(v.personalEmail),
    currentAddress: cleanAddress(v.currentAddress),
  };
  const d = diff({ ...emp }, { ...data, currentAddress: data.currentAddress === Prisma.DbNull ? null : data.currentAddress });
  if (!d.changed) return;
  await prisma.employee.update({ where: { id: emp.id }, data });
  await writeAudit(ctx, "employee.self.update", emp.id, { before: d.before, after: d.after });
}

export async function updateMyEmergencyContacts(ctx: AppContext, input: unknown) {
  const id = selfEmployeeId(ctx);
  const emp = await loadEmployee(ctx, id);
  assertEditable(emp);
  await replaceContacts(ctx, emp.id, input, "employee.self.emergency");
}
