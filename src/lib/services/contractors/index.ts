// Contract labour services: contractors, workers, the monthly muster, wage
// sheets and the principal employer's checks. See src/lib/modules/contractors.ts
// for who may do what.
import "server-only";
import { z } from "zod";
import type { ContractAttendance, ContractWorker, Contractor, ContractWageSheet, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { CONTRACTORS_MANAGE, CONTRACTORS_MUSTER, CONTRACTORS_VIEW } from "@/lib/modules/contractors";
import { fail, NO_ACCESS, NOT_FOUND, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import { PATTERNS } from "@/lib/constants/india";
import { complianceChecks, daysInMonth, monthEnd, totalsOf, wageRow, MUSTER_CODES, type ComplianceCheck, type WageRow, type WageTotals } from "./wages";

// ─── Access ─────────────────────────────────────────────────────────────────

export const canManageContractors = (ctx: AppContext) => can(ctx.roles, CONTRACTORS_MANAGE);
export const canViewContractors = (ctx: AppContext) => canManageContractors(ctx) || can(ctx.roles, CONTRACTORS_VIEW);
export const isSiteSupervisor = (ctx: AppContext) => !canViewContractors(ctx) && can(ctx.roles, CONTRACTORS_MUSTER) && !!ctx.actor.employeeId;

export type ContractorAccess = { manage: boolean; view: boolean; muster: boolean };
export function contractorAccess(ctx: AppContext): ContractorAccess {
  const manage = canManageContractors(ctx);
  const view = canViewContractors(ctx);
  return { manage, view, muster: manage || isSiteSupervisor(ctx) };
}

/** Sites a supervisor manages; null means every site (HR, MD, payroll, auditor). */
export async function siteScope(ctx: AppContext): Promise<Set<string> | null> {
  if (canViewContractors(ctx)) return null;
  if (!isSiteSupervisor(ctx)) return new Set();
  const rows = await prisma.project.findMany({ where: { tenantId: ctx.tenant.id, managerEmployeeId: ctx.actor.employeeId! }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

// ─── Dates and small helpers ────────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const key = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const fromKey = (k: string) => new Date(`${k}T00:00:00.000Z`);
export const todayIST = (now = new Date()) => new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const thisMonthIST = () => todayIST().slice(0, 7);
const toPaise = (rupees: number) => BigInt(Math.round(rupees * 100));
const toRupees = (paise: bigint) => Number(paise) / 100;

const opt = <T extends z.ZodType>(s: T) => z.union([z.literal(""), s]).optional().transform((v) => (v ? (v as string) : null));
const txt = (max: number) => opt(z.string().trim().max(max, `Keep this under ${max} characters`));
const dateOpt = opt(z.string().regex(DATE_RE, "Enter a valid date"));

// ─── Contractors ────────────────────────────────────────────────────────────

export const contractorSchema = z.object({
  name: z.string().trim().min(2, "Enter the contractor's name").max(120),
  contactPerson: txt(80),
  mobile: opt(z.string().trim().regex(PATTERNS.mobile, "Enter a 10-digit mobile number")),
  email: opt(z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"))),
  address: txt(300),
  pan: opt(z.string().trim().toUpperCase().regex(PATTERNS.pan, "PAN looks like ABCDE1234F")),
  gstin: opt(z.string().trim().toUpperCase().regex(PATTERNS.gstin, "GSTIN is 15 characters, like 27ABCDE1234F1Z5")),
  pfCode: txt(30),
  esiCode: txt(30),
  licenceNumber: txt(60),
  licenceValidTo: dateOpt,
  licenceMaxWorkers: opt(z.string().regex(/^\d{1,5}$/, "Enter a whole number")),
  workOrderRef: txt(80),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
  note: txt(500),
});
export type ContractorInput = z.input<typeof contractorSchema>;

export type ContractorListItem = {
  id: string;
  name: string;
  contactPerson: string | null;
  mobile: string | null;
  status: Contractor["status"];
  licenceNumber: string | null;
  licenceValidTo: string | null;
  licenceMaxWorkers: number | null;
  activeWorkers: number;
  licence: "missing" | "expired" | "expiring" | "ok";
};

export function licenceState(c: { licenceNumber: string | null; licenceValidTo: Date | string | null }, today = todayIST()): ContractorListItem["licence"] {
  if (!c.licenceNumber) return "missing";
  const to = typeof c.licenceValidTo === "string" ? c.licenceValidTo : key(c.licenceValidTo);
  if (!to) return "ok";
  if (to < today) return "expired";
  const soon = fromKey(today);
  soon.setUTCDate(soon.getUTCDate() + 30);
  return to <= key(soon)! ? "expiring" : "ok";
}

export async function listContractors(ctx: AppContext): Promise<Result<ContractorListItem[]>> {
  const scope = await siteScope(ctx);
  if (scope && scope.size === 0) return canViewContractors(ctx) || isSiteSupervisor(ctx) ? ok([]) : fail(403, NO_ACCESS);
  const workerWhere: Prisma.ContractWorkerWhereInput = { status: "ACTIVE", ...(scope ? { projectId: { in: [...scope] } } : {}) };
  const rows = await prisma.contractor.findMany({
    where: { tenantId: ctx.tenant.id, ...(scope ? { workers: { some: workerWhere } } : {}) },
    include: { _count: { select: { workers: { where: workerWhere } } } },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
  return ok(
    rows.map((c) => ({
      id: c.id,
      name: c.name,
      contactPerson: c.contactPerson,
      mobile: c.mobile,
      status: c.status,
      licenceNumber: c.licenceNumber,
      licenceValidTo: key(c.licenceValidTo),
      licenceMaxWorkers: c.licenceMaxWorkers,
      activeWorkers: c._count.workers,
      licence: licenceState(c),
    })),
  );
}

function contractorData(d: z.output<typeof contractorSchema>) {
  return {
    name: d.name,
    contactPerson: d.contactPerson,
    mobile: d.mobile,
    email: d.email,
    address: d.address,
    pan: d.pan,
    gstin: d.gstin,
    pfCode: d.pfCode,
    esiCode: d.esiCode,
    licenceNumber: d.licenceNumber,
    licenceValidTo: d.licenceValidTo ? fromKey(d.licenceValidTo) : null,
    licenceMaxWorkers: d.licenceMaxWorkers ? Number(d.licenceMaxWorkers) : null,
    workOrderRef: d.workOrderRef,
    status: d.status,
    note: d.note,
  };
}

export async function saveContractor(ctx: AppContext, id: string | null, input: ContractorInput): Promise<Result<{ id: string }>> {
  if (!canManageContractors(ctx)) return fail(403, NO_ACCESS);
  const p = parse(contractorSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const clash = await prisma.contractor.findFirst({ where: { tenantId: T, name: { equals: p.data.name, mode: "insensitive" }, ...(id ? { NOT: { id } } : {}) } });
  if (clash) return fail(409, "A contractor with this name already exists.", { name: ["Already added"] });
  if (id) {
    const before = await prisma.contractor.findFirst({ where: { id, tenantId: T } });
    if (!before) return fail(404, NOT_FOUND);
    const after = await prisma.contractor.update({ where: { id }, data: contractorData(p.data) });
    await writeAudit(ctx, "contractor.update", "Contractor", id, { before, after });
    return ok({ id }, "Contractor saved");
  }
  const c = await prisma.contractor.create({ data: { ...contractorData(p.data), tenantId: T, createdById: ctx.actor.userId } });
  await writeAudit(ctx, "contractor.create", "Contractor", c.id, { after: c });
  return ok({ id: c.id }, "Contractor added");
}

// ─── Workers ────────────────────────────────────────────────────────────────

export const SKILL_LABEL: Record<ContractWorker["skill"], string> = {
  UNSKILLED: "Unskilled",
  SEMI_SKILLED: "Semi-skilled",
  SKILLED: "Skilled",
  HIGHLY_SKILLED: "Highly skilled",
};

export const workerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter the worker's name").max(120),
    fatherName: txt(120),
    gender: z.union([z.literal(""), z.enum(["MALE", "FEMALE", "OTHER"])]).optional().transform((v) => v || null),
    dateOfBirth: dateOpt,
    mobile: opt(z.string().trim().regex(PATTERNS.mobile, "Enter a 10-digit mobile number")),
    aadhaarLast4: opt(z.string().trim().regex(PATTERNS.aadhaarLast4, "Enter only the last 4 digits")),
    uan: opt(z.string().trim().regex(PATTERNS.uan, "UAN is 12 digits")),
    esicIp: opt(z.string().trim().regex(PATTERNS.esic, "ESIC IP number is 10 digits (or 17)")),
    skill: z.enum(["UNSKILLED", "SEMI_SKILLED", "SKILLED", "HIGHLY_SKILLED"]).default("UNSKILLED"),
    trade: txt(60),
    dailyWage: z.coerce.number({ message: "Enter the daily wage" }).positive("Enter the daily wage").max(100000, "That daily wage looks too high"),
    projectId: opt(z.string()),
    machineCode: opt(z.string().trim().regex(/^[A-Za-z0-9-]{1,20}$/, "Use the number shown on the attendance machine (letters, digits and -)")),
    startDate: z.string().regex(DATE_RE, "Enter the date they started"),
    endDate: dateOpt,
  })
  .refine((d) => !d.endDate || d.endDate >= d.startDate, { path: ["endDate"], message: "The last day can't be before the start date" });
export type WorkerInput = z.input<typeof workerSchema>;

export type WorkerItem = {
  id: string;
  code: string;
  fullName: string;
  fatherName: string | null;
  gender: ContractWorker["gender"];
  dateOfBirth: string | null;
  mobile: string | null;
  aadhaarLast4: string | null;
  uan: string | null;
  esicIp: string | null;
  skill: ContractWorker["skill"];
  trade: string | null;
  dailyWage: number;
  projectId: string | null;
  projectName: string | null;
  machineCode: string | null;
  startDate: string;
  endDate: string | null;
  status: ContractWorker["status"];
};

function toWorkerItem(w: ContractWorker, projects: Map<string, string>): WorkerItem {
  return {
    id: w.id,
    code: w.code,
    fullName: w.fullName,
    fatherName: w.fatherName,
    gender: w.gender,
    dateOfBirth: key(w.dateOfBirth),
    mobile: w.mobile,
    aadhaarLast4: w.aadhaarLast4,
    uan: w.uan,
    esicIp: w.esicIp,
    skill: w.skill,
    trade: w.trade,
    dailyWage: toRupees(w.dailyWagePaise),
    projectId: w.projectId,
    projectName: w.projectId ? (projects.get(w.projectId) ?? null) : null,
    machineCode: w.machineCode,
    startDate: key(w.startDate)!,
    endDate: key(w.endDate),
    status: w.status,
  };
}

async function projectNames(tenantId: string): Promise<Map<string, string>> {
  const rows = await prisma.project.findMany({ where: { tenantId }, select: { id: true, code: true, name: true } });
  return new Map(rows.map((p) => [p.id, `${p.name} (${p.code})`]));
}

export async function siteOptions(ctx: AppContext): Promise<{ value: string; label: string }[]> {
  const rows = await prisma.project.findMany({ where: { tenantId: ctx.tenant.id, status: "ACTIVE" }, select: { id: true, code: true, name: true }, orderBy: { name: "asc" } });
  return rows.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }));
}

export type ContractorDetail = {
  contractor: Omit<ContractorListItem, "activeWorkers"> & {
    email: string | null;
    address: string | null;
    pan: string | null;
    gstin: string | null;
    pfCode: string | null;
    esiCode: string | null;
    workOrderRef: string | null;
    note: string | null;
  };
  workers: WorkerItem[];
  sheets: { month: string; status: ContractWageSheet["status"]; gross: number | null }[];
};

export async function getContractor(ctx: AppContext, id: string): Promise<Result<ContractorDetail>> {
  const scope = await siteScope(ctx);
  if (scope && scope.size === 0) return fail(403, NO_ACCESS);
  const c = await prisma.contractor.findFirst({ where: { id, tenantId: ctx.tenant.id } });
  if (!c) return fail(404, NOT_FOUND);
  const workers = await prisma.contractWorker.findMany({
    where: { tenantId: ctx.tenant.id, contractorId: id, ...(scope ? { projectId: { in: [...scope] } } : {}) },
    orderBy: [{ status: "asc" }, { code: "asc" }],
  });
  if (scope && workers.length === 0) return fail(403, NO_ACCESS);
  const projects = await projectNames(ctx.tenant.id);
  const sheets = scope
    ? []
    : await prisma.contractWageSheet.findMany({ where: { tenantId: ctx.tenant.id, contractorId: id }, orderBy: { month: "desc" }, take: 24 });
  return ok({
    contractor: {
      id: c.id,
      name: c.name,
      contactPerson: c.contactPerson,
      mobile: c.mobile,
      status: c.status,
      licenceNumber: c.licenceNumber,
      licenceValidTo: key(c.licenceValidTo),
      licenceMaxWorkers: c.licenceMaxWorkers,
      licence: licenceState(c),
      email: c.email,
      address: c.address,
      pan: c.pan,
      gstin: c.gstin,
      pfCode: c.pfCode,
      esiCode: c.esiCode,
      workOrderRef: c.workOrderRef,
      note: c.note,
    },
    workers: workers.map((w) => toWorkerItem(w, projects)),
    sheets: sheets.map((s) => {
      const snap = s.snapshot as { totals?: WageTotals } | null;
      return { month: s.month, status: s.status, gross: snap?.totals?.gross ?? null };
    }),
  });
}

async function nextWorkerCode(db: Prisma.TransactionClient, tenantId: string): Promise<string> {
  const rows = await db.contractWorker.findMany({ where: { tenantId, code: { startsWith: "CW-" } }, select: { code: true } });
  const max = rows.reduce((m, r) => Math.max(m, Number(r.code.slice(3)) || 0), 0);
  return `CW-${String(max + 1).padStart(4, "0")}`;
}

function workerData(d: z.output<typeof workerSchema>) {
  return {
    fullName: d.fullName,
    fatherName: d.fatherName,
    gender: d.gender,
    dateOfBirth: d.dateOfBirth ? fromKey(d.dateOfBirth) : null,
    mobile: d.mobile,
    aadhaarLast4: d.aadhaarLast4,
    uan: d.uan,
    esicIp: d.esicIp,
    skill: d.skill,
    trade: d.trade,
    dailyWagePaise: toPaise(d.dailyWage),
    projectId: d.projectId,
    machineCode: d.machineCode,
    startDate: fromKey(d.startDate),
    endDate: d.endDate ? fromKey(d.endDate) : null,
    status: d.endDate && d.endDate < todayIST() ? ("LEFT" as const) : ("ACTIVE" as const),
  };
}

export async function saveWorker(ctx: AppContext, contractorId: string, id: string | null, input: WorkerInput): Promise<Result<{ id: string; code: string }>> {
  if (!canManageContractors(ctx)) return fail(403, NO_ACCESS);
  const p = parse(workerSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const c = await prisma.contractor.findFirst({ where: { id: contractorId, tenantId: T } });
  if (!c) return fail(404, NOT_FOUND);
  if (p.data.projectId && !(await prisma.project.findFirst({ where: { id: p.data.projectId, tenantId: T } }))) return fail(400, "Pick a site from the list.", { projectId: ["Pick a site from the list"] });
  if (p.data.machineCode) {
    const mc = p.data.machineCode;
    const other = await prisma.contractWorker.findFirst({ where: { tenantId: T, machineCode: mc, ...(id ? { NOT: { id } } : {}) }, select: { fullName: true, code: true } });
    if (other) return fail(409, `Machine number ${mc} is already on ${other.fullName} (${other.code}).`, { machineCode: ["Already on another worker"] });
    const emp = await prisma.employee.findFirst({ where: { tenantId: T, OR: [{ biometricCode: mc }, { biometricIdentities: { some: { ebioCode: mc, validTo: null } } }] }, select: { fullName: true } });
    if (emp) return fail(409, `Machine number ${mc} belongs to the employee ${emp.fullName}. Give the worker their own number on the machine.`, { machineCode: ["Belongs to an employee"] });
  }
  if (p.data.uan) {
    const dup = await prisma.contractWorker.findFirst({ where: { tenantId: T, uan: p.data.uan, status: "ACTIVE", ...(id ? { NOT: { id } } : {}) } });
    if (dup) return fail(409, `UAN ${p.data.uan} is already on ${dup.fullName} (${dup.code}).`, { uan: ["Already on another worker"] });
  }
  if (id) {
    const before = await prisma.contractWorker.findFirst({ where: { id, tenantId: T, contractorId } });
    if (!before) return fail(404, NOT_FOUND);
    const after = await prisma.contractWorker.update({ where: { id }, data: workerData(p.data) });
    await writeAudit(ctx, "contract-worker.update", "ContractWorker", id, { before, after });
    return ok({ id, code: after.code }, "Worker saved");
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const w = await prisma.$transaction(async (tx) => {
        const code = await nextWorkerCode(tx, T);
        return tx.contractWorker.create({ data: { ...workerData(p.data), tenantId: T, contractorId, code, createdById: ctx.actor.userId } });
      });
      await writeAudit(ctx, "contract-worker.create", "ContractWorker", w.id, { after: w });
      return ok({ id: w.id, code: w.code }, `${w.fullName} added as ${w.code}`);
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002" || attempt === 2) throw e;
    }
  }
  return fail(409, "Couldn't give the worker a code. Please try again.");
}

// ─── Muster and wage sheet ──────────────────────────────────────────────────

export type MusterWorker = { id: string; code: string; name: string; skill: ContractWorker["skill"]; trade: string | null; site: string | null; dailyWage: number; firstDay: number; lastDay: number; days: string[]; otHours: number };

export type MusterView = {
  contractor: { id: string; name: string };
  month: string;
  daysInMonth: number;
  weekdays: number[];
  workers: MusterWorker[];
  sheet: { status: ContractWageSheet["status"]; wagesPaidOn: string | null; pfChallanRef: string | null; esiChallanRef: string | null; note: string | null; verifiedBy: string | null; verifiedAt: string | null } | null;
  rows: WageRow[];
  totals: WageTotals;
  checks: ComplianceCheck[];
  canEditMuster: boolean;
  canVerify: boolean;
  showPay: boolean;
};

const monthSchema = z.string().regex(MONTH_RE, "Pick a month");

/** Workers on the contractor's roll for any part of the month, limited to the actor's sites. */
async function musterWorkers(ctx: AppContext, contractorId: string, month: string, scope: Set<string> | null) {
  const start = fromKey(`${month}-01`);
  const end = fromKey(monthEnd(month));
  return prisma.contractWorker.findMany({
    where: {
      tenantId: ctx.tenant.id,
      contractorId,
      startDate: { lte: end },
      OR: [{ endDate: null }, { endDate: { gte: start } }],
      ...(scope ? { projectId: { in: [...scope] } } : {}),
    },
    orderBy: { code: "asc" },
  });
}

/** Day numbers (1-based) a worker was on the roll in the month. */
function window(w: ContractWorker, month: string) {
  const n = daysInMonth(month);
  const s = key(w.startDate)!;
  const e = key(w.endDate);
  const first = s.slice(0, 7) === month ? Number(s.slice(8)) : 1;
  const last = e && e.slice(0, 7) === month ? Number(e.slice(8)) : n;
  return { first, last };
}

function normaliseDays(days: string[] | undefined, n: number, first: number, last: number): string[] {
  const out: string[] = [];
  for (let d = 1; d <= n; d++) {
    const v = (days?.[d - 1] ?? "").toUpperCase();
    out.push(d < first || d > last || !(MUSTER_CODES as readonly string[]).includes(v) ? "" : v);
  }
  return out;
}

function buildRows(workers: ContractWorker[], att: Map<string, ContractAttendance>, month: string) {
  const n = daysInMonth(month);
  return workers.map((w) => {
    const a = att.get(w.id);
    const { first, last } = window(w, month);
    const days = normaliseDays(a?.days, n, first, last);
    const otHours = a ? Number(a.otHours) : 0;
    return {
      worker: w,
      first,
      last,
      days,
      otHours,
      row: wageRow({ id: w.id, code: w.code, name: w.fullName, dailyWage: toRupees(w.dailyWagePaise), uan: w.uan, esicIp: w.esicIp, days, otHours }, month),
    };
  });
}

export async function getMuster(ctx: AppContext, contractorId: string, month: string): Promise<Result<MusterView>> {
  const m = parse(monthSchema, month);
  if (!m.ok) return m;
  const scope = await siteScope(ctx);
  if (scope && scope.size === 0) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const c = await prisma.contractor.findFirst({ where: { id: contractorId, tenantId: T } });
  if (!c) return fail(404, NOT_FOUND);
  const workers = await musterWorkers(ctx, contractorId, month, scope);
  if (scope && workers.length === 0) return fail(403, NO_ACCESS);
  const [att, sheet, projects] = await Promise.all([
    prisma.contractAttendance.findMany({ where: { tenantId: T, month, workerId: { in: workers.map((w) => w.id) } } }),
    prisma.contractWageSheet.findUnique({ where: { tenantId_contractorId_month: { tenantId: T, contractorId, month } } }),
    projectNames(T),
  ]);
  const built = buildRows(workers, new Map(att.map((a) => [a.workerId, a])), month);
  const verified = sheet?.status === "VERIFIED";
  const snap = verified ? (sheet!.snapshot as { rows?: WageRow[]; totals?: WageTotals }) : null;
  const rows = snap?.rows ?? built.map((b) => b.row);
  const totals = snap?.totals ?? totalsOf(rows);
  const n = daysInMonth(month);
  const verifier = sheet?.verifiedById ? await prisma.user.findUnique({ where: { id: sheet.verifiedById }, select: { name: true } }) : null;
  const showPay = canViewContractors(ctx);
  return ok({
    contractor: { id: c.id, name: c.name },
    month,
    daysInMonth: n,
    weekdays: Array.from({ length: n }, (_, i) => fromKey(`${month}-${String(i + 1).padStart(2, "0")}`).getUTCDay()),
    workers: built.map((b) => ({
      id: b.worker.id,
      code: b.worker.code,
      name: b.worker.fullName,
      skill: b.worker.skill,
      trade: b.worker.trade,
      site: b.worker.projectId ? (projects.get(b.worker.projectId) ?? null) : null,
      dailyWage: showPay ? toRupees(b.worker.dailyWagePaise) : 0,
      firstDay: b.first,
      lastDay: b.last,
      days: b.days,
      otHours: b.otHours,
    })),
    sheet: sheet
      ? { status: sheet.status, wagesPaidOn: key(sheet.wagesPaidOn), pfChallanRef: sheet.pfChallanRef, esiChallanRef: sheet.esiChallanRef, note: sheet.note, verifiedBy: verifier?.name ?? null, verifiedAt: sheet.verifiedAt?.toISOString() ?? null }
      : null,
    rows: showPay ? rows : [],
    totals: showPay ? totals : totalsOf([]),
    checks: showPay
      ? complianceChecks({
          month,
          today: todayIST(),
          licenceNumber: c.licenceNumber,
          licenceValidTo: key(c.licenceValidTo),
          licenceMaxWorkers: c.licenceMaxWorkers,
          totals,
          wagesPaidOn: key(sheet?.wagesPaidOn),
          pfChallanRef: sheet?.pfChallanRef ?? null,
          esiChallanRef: sheet?.esiChallanRef ?? null,
        })
      : [],
    canEditMuster: !verified && (canManageContractors(ctx) || isSiteSupervisor(ctx)),
    canVerify: canManageContractors(ctx),
    showPay,
  });
}

const musterSchema = z.object({
  entries: z
    .array(
      z.object({
        workerId: z.string().min(1),
        days: z.array(z.string().max(1)).max(31),
        otHours: z.coerce.number().min(0, "Overtime can't be negative").max(200, "That's more overtime than a month allows"),
      }),
    )
    .max(2000),
});
export type MusterInput = z.input<typeof musterSchema>;

export async function saveMuster(ctx: AppContext, contractorId: string, month: string, input: MusterInput): Promise<Result<{ saved: number }>> {
  if (!canManageContractors(ctx) && !isSiteSupervisor(ctx)) return fail(403, NO_ACCESS);
  const m = parse(monthSchema, month);
  if (!m.ok) return m;
  const p = parse(musterSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const scope = await siteScope(ctx);
  const c = await prisma.contractor.findFirst({ where: { id: contractorId, tenantId: T } });
  if (!c) return fail(404, NOT_FOUND);
  const sheet = await prisma.contractWageSheet.findUnique({ where: { tenantId_contractorId_month: { tenantId: T, contractorId, month } } });
  if (sheet?.status === "VERIFIED") return fail(409, "This month's wage sheet is verified. Reopen it to change the muster.");
  const workers = new Map((await musterWorkers(ctx, contractorId, month, scope)).map((w) => [w.id, w]));
  const n = daysInMonth(month);
  let saved = 0;
  await prisma.$transaction(async (tx) => {
    for (const e of p.data.entries) {
      const w = workers.get(e.workerId);
      if (!w) continue; // not on this roll or not on the actor's sites
      const { first, last } = window(w, month);
      const days = normaliseDays(e.days, n, first, last);
      const otHours = Math.round(e.otHours * 100) / 100;
      // Days the machine filled stay the machine's only while nobody changes them.
      const prev = await tx.contractAttendance.findUnique({ where: { workerId_month: { workerId: w.id, month } }, select: { days: true, machineDays: true } });
      const machineDays = (prev?.machineDays ?? []).filter((d) => days[d - 1] !== "" && days[d - 1] === (prev?.days[d - 1] ?? ""));
      await tx.contractAttendance.upsert({
        where: { workerId_month: { workerId: w.id, month } },
        create: { tenantId: T, workerId: w.id, month, days, otHours, updatedById: ctx.actor.userId },
        update: { days, otHours, machineDays, updatedById: ctx.actor.userId },
      });
      saved++;
    }
  });
  await writeAudit(ctx, "contract-muster.save", "Contractor", contractorId, { after: { month, workers: saved } });
  return ok({ saved }, saved === 1 ? "Muster saved for 1 worker" : `Muster saved for ${saved} workers`);
}

const sheetFactsSchema = z.object({
  wagesPaidOn: dateOpt,
  pfChallanRef: txt(60),
  esiChallanRef: txt(60),
  note: txt(500),
});
export type SheetFactsInput = z.input<typeof sheetFactsSchema>;

export async function saveSheetFacts(ctx: AppContext, contractorId: string, month: string, input: SheetFactsInput): Promise<Result<undefined>> {
  if (!canManageContractors(ctx)) return fail(403, NO_ACCESS);
  const m = parse(monthSchema, month);
  if (!m.ok) return m;
  const p = parse(sheetFactsSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const c = await prisma.contractor.findFirst({ where: { id: contractorId, tenantId: T } });
  if (!c) return fail(404, NOT_FOUND);
  if (p.data.wagesPaidOn && p.data.wagesPaidOn < `${month}-01`) return fail(400, "Wages can't be paid before the month starts.", { wagesPaidOn: ["Too early"] });
  const data = { wagesPaidOn: p.data.wagesPaidOn ? fromKey(p.data.wagesPaidOn) : null, pfChallanRef: p.data.pfChallanRef, esiChallanRef: p.data.esiChallanRef, note: p.data.note };
  const after = await prisma.contractWageSheet.upsert({
    where: { tenantId_contractorId_month: { tenantId: T, contractorId, month } },
    create: { tenantId: T, contractorId, month, ...data },
    update: data,
  });
  await writeAudit(ctx, "contract-wagesheet.facts", "ContractWageSheet", after.id, { after: data });
  return ok(undefined, "Saved");
}

export async function verifySheet(ctx: AppContext, contractorId: string, month: string): Promise<Result<undefined>> {
  if (!canManageContractors(ctx)) return fail(403, NO_ACCESS);
  const view = await getMuster(ctx, contractorId, month);
  if (!view.ok) return view;
  if (view.data.sheet?.status === "VERIFIED") return fail(409, "This wage sheet is already verified.");
  if (view.data.totals.workers === 0) return fail(400, "Mark the muster before you verify the wage sheet.");
  const T = ctx.tenant.id;
  const snapshot = { rows: view.data.rows, totals: view.data.totals, checks: view.data.checks } as unknown as Prisma.InputJsonValue;
  const sheet = await prisma.contractWageSheet.upsert({
    where: { tenantId_contractorId_month: { tenantId: T, contractorId, month } },
    create: { tenantId: T, contractorId, month, status: "VERIFIED", snapshot, verifiedById: ctx.actor.userId, verifiedAt: new Date() },
    update: { status: "VERIFIED", snapshot, verifiedById: ctx.actor.userId, verifiedAt: new Date() },
  });
  await writeAudit(ctx, "contract-wagesheet.verify", "ContractWageSheet", sheet.id, { after: view.data.totals });
  const problems = view.data.checks.filter((x) => x.tone === "problem").length;
  return ok(undefined, problems ? `Verified, with ${problems} ${problems === 1 ? "problem" : "problems"} noted` : "Wage sheet verified");
}

export async function reopenSheet(ctx: AppContext, contractorId: string, month: string): Promise<Result<undefined>> {
  if (!canManageContractors(ctx)) return fail(403, NO_ACCESS);
  const T = ctx.tenant.id;
  const sheet = await prisma.contractWageSheet.findUnique({ where: { tenantId_contractorId_month: { tenantId: T, contractorId, month } } });
  if (!sheet || sheet.status !== "VERIFIED") return fail(409, "This wage sheet isn't verified.");
  await prisma.contractWageSheet.update({ where: { id: sheet.id }, data: { status: "DRAFT", verifiedById: null, verifiedAt: null } });
  await writeAudit(ctx, "contract-wagesheet.reopen", "ContractWageSheet", sheet.id, { before: sheet.snapshot });
  return ok(undefined, "Reopened. The muster can be changed again.");
}

/** Everything the registers export needs, read with the same access rules. */
export async function registerData(ctx: AppContext, contractorId: string, month: string) {
  if (!canViewContractors(ctx)) return fail(403, NO_ACCESS);
  const view = await getMuster(ctx, contractorId, month);
  if (!view.ok) return view;
  const c = await prisma.contractor.findFirstOrThrow({ where: { id: contractorId, tenantId: ctx.tenant.id } });
  const workers = await prisma.contractWorker.findMany({ where: { tenantId: ctx.tenant.id, contractorId }, orderBy: { code: "asc" } });
  const projects = await projectNames(ctx.tenant.id);
  return ok({ view: view.data, contractor: c, workers: workers.map((w) => toWorkerItem(w, projects)), company: ctx.tenant.name });
}
