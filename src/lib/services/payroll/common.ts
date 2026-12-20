// Payroll module: shared helpers (access, money, months, engine context, employee profiles).
import "server-only";
import type { PaymentMode, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { can } from "@/lib/rbac";
import { decryptField } from "@/lib/crypto";
import { fail } from "@/lib/services/org-common";
import {
  defaultRates,
  type CompanySettings,
  type ComponentRates,
  type EmployeeProfile,
  type SalarySegment,
} from "@/lib/payroll/engine";

// ─── Access ────────────────────────────────────────────────────────────────

export type PayrollAccess = {
  /** Prepare and run payroll, change structures and salaries. */
  run: boolean;
  /** See company payroll figures (runs, registers, salaries). */
  view: boolean;
  /** Approve runs and large revisions (MD). */
  approve: boolean;
  /** Read-only registers and statutory outputs (CA / auditor). */
  reports: boolean;
  /** Own payslips and tax. */
  self: boolean;
  /** HR Admin whose salary access is switched off. */
  salaryHidden: boolean;
};

export function payrollAccess(ctx: AppContext): PayrollAccess {
  const roles = ctx.roles;
  const salaryHidden = roles.includes("HR_ADMIN") && ctx.actor.hrCanSeeSalary === false && !roles.includes("PAYROLL_ADMIN") && !roles.includes("MD");
  const run = can(roles, "payroll.run") && !salaryHidden;
  const view = can(roles, "payroll.view") && !salaryHidden;
  return {
    run,
    view,
    approve: can(roles, "payroll.approve"),
    reports: can(roles, "reports.payroll") && !salaryHidden,
    self: can(roles, "payroll.self") && !!ctx.user.employeeId,
    salaryHidden,
  };
}

export const SALARY_HIDDEN =
  "Salary figures are switched off for your login. Ask the MD to turn on salary access if you need it.";

/** Company figures (view, approve or reports). */
export function canSeeCompanyPay(a: PayrollAccess) {
  return a.view || a.approve || a.reports;
}

export function noCompanyAccess(ctx: AppContext) {
  return payrollAccess(ctx).salaryHidden ? fail(403, SALARY_HIDDEN) : fail(403, "You don't have access to company payroll. Ask HR Admin if you need it.");
}

// ─── Money and months ──────────────────────────────────────────────────────

export const toPaise = (rupees: number) => BigInt(Math.round((rupees || 0) * 100));
export const toRupees = (paise: bigint | number | null | undefined) => (paise == null ? 0 : Number(paise) / 100);
export const r2 = (n: number) => Math.round(n * 100) / 100;

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function monthLabel(month: string, long = false) {
  const [y, m] = month.split("-").map(Number);
  return `${(long ? MONTHS_LONG : MONTHS)[m - 1]} ${y}`;
}
export function monthStart(month: string) {
  return new Date(`${month}-01T00:00:00.000Z`);
}
export function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0));
}
export function addMonths(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
export function monthOf(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
export const isoDate = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : undefined);

/** Indian financial year of a month: "2026-12" -> "2026-27". */
export function fiscalYear(month: string) {
  const [y, m] = month.split("-").map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}
export function fiscalMonths(month: string) {
  const fy = fiscalYear(month);
  const start = `${fy.slice(0, 4)}-04`;
  const out: string[] = [];
  for (let i = 0; i < 12; i++) out.push(addMonths(start, i));
  return out;
}

/** Current payroll month in IST. */
export function currentMonth(now = new Date()) {
  return monthOf(new Date(now.getTime() + 5.5 * 3600_000));
}

/** JSON-safe copy (BigInt to string, Date to ISO). */
export function jsonSafe<T>(v: T): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x))) as Prisma.InputJsonValue;
}

// ─── Engine settings ───────────────────────────────────────────────────────

/** Company settings for the engine, from the core PayrollSetting row (defaults when none). */
export async function engineSettings(tenantId: string): Promise<Partial<CompanySettings>> {
  const s = await prisma.payrollSetting.findUnique({ where: { tenantId } });
  if (!s) return {};
  const other = (s.otherSettings && typeof s.otherSettings === "object" ? s.otherSettings : {}) as Partial<CompanySettings>;
  return {
    ...other,
    unnamedAllowancesAs: s.unnamedAllowancesAs === "EXCLUSION" ? "exclusion" : "wage",
    includeGratuityInTotalFor50PctTest: s.includeGratuityInTotalFor50PctTest,
    esiWageBasis: s.esiWageBasis === "GROSS" ? "gross" : "labour_code_wages",
    dailyRateDivisor: s.dailyRateDivisor,
    noticeRecoveryWithin50PctCap: s.noticeRecoveryWithin50PctCap,
    pfWageBasis: s.pfWageBasis === "FULL" ? "full" : "capped",
    pfEmployerOnFullWagesToo: s.pfEmployerOnFullWagesToo,
    transferStateRule: s.transferStateRule === "MOST_DAYS" ? "most_days" : "month_end",
    esiCoverageFromPeriodStart: s.esiCoverageFromPeriodStart,
  };
}

export async function engineContext(tenantId: string) {
  return { rates: defaultRates(), settings: await engineSettings(tenantId) };
}

// ─── Approvers ─────────────────────────────────────────────────────────────

/** Employees who hold the MD role (final payroll approvers). */
export async function mdApproverIds(tenantId: string): Promise<string[]> {
  const rows = await prisma.userRole.findMany({
    where: { tenantId, role: "MD", revokedAt: null, user: { isActive: true, employeeId: { not: null } } },
    select: { user: { select: { employeeId: true } } },
  });
  return [...new Set(rows.map((r) => r.user.employeeId!).filter(Boolean))];
}

// ─── Salaries ──────────────────────────────────────────────────────────────

export type SalaryRow = {
  id: string;
  employeeId: string;
  effectiveFrom: Date;
  annualCtcPaise: bigint;
  monthlyGrossPaise: bigint;
  lines: { componentCode: string; monthlyPaise: bigint }[];
};

export function ratesOf(row: Pick<SalaryRow, "lines">): ComponentRates {
  const out: ComponentRates = {};
  for (const l of row.lines) out[l.componentCode] = toRupees(l.monthlyPaise);
  return out;
}

/** Active salary rows per employee in force at some point of the month (oldest first). */
export async function salariesForMonth(tenantId: string, month: string, employeeIds?: string[]) {
  const rows = await prisma.payrollEmployeeSalary.findMany({
    where: {
      tenantId,
      status: "ACTIVE",
      effectiveFrom: { lte: monthEnd(month) },
      ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
    },
    orderBy: [{ employeeId: "asc" }, { effectiveFrom: "asc" }, { createdAt: "asc" }],
    include: { lines: { select: { componentCode: true, monthlyPaise: true } } },
  });
  const byEmp = new Map<string, SalaryRow[]>();
  for (const r of rows) {
    const list = byEmp.get(r.employeeId) ?? [];
    // A later row on the same date replaces the earlier one.
    if (list.length && list[list.length - 1].effectiveFrom.getTime() === r.effectiveFrom.getTime()) list.pop();
    list.push(r);
    byEmp.set(r.employeeId, list);
  }
  return byEmp;
}

/** Salary input for the engine: plain rates, or segments when the salary changes inside the month. */
export function salaryInputFor(rows: SalaryRow[], month: string): { salary: ComponentRates | SalarySegment[]; current: SalaryRow } | null {
  if (!rows.length) return null;
  const start = monthStart(month).getTime();
  let baseIdx = -1;
  for (let i = 0; i < rows.length; i++) if (rows[i].effectiveFrom.getTime() <= start) baseIdx = i;
  const inMonth = rows.filter((r) => r.effectiveFrom.getTime() > start);
  const current = rows[rows.length - 1];
  if (!inMonth.length) return { salary: ratesOf(rows[baseIdx]), current };
  const segs: SalarySegment[] = [];
  if (baseIdx >= 0) segs.push({ rates: ratesOf(rows[baseIdx]) });
  for (const r of inMonth) segs.push({ from: isoDate(r.effectiveFrom), rates: ratesOf(r) });
  return { salary: segs.length === 1 && !segs[0].from ? segs[0].rates : segs, current };
}

// ─── Employees as engine profiles ──────────────────────────────────────────

const PF_OPTION = { CEILING: "ceiling", FULL_WAGES: "full_wages", FULL_WAGES_EMPLOYEE_ONLY: "full_wages_employee_only", EXCLUDED: "excluded" } as const;
const GENDER = { MALE: "M", FEMALE: "F", OTHER: "O" } as const;

export const PAYROLL_EMPLOYEE_SELECT = {
  id: true,
  code: true,
  fullName: true,
  status: true,
  dateOfBirth: true,
  gender: true,
  fatherOrSpouseName: true,
  disabilityCategory: true,
  panEnc: true,
  panLast4: true,
  uan: true,
  esicIp: true,
  pfApplicable: true,
  esiApplicable: true,
  ptApplicable: true,
  vpfPercent: true,
  vpfAmountPaise: true,
  pfOption: true,
  internationalWorker: true,
  higherPension: true,
  epsMember: true,
  legalEntityId: true,
  dateOfJoining: true,
  dateOfExit: true,
  workEmail: true,
  mobile: true,
  branch: { select: { name: true, code: true, city: true, stateCode: true } },
  department: { select: { name: true } },
  designation: { select: { name: true } },
  grade: { select: { name: true } },
  legalEntity: { select: { stateCode: true } },
  jobs: { select: { effectiveFrom: true, effectiveTo: true, workStateCode: true }, orderBy: { effectiveFrom: "asc" as const } },
  paymentMode: true,
  bankAccounts: { where: { isCurrent: true }, select: { accountNumberEnc: true, accountLast4: true, ifsc: true, bankName: true, holderName: true, paymentMode: true }, take: 1 },
  esiCoverages: { select: { periodStart: true, covered: true, periodStartWagesPaise: true }, orderBy: { periodStart: "desc" as const } },
} satisfies Prisma.EmployeeSelect;

export type PayrollEmployee = Prisma.EmployeeGetPayload<{ select: typeof PAYROLL_EMPLOYEE_SELECT }>;

/** How salary is paid: the current bank account's mode, else the employee's own setting (people paid by cash or cheque with no account), else bank transfer. */
export function salaryPaymentMode(e: { paymentMode?: PaymentMode | null; bankAccounts: { paymentMode: PaymentMode }[] }): PaymentMode {
  return e.bankAccounts[0]?.paymentMode ?? e.paymentMode ?? "BANK_TRANSFER";
}

/** People payroll covers in a month: joined by month end, not exited before the month, not drafts. */
export async function payrollEmployees(tenantId: string, month: string, ids?: string[]): Promise<PayrollEmployee[]> {
  return prisma.employee.findMany({
    where: {
      tenantId,
      status: { in: ["ACTIVE", "ON_NOTICE", "INVITED", "EXITED"] },
      OR: [{ dateOfJoining: null }, { dateOfJoining: { lte: monthEnd(month) } }],
      AND: [{ OR: [{ dateOfExit: null }, { dateOfExit: { gte: monthStart(month) } }] }],
      ...(ids ? { id: { in: ids } } : {}),
    },
    select: PAYROLL_EMPLOYEE_SELECT,
    orderBy: { code: "asc" },
  });
}

/** Engine profile. `withSecrets` decrypts PAN and bank account (payroll compute and bank file only). */
export function profileOf(e: PayrollEmployee, month: string, opts: { withSecrets?: boolean; regime?: "new" | "old" } = {}): EmployeeProfile {
  const start = monthStart(month).getTime();
  const end = monthEnd(month).getTime();
  const fallbackState = e.branch?.stateCode ?? e.legalEntity?.stateCode ?? "MH";
  const inMonth = e.jobs.filter(
    (j) => j.workStateCode && j.effectiveFrom.getTime() <= end && (!j.effectiveTo || j.effectiveTo.getTime() >= start),
  );
  const atEnd = [...inMonth].reverse().find((j) => j.effectiveFrom.getTime() <= end);
  const state = atEnd?.workStateCode ?? fallbackState;
  const stateHistory =
    inMonth.length > 1 ? inMonth.map((j) => ({ from: isoDate(j.effectiveFrom)!, state: j.workStateCode! })) : undefined;
  const cov = e.esiCoverages.find((c) => c.periodStart.getTime() <= end);
  const bank = e.bankAccounts[0];
  const vpf = e.vpfPercent ? { pct: e.vpfPercent } : e.vpfAmountPaise ? { amount: toRupees(e.vpfAmountPaise) } : undefined;
  return {
    id: e.id,
    code: e.code,
    name: e.fullName,
    designation: e.designation?.name,
    department: e.department?.name,
    state,
    stateHistory,
    city: e.branch?.city ?? undefined,
    gender: e.gender ? GENDER[e.gender] : undefined,
    dob: isoDate(e.dateOfBirth) ?? "1990-01-01",
    doj: isoDate(e.dateOfJoining) ?? `${month}-01`,
    lwd: isoDate(e.dateOfExit),
    pan: opts.withSecrets ? (decryptField(e.panEnc) ?? undefined) : e.panLast4 ? `XXXXXX${e.panLast4}` : undefined,
    hasPan: !!e.panEnc,
    uan: e.uan ?? undefined,
    esicIp: e.esicIp ?? undefined,
    bankAccount: bank && opts.withSecrets ? (decryptField(bank.accountNumberEnc) ?? undefined) : undefined,
    ifsc: bank?.ifsc,
    pfApplicable: e.pfApplicable,
    pfOption: PF_OPTION[e.pfOption],
    epsMember: e.epsMember,
    internationalWorker: e.internationalWorker,
    higherPension: e.higherPension,
    vpf,
    esiCovered: cov ? cov.covered : undefined,
    esiPeriodStartWages: cov?.periodStartWagesPaise != null ? toRupees(cov.periodStartWagesPaise) : undefined,
    disabled: !!e.disabilityCategory,
    ptExempt: !e.ptApplicable,
    taxRegime: opts.regime,
  };
}

export const STEP_LABELS: Record<string, string> = {
  DRAFT: "Attendance",
  ATTENDANCE_LOCKED: "Inputs",
  COMPUTED: "Review",
  IN_APPROVAL: "With MD",
  APPROVED: "Approved",
  PUBLISHED: "Published",
  PAID: "Paid",
  LOCKED: "Locked",
};
