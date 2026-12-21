// Payroll: full and final settlement for people leaving.
//
// The last month's salary goes through the regular payroll as usual, so PF, ESI, PT and TDS returns stay
// complete. The settlement pays what is left: leave encashment, gratuity, notice pay in lieu, salary that
// payroll held back, and other dues, less notice recovery, loan and advance balances and other recoveries.
// Figures come from the vendored payroll engine (computeFullAndFinal).
//
// Steps: payroll prepares (DRAFT) -> the MD approves (APPROVED) -> payroll records the payment (PAID).
// On PAID, loan and advance balances are reduced, encashed leave leaves the leave balance, and held payroll
// results are marked as paid outside the bank file.
import "server-only";
import { z } from "zod";
import type { PayrollSettlement, PayrollSettlementStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import {
  applyDeclarations,
  computeFullAndFinal,
  type DeclarationItem,
  type FnfInput,
  type FnfResult,
  type TaxInputs,
} from "@/lib/payroll/engine";
import {
  canSeeCompanyPay,
  engineContext,
  isoDate,
  jsonSafe,
  monthLabel,
  noCompanyAccess,
  PAYROLL_EMPLOYEE_SELECT,
  payrollAccess,
  profileOf,
  r2,
  salariesForMonth,
  salaryInputFor,
  toPaise,
  toRupees,
  fiscalYear,
} from "./common";
import { componentOverrides } from "./structures";
import { LOAN_CODE, priorYtd } from "./run";
import { getLeaveEncashOnExit } from "@/lib/services/leave/payroll";
import { postLedger, rebuildBalance } from "@/lib/services/leave/balances";
import { leaveYearOf } from "@/lib/services/leave/engine/dates";
import { openDuesFor } from "@/lib/services/expenses";

// ─── Inputs ────────────────────────────────────────────────────────────────

export const FNF_REASONS = [
  "resignation",
  "termination",
  "retirement",
  "superannuation",
  "death",
  "disablement",
  "retrenchment",
  "absconding",
  "end_of_contract",
] as const;
export type FnfReason = (typeof FNF_REASONS)[number];

export const FNF_REASON_LABEL: Record<FnfReason, string> = {
  resignation: "Resigned",
  termination: "Terminated",
  retirement: "Retired",
  superannuation: "Superannuation",
  death: "Death in service",
  disablement: "Disablement",
  retrenchment: "Retrenched",
  absconding: "Absconding",
  end_of_contract: "End of contract",
};

const money = z.coerce.number().finite().min(0).max(1e9);
const line = z.object({ label: z.string().trim().min(1, "Add a description").max(80), amount: money });
const recovery = line.extend({ source: z.enum(["LOAN", "ADVANCE", "MANUAL"]).default("MANUAL") });

export const settlementInputSchema = z.object({
  employeeId: z.string().min(1),
  reason: z.enum(FNF_REASONS),
  leaveDays: z.coerce.number().finite().min(0).max(1000),
  noticeShortfallDays: z.coerce.number().finite().min(0).max(365),
  waiveNoticeRecovery: z.boolean().default(false),
  noticePayDaysToEmployee: z.coerce.number().finite().min(0).max(365),
  releaseHeld: z.boolean().default(true),
  payables: z.array(line).max(20).default([]),
  recoveries: z.array(recovery).max(20).default([]),
  note: z.string().trim().max(500).optional().nullable(),
});
export type SettlementInputs = z.infer<typeof settlementInputSchema>;

// ─── Views ─────────────────────────────────────────────────────────────────

export type StatementLine = { label: string; amount: number; hint?: string };

export type SettlementStatement = {
  month: string;
  payables: StatementLine[];
  deductions: StatementLine[];
  totalPayable: number;
  totalDeductions: number;
  net: number;
  recoverable: number;
  setOffAgainstGratuity: number;
  deductionCap: number | null;
  gratuity: { eligible: boolean; amount: number; years: number; months: number; formula: string };
  dueDates: { wages: string; leaveEncashment: string; gratuity: string };
  notes: string[];
};

export type SettlementView = {
  employee: {
    id: string;
    code: string;
    name: string;
    status: string;
    designation?: string;
    department?: string;
    branch?: string;
    dateOfJoining?: string;
    lastWorkingDay?: string;
    noticeDays: number | null;
    noticeGivenOn?: string;
    exitReason?: string;
    paidBy: string;
  };
  settlement: {
    id: string;
    status: PayrollSettlementStatus;
    statusLabel: string;
    preparedAt?: string;
    preparedBy?: string;
    approvedAt?: string;
    approvedBy?: string;
    paidOn?: string;
    paymentRef?: string;
    note?: string;
  } | null;
  inputs: SettlementInputs;
  statement: SettlementStatement | null;
  /** Why the statement can't be worked out (no salary, no last working day). */
  blocked?: string;
  facts: {
    leave: { name: string; available: number; encashable: number }[];
    loans: { kind: "LOAN" | "ADVANCE"; outstanding: number }[];
    held: { month: string; net: number }[];
    finalMonth: { month: string; status: string; net?: number; note: string };
    assets: { tag: string; name: string }[];
  };
  can: { prepare: boolean; approve: boolean; pay: boolean };
};

export type SettlementListRow = {
  employeeId: string;
  code: string;
  name: string;
  department?: string;
  lastWorkingDay?: string;
  employeeStatus: string;
  settlementStatus: PayrollSettlementStatus | null;
  statusLabel: string;
  net?: number;
  wagesDue?: string;
};

export const SETTLEMENT_STATUS_LABEL: Record<PayrollSettlementStatus | "NONE", string> = {
  NONE: "Not started",
  DRAFT: "Prepared, waiting for MD",
  APPROVED: "Approved, to be paid",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

const LIVE_STATUSES: PayrollSettlementStatus[] = ["DRAFT", "APPROVED", "PAID"];
const SETTLED_RUN_STATUSES = ["APPROVED", "PUBLISHED", "PAID", "LOCKED"] as const;

// ─── Helpers ───────────────────────────────────────────────────────────────

const SELECT = {
  ...PAYROLL_EMPLOYEE_SELECT,
  noticeDays: true,
  employmentType: { select: { noticeDays: true } },
} satisfies Prisma.EmployeeSelect;
type Emp = Prisma.EmployeeGetPayload<{ select: typeof SELECT }>;

function liveSettlement(tenantId: string, employeeId: string) {
  return prisma.payrollSettlement.findFirst({ where: { tenantId, employeeId, status: { in: LIVE_STATUSES } }, orderBy: { createdAt: "desc" } });
}

async function nameOf(userId?: string | null) {
  if (!userId) return undefined;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, employee: { select: { fullName: true } } } });
  return u?.employee?.fullName ?? u?.name ?? undefined;
}

/** Exit reason from the latest exit or notice entry in the audit log, mapped to the engine's reasons. */
async function exitFacts(tenantId: string, employeeId: string) {
  const rows = await prisma.auditLog.findMany({
    where: { tenantId, entityId: employeeId, action: { in: ["employee.exit", "employee.notice"] } },
    orderBy: { createdAt: "desc" },
    select: { action: true, afterJson: true, createdAt: true },
    take: 10,
  });
  const notice = rows.find((r) => r.action === "employee.notice");
  const latest = rows[0];
  const after = (latest?.afterJson ?? {}) as { exitReason?: string | null; category?: string | null };
  return { reasonName: after.exitReason ?? undefined, category: after.category ?? undefined, noticeGivenOn: notice ? isoDate(notice.createdAt) : undefined };
}

export function guessReason(name?: string, category?: string): FnfReason {
  const n = (name ?? "").toLowerCase();
  if (/death|deceas|expired|passed away/.test(n)) return "death";
  if (/superannuat/.test(n)) return "superannuation";
  if (/retire/.test(n)) return "retirement";
  if (/disab|medical/.test(n)) return "disablement";
  if (/abscond/.test(n)) return "absconding";
  if (/retrench|lay ?off|redundan/.test(n)) return "retrenchment";
  if (/contract|tenure|project end|fixed term/.test(n)) return "end_of_contract";
  if (/terminat|dismiss|misconduct/.test(n)) return "termination";
  if (category === "INVOLUNTARY") return "termination";
  return "resignation";
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Everything the statement is worked out from, read fresh. */
async function gather(tenantId: string, emp: Emp) {
  const lwd = isoDate(emp.dateOfExit);
  const month = lwd ? lwd.slice(0, 7) : undefined;
  const [loans, held, finalResult, assets, leave, facts] = await Promise.all([
    prisma.payrollLoan.findMany({ where: { tenantId, employeeId: emp.id, status: "ACTIVE" }, orderBy: { createdAt: "asc" } }),
    prisma.payrollResult.findMany({
      where: { tenantId, employeeId: emp.id, payAction: "HOLD_PAYOUT", run: { isParallel: false, status: { in: [...SETTLED_RUN_STATUSES] } } },
      select: { id: true, netPaise: true, run: { select: { month: true } } },
      orderBy: { computedAt: "asc" },
    }),
    month
      ? prisma.payrollResult.findFirst({
          where: { tenantId, employeeId: emp.id, run: { month, isParallel: false, runType: "REGULAR" } },
          select: { netPaise: true, grossPaise: true, tdsPaise: true, payAction: true, result: true, run: { select: { status: true } } },
        })
      : null,
    prisma.asset.findMany({ where: { tenantId, holderEmployeeId: emp.id, status: "ISSUED" }, select: { tag: true, name: true }, orderBy: { tag: "asc" } }),
    lwd ? getLeaveEncashOnExit(tenantId, emp.id, lwd) : Promise.resolve([]),
    exitFacts(tenantId, emp.id),
  ]);

  // EMIs already taken in a payroll that hasn't locked yet come off the balance when it locks.
  const pending: Record<string, number> = {};
  const unlocked = await prisma.payrollResult.findMany({
    where: { tenantId, employeeId: emp.id, payAction: { not: "HOLD_PROCESSING" }, run: { isParallel: false, status: { not: "LOCKED" } } },
    select: { result: true },
  });
  for (const r of unlocked) {
    const res = r.result as { otherDeductions?: { code: string; deducted: number }[] };
    for (const d of res.otherDeductions ?? []) pending[d.code] = r2((pending[d.code] ?? 0) + (d.deducted ?? 0));
  }
  const loanOut: { kind: "LOAN" | "ADVANCE"; outstanding: number }[] = [];
  for (const kind of ["LOAN", "ADVANCE"] as const) {
    const bal = loans.filter((l) => l.kind === kind).reduce((t, l) => t + toRupees(l.balancePaise), 0);
    const out = r2(Math.max(0, bal - (pending[LOAN_CODE[kind]] ?? 0)));
    if (out > 0) loanOut.push({ kind, outstanding: out });
  }

  const finalStatus = finalResult
    ? finalResult.payAction === "HOLD_PAYOUT"
      ? "held"
      : finalResult.payAction === "HOLD_PROCESSING"
        ? "on hold"
        : (SETTLED_RUN_STATUSES as readonly string[]).includes(finalResult.run.status)
          ? "paid in payroll"
          : "in payroll"
    : "not run yet";
  const finalNote = !month
    ? "Add the last working day first."
    : !finalResult
      ? `${monthLabel(month)} payroll hasn't included them yet. Their salary for ${monthLabel(month)} is paid there, up to the last working day.`
      : finalResult.payAction === "HOLD_PAYOUT"
        ? `${monthLabel(month)} salary was held in payroll. It's released below with the settlement.`
        : finalResult.payAction === "HOLD_PROCESSING"
          ? `${monthLabel(month)} salary is on hold in payroll. Process it there so it can be paid.`
          : `${monthLabel(month)} salary is paid through payroll, not in this settlement.`;

  return {
    lwd,
    month,
    loans,
    loanOut,
    held: held.map((h) => ({ id: h.id, month: h.run.month, net: toRupees(h.netPaise) })),
    finalMonth: { month: month ?? "", status: finalStatus, net: finalResult ? toRupees(finalResult.netPaise) : undefined, note: finalNote },
    finalResult,
    assets,
    leave,
    facts,
    expenses: await openDuesFor(tenantId, emp.id),
  };
}
type Gathered = Awaited<ReturnType<typeof gather>>;

function noticeDaysOf(emp: Emp) {
  return emp.noticeDays ?? emp.employmentType?.noticeDays ?? null;
}

function suggestedInputs(emp: Emp, g: Gathered): SettlementInputs {
  const reason = guessReason(g.facts.reasonName, g.facts.category);
  const noticeDays = noticeDaysOf(emp);
  let shortfall = 0;
  if (reason === "resignation" && noticeDays && g.facts.noticeGivenOn && g.lwd) {
    shortfall = Math.max(0, noticeDays - Math.max(0, daysBetween(g.facts.noticeGivenOn, g.lwd)));
  }
  return {
    employeeId: emp.id,
    reason,
    leaveDays: r2(g.leave.reduce((t, l) => t + l.encashable, 0)),
    noticeShortfallDays: shortfall,
    waiveNoticeRecovery: false,
    noticePayDaysToEmployee: 0,
    releaseHeld: true,
    // Approved claims and site cash: settle them here, then mark them paid or close the cash in Expenses.
    payables: g.expenses.claimsDue > BigInt(0) ? [{ label: "Approved expense claims not yet paid", amount: toRupees(g.expenses.claimsDue) }] : [],
    recoveries: [
      ...g.loanOut.map((l) => ({ label: l.kind === "LOAN" ? "Loan balance" : "Salary advance balance", amount: l.outstanding, source: l.kind })),
      ...(g.expenses.siteCashLeft > BigInt(0) ? [{ label: "Site cash not accounted for", amount: toRupees(g.expenses.siteCashLeft), source: "MANUAL" as const }] : []),
    ],
    note: null,
  };
}

/** Works the statement out with the engine. */
async function compute(tenantId: string, emp: Emp, g: Gathered, inputs: SettlementInputs): Promise<{ statement: SettlementStatement; result: FnfResult } | { blocked: string }> {
  if (!g.lwd || !g.month) return { blocked: "Add their last working day first: put them on notice or record the exit in People." };
  const month = g.month;
  const sal = (await salariesForMonth(tenantId, month, [emp.id])).get(emp.id);
  const si = sal ? salaryInputFor(sal, month) : null;
  if (!si) return { blocked: `No salary is set up for ${emp.fullName} in ${monthLabel(month)}. Set their salary in Employee pay first.` };

  const engine = await engineContext(tenantId);
  const overrides = await componentOverrides(tenantId);
  const decl = await prisma.payrollTaxDeclaration.findFirst({ where: { tenantId, employeeId: emp.id, fiscalYear: fiscalYear(month) } });
  const regime = decl?.regime === "OLD" ? "old" : "new";
  const profile = profileOf(emp, month, { regime });

  // Tax to date: earlier months of the year plus the last month's payroll once it's approved.
  const y = (await priorYtd(tenantId, month, [emp.id])).get(emp.id) ?? { gross: 0, tds: 0, pt: 0, pfEe: 0 };
  let ytdGross = y.gross;
  let ytdTds = y.tds;
  let ytdPt = y.pt;
  const fr = g.finalResult;
  if (fr && fr.payAction !== "HOLD_PROCESSING" && (SETTLED_RUN_STATUSES as readonly string[]).includes(fr.run.status)) {
    ytdGross += toRupees(fr.grossPaise);
    ytdTds += toRupees(fr.tdsPaise);
    const res = fr.result as { professionalTax?: { amount?: number } };
    ytdPt += res.professionalTax?.amount ?? 0;
  }
  let tax: TaxInputs = { ytdTaxableGross: ytdGross, tdsDeductedToDate: ytdTds };
  if (regime === "old" && decl) {
    const items = (Array.isArray(decl.items) ? decl.items : []) as unknown as DeclarationItem[];
    const rates = Array.isArray(si.salary) ? si.salary[si.salary.length - 1].rates : si.salary;
    tax = applyDeclarations(
      { ...tax, metro: decl.metro, annualHra: (rates.HRA ?? 0) * 12, annualBasicDa: ((rates.BASIC ?? 0) + (rates.DA ?? 0)) * 12 },
      items,
      decl.status === "VERIFIED" ? "approved" : "declared",
    );
  }

  const heldSalary = inputs.releaseHeld ? r2(g.held.reduce((t, h) => t + h.net, 0)) : 0;
  const key = (i: number, label: string) => `${i + 1}. ${label}`;
  const input: FnfInput = {
    month,
    employee: profile,
    salary: si.salary,
    attendance: { lopDays: 0, lopReversalDays: 0, overtimeHours: 0 },
    variable: { oneOffEarnings: {}, reimbursements: {}, arrears: {} },
    otherDeductions: [],
    carriedForwardDeductions: [],
    ptInputs: { ptDeductedYtd: ytdPt },
    componentOverrides: overrides as never,
    lwd: g.lwd,
    reason: inputs.reason,
    leaveBalanceDays: inputs.leaveDays,
    noticeShortfallDays: inputs.noticeShortfallDays,
    noticePayDaysToEmployee: inputs.noticePayDaysToEmployee,
    waiveNoticeRecovery: inputs.waiveNoticeRecovery,
    otherPayables: Object.fromEntries(inputs.payables.map((p, i) => [key(i, p.label), p.amount])),
    recoveries: Object.fromEntries(inputs.recoveries.map((p, i) => [key(i, p.label), p.amount])),
    heldSalary,
    tax,
    includeFinalMonthSalary: false,
  };
  const res = computeFullAndFinal(input, engine);

  const payables: StatementLine[] = [];
  if (res.leaveEncashment) payables.push({ label: "Leave encashment", amount: res.leaveEncashment, hint: `${inputs.leaveDays} days` });
  if (res.noticePayToEmployee) payables.push({ label: "Notice pay in lieu", amount: res.noticePayToEmployee, hint: `${inputs.noticePayDaysToEmployee} days` });
  if (res.gratuity.amount) payables.push({ label: "Gratuity", amount: res.gratuity.amount, hint: `${res.gratuity.service.years} years ${res.gratuity.service.months} months of service` });
  if (heldSalary) payables.push({ label: "Salary held in payroll", amount: heldSalary, hint: g.held.map((h) => monthLabel(h.month)).join(", ") });
  inputs.payables.forEach((p) => p.amount && payables.push({ label: p.label, amount: r2(p.amount) }));

  const deductions: StatementLine[] = [];
  if (res.noticePayRecovery) deductions.push({ label: "Notice period not served", amount: res.noticePayRecovery, hint: `${inputs.noticeShortfallDays} days` });
  inputs.recoveries.forEach((p) => p.amount && deductions.push({ label: p.label, amount: r2(p.amount) }));
  const tds = res.tdsOnSettlement?.monthlyTds ?? 0;
  if (tds) deductions.push({ label: "Income tax (TDS)", amount: tds });

  const notes: string[] = [];
  if (!res.gratuity.eligible) notes.push(`No gratuity: ${res.gratuity.service.years} years ${res.gratuity.service.months} months of service is under the minimum for this exit reason.`);
  if (res.gratuity.taxable > 0) notes.push(`₹${res.gratuity.taxable.toLocaleString("en-IN")} of the gratuity is above the tax-free limit and is taxed.`);
  if (res.leaveEncashmentExemption && res.leaveEncashmentExemption.taxable > 0) notes.push(`₹${res.leaveEncashmentExemption.taxable.toLocaleString("en-IN")} of leave encashment is taxable (the rest is tax-free).`);
  if (res.setOffAgainstNonWageDues > 0) notes.push(`₹${res.setOffAgainstNonWageDues.toLocaleString("en-IN")} of recoveries is above the 50% limit on wage deductions and is set off against gratuity. Get the employee's written consent for this.`);
  if (res.recoverableFromEmployee > 0) notes.push(`₹${res.recoverableFromEmployee.toLocaleString("en-IN")} is still owed by the employee after the settlement. Recover it separately.`);
  if (inputs.waiveNoticeRecovery && inputs.noticeShortfallDays) notes.push("Notice recovery is waived.");
  if (g.expenses.claimsDue > BigInt(0) || g.expenses.openSiteCash > 0) notes.push("They have approved expense claims or open site cash. Once the settlement is paid, mark those claims paid and close the site cash in Expenses so nothing is paid twice.");
  const balance = r2(g.leave.reduce((t, l) => t + l.available, 0));
  if (inputs.leaveDays > balance) notes.push(`${inputs.leaveDays} leave days are encashed but the leave balance has ${balance}. Only ${balance} come off the balance when it's paid.`);
  if (res.flags.includes("LEAVE_ENCASHMENT_AVG_SALARY_ASSUMED_CURRENT") && res.leaveEncashment) notes.push("The leave encashment tax test uses the current Basic and DA as the 10-month average.");

  const totalPayable = r2(res.wagesPayable + res.gratuity.amount);
  const statement: SettlementStatement = {
    month,
    payables,
    deductions,
    totalPayable,
    totalDeductions: r2(deductions.reduce((t, d) => t + d.amount, 0)),
    net: res.netSettlement,
    recoverable: res.recoverableFromEmployee,
    setOffAgainstGratuity: res.setOffAgainstNonWageDues,
    deductionCap: res.deductionCap,
    gratuity: { eligible: res.gratuity.eligible, amount: res.gratuity.amount, years: res.gratuity.service.years, months: res.gratuity.service.months, formula: res.gratuity.formula },
    dueDates: res.dueDates,
    notes,
  };
  return { statement, result: res };
}

async function loadEmployee(tenantId: string, employeeId: string) {
  return prisma.employee.findFirst({ where: { id: employeeId, tenantId }, select: SELECT });
}

function storedInputs(s: PayrollSettlement): SettlementInputs | null {
  const p = settlementInputSchema.safeParse({ ...(s.inputs as object), employeeId: s.employeeId });
  return p.success ? p.data : null;
}

// ─── Reads ─────────────────────────────────────────────────────────────────

/** People leaving or left in the last 12 months, with where their settlement stands. */
export async function listSettlements(ctx: AppContext): Promise<Result<SettlementListRow[]>> {
  const a = payrollAccess(ctx);
  if (!canSeeCompanyPay(a)) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  const since = new Date(Date.now() - 365 * 86_400_000);
  const [emps, rows] = await Promise.all([
    prisma.employee.findMany({
      where: { tenantId: T, OR: [{ status: "ON_NOTICE" }, { status: "EXITED", dateOfExit: { gte: since } }] },
      select: { id: true, code: true, fullName: true, status: true, dateOfExit: true, department: { select: { name: true } } },
      orderBy: [{ dateOfExit: "asc" }, { code: "asc" }],
    }),
    prisma.payrollSettlement.findMany({ where: { tenantId: T, status: { in: LIVE_STATUSES } }, orderBy: { createdAt: "desc" } }),
  ]);
  const byEmp = new Map<string, PayrollSettlement>();
  for (const r of rows) if (!byEmp.has(r.employeeId)) byEmp.set(r.employeeId, r);
  const extra = rows.filter((r) => !emps.some((e) => e.id === r.employeeId)).map((r) => r.employeeId);
  const older = extra.length
    ? await prisma.employee.findMany({ where: { tenantId: T, id: { in: extra } }, select: { id: true, code: true, fullName: true, status: true, dateOfExit: true, department: { select: { name: true } } } })
    : [];
  const out = [...emps, ...older].map((e) => {
    const s = byEmp.get(e.id);
    const res = (s?.result ?? {}) as { statement?: SettlementStatement };
    return {
      employeeId: e.id,
      code: e.code,
      name: e.fullName,
      department: e.department?.name,
      lastWorkingDay: isoDate(e.dateOfExit),
      employeeStatus: e.status === "ON_NOTICE" ? "On notice" : e.status === "EXITED" ? "Exited" : "Active",
      settlementStatus: s?.status ?? null,
      statusLabel: SETTLEMENT_STATUS_LABEL[s?.status ?? "NONE"],
      net: s ? toRupees(s.netPaise) : undefined,
      wagesDue: res.statement?.dueDates.wages,
    };
  });
  const rank = (r: SettlementListRow) => (r.settlementStatus === "PAID" ? 3 : r.settlementStatus === "APPROVED" ? 1 : r.settlementStatus === "DRAFT" ? 2 : 0);
  out.sort((x, y) => rank(x) - rank(y) || (x.lastWorkingDay ?? "").localeCompare(y.lastWorkingDay ?? ""));
  return ok(out);
}

export async function getSettlement(ctx: AppContext, employeeId: string): Promise<Result<SettlementView>> {
  const a = payrollAccess(ctx);
  if (!canSeeCompanyPay(a)) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  const emp = await loadEmployee(T, employeeId);
  if (!emp) return fail(404, "We couldn't find that person.");
  const [g, s] = await Promise.all([gather(T, emp), liveSettlement(T, emp.id)]);
  const own = emp.id === ctx.actor.employeeId;
  const inputs = (s && storedInputs(s)) ?? suggestedInputs(emp, g);
  const leaving = emp.status === "ON_NOTICE" || emp.status === "EXITED";
  let statement: SettlementStatement | null = null;
  let blocked: string | undefined;
  if (!leaving && !s) {
    blocked = `${emp.fullName} isn't leaving. Put them on notice or record the exit in People first.`;
  } else if (s && s.status !== "DRAFT") {
    statement = (s.result as { statement?: SettlementStatement }).statement ?? null;
  } else {
    const c = await compute(T, emp, g, inputs);
    if ("blocked" in c) blocked = c.blocked;
    else statement = c.statement;
  }
  return ok({
    employee: {
      id: emp.id,
      code: emp.code,
      name: emp.fullName,
      status: emp.status,
      designation: emp.designation?.name,
      department: emp.department?.name,
      branch: emp.branch?.name,
      dateOfJoining: isoDate(emp.dateOfJoining),
      lastWorkingDay: g.lwd,
      noticeDays: noticeDaysOf(emp),
      noticeGivenOn: g.facts.noticeGivenOn,
      exitReason: g.facts.reasonName,
      paidBy: emp.bankAccounts[0]?.paymentMode ?? emp.paymentMode ?? "BANK_TRANSFER",
    },
    settlement: s
      ? {
          id: s.id,
          status: s.status,
          statusLabel: SETTLEMENT_STATUS_LABEL[s.status],
          preparedAt: s.preparedAt?.toISOString(),
          preparedBy: await nameOf(s.preparedById),
          approvedAt: s.approvedAt?.toISOString(),
          approvedBy: await nameOf(s.approvedById),
          paidOn: isoDate(s.paidOn),
          paymentRef: s.paymentRef ?? undefined,
          note: s.note ?? undefined,
        }
      : null,
    inputs,
    statement,
    blocked,
    facts: {
      leave: g.leave.map((l) => ({ name: l.name, available: l.available, encashable: l.encashable })),
      loans: g.loanOut,
      held: g.held.map((h) => ({ month: h.month, net: h.net })),
      finalMonth: { month: g.finalMonth.month, status: g.finalMonth.status, net: g.finalMonth.net, note: g.finalMonth.note },
      assets: g.assets,
    },
    can: {
      prepare: a.run && leaving && !own && (!s || s.status === "DRAFT" || s.status === "APPROVED"),
      approve: a.approve && !own && s?.status === "DRAFT",
      pay: a.run && !own && s?.status === "APPROVED",
    },
  });
}

// ─── Writes ────────────────────────────────────────────────────────────────

/** Prepares (or re-prepares) the settlement as a draft for the MD. */
export async function saveSettlement(ctx: AppContext, input: unknown): Promise<Result<{ id: string; net: number }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(settlementInputSchema, input);
  if (!p.ok) return p;
  const v = p.data;
  const T = ctx.tenant.id;
  const emp = await loadEmployee(T, v.employeeId);
  if (!emp) return fail(404, "We couldn't find that person.");
  if (emp.id === ctx.actor.employeeId) return fail(403, "You can't prepare your own settlement. Ask another payroll admin.");
  if (emp.status !== "ON_NOTICE" && emp.status !== "EXITED") return fail(409, `${emp.fullName} isn't leaving. Put them on notice or record the exit in People first.`);
  const existing = await liveSettlement(T, emp.id);
  if (existing?.status === "PAID") return fail(409, "This settlement is already paid. It can't be changed.");
  const g = await gather(T, emp);
  const c = await compute(T, emp, g, v);
  if ("blocked" in c) return fail(409, c.blocked);
  const data = {
    lastWorkingDay: emp.dateOfExit!,
    reason: v.reason,
    status: "DRAFT" as const,
    inputs: jsonSafe({ ...v, employeeId: undefined }),
    result: jsonSafe({ statement: c.statement, engine: c.result }),
    netPaise: toPaise(c.statement.net),
    recoverablePaise: toPaise(c.statement.recoverable),
    preparedById: ctx.user.id,
    preparedAt: new Date(),
    approvedById: null,
    approvedAt: null,
    note: v.note ?? null,
  };
  const row = existing
    ? await prisma.payrollSettlement.update({ where: { id: existing.id }, data })
    : await prisma.payrollSettlement.create({ data: { ...data, tenantId: T, employeeId: emp.id } });
  await writeAudit(ctx, existing ? "payroll.settlement.update" : "payroll.settlement.prepare", "PayrollSettlement", row.id, {
    before: existing ? { status: existing.status, net: toRupees(existing.netPaise) } : undefined,
    after: { employeeId: emp.id, status: "DRAFT", net: c.statement.net, reason: v.reason, leaveDays: v.leaveDays, noticeShortfallDays: v.noticeShortfallDays, waived: v.waiveNoticeRecovery },
  });
  const back = existing?.status === "APPROVED" ? " It goes back to the MD for approval." : " It now waits for the MD's approval.";
  return ok({ id: row.id, net: c.statement.net }, `Settlement prepared: ₹${c.statement.net.toLocaleString("en-IN")} to pay.${back}`);
}

/** MD approval. The figures are worked out again; if anything changed since it was prepared, approval stops. */
export async function approveSettlement(ctx: AppContext, settlementId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).approve) return fail(403, "Only the MD approves final settlements.");
  const T = ctx.tenant.id;
  const s = await prisma.payrollSettlement.findFirst({ where: { id: settlementId, tenantId: T } });
  if (!s) return fail(404, "That settlement isn't there any more.");
  if (s.status !== "DRAFT") return fail(409, `This settlement is ${SETTLEMENT_STATUS_LABEL[s.status].toLowerCase()}.`);
  if (s.employeeId === ctx.actor.employeeId) return fail(403, "You can't approve your own settlement.");
  const emp = await loadEmployee(T, s.employeeId);
  const inputs = storedInputs(s);
  if (!emp || !inputs) return fail(409, "Prepare this settlement again before approving it.");
  const c = await compute(T, emp, await gather(T, emp), inputs);
  if ("blocked" in c) return fail(409, c.blocked);
  if (toPaise(c.statement.net) !== s.netPaise || isoDate(emp.dateOfExit) !== isoDate(s.lastWorkingDay)) {
    await prisma.payrollSettlement.update({
      where: { id: s.id },
      data: { result: jsonSafe({ statement: c.statement, engine: c.result }), netPaise: toPaise(c.statement.net), recoverablePaise: toPaise(c.statement.recoverable), lastWorkingDay: emp.dateOfExit! },
    });
    return fail(409, `The figures changed since it was prepared (now ₹${c.statement.net.toLocaleString("en-IN")}). Check the new statement and approve again.`);
  }
  await prisma.payrollSettlement.update({ where: { id: s.id }, data: { status: "APPROVED", approvedById: ctx.user.id, approvedAt: new Date() } });
  await writeAudit(ctx, "payroll.settlement.approve", "PayrollSettlement", s.id, { after: { employeeId: s.employeeId, net: toRupees(s.netPaise) } });
  return ok(undefined, "Approved. Payroll can pay it and record the payment.");
}

const paySchema = z.object({
  settlementId: z.string().min(1),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick the date it was paid"),
  paymentRef: z.string().trim().min(1, "Add the UTR, cheque number or cash voucher").max(80),
});

/** Records the payment and settles loans, leave and held salary. */
export async function markSettlementPaid(ctx: AppContext, input: unknown): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(paySchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const s = await prisma.payrollSettlement.findFirst({ where: { id: p.data.settlementId, tenantId: T } });
  if (!s) return fail(404, "That settlement isn't there any more.");
  if (s.status !== "APPROVED") return fail(409, s.status === "PAID" ? "Already recorded as paid." : "The MD approves the settlement before it's paid.");
  if (s.employeeId === ctx.actor.employeeId) return fail(403, "You can't record your own settlement as paid.");
  const emp = await loadEmployee(T, s.employeeId);
  const inputs = storedInputs(s);
  if (!emp || !inputs) return fail(409, "Prepare this settlement again.");
  const stored = (s.result as { statement?: SettlementStatement; engine?: FnfResult }) ?? {};
  const g = await gather(T, emp);
  const lwd = isoDate(s.lastWorkingDay)!;
  const startMonth = ctx.tenant.leaveYearStartMonth ?? 1;
  const recoverable = toRupees(s.recoverablePaise);

  await prisma.$transaction(async (tx) => {
    // Loans and advances: what the settlement recovered comes off the balance, oldest first.
    // Anything the employee still owes after the settlement stays on the loan.
    let shortfall = recoverable;
    for (const kind of ["LOAN", "ADVANCE"] as const) {
      let take = r2(inputs.recoveries.filter((r) => r.source === kind).reduce((t, r) => t + r.amount, 0));
      const cut = Math.min(take, shortfall);
      take = r2(take - cut);
      shortfall = r2(shortfall - cut);
      for (const l of g.loans.filter((x) => x.kind === kind)) {
        if (take <= 0) break;
        const use = Math.min(take, toRupees(l.balancePaise));
        take = r2(take - use);
        const bal = l.balancePaise - toPaise(use);
        await tx.payrollLoan.update({ where: { id: l.id }, data: { balancePaise: bal < BigInt(0) ? BigInt(0) : bal, status: bal <= BigInt(0) ? "CLOSED" : "ACTIVE" } });
      }
    }
    // Encashed leave leaves the balance.
    let days = inputs.leaveDays;
    const engine = stored.engine;
    const perDay = inputs.leaveDays > 0 && engine ? engine.leaveEncashment / inputs.leaveDays : 0;
    for (const l of g.leave) {
      if (days <= 0) break;
      const d = r2(Math.min(days, l.available));
      if (d <= 0) continue;
      days = r2(days - d);
      const year = leaveYearOf(lwd, startMonth);
      await postLedger(tx, {
        tenantId: T, employeeId: emp.id, leaveTypeId: l.leaveTypeId, leaveYear: year, entryType: "ENCASH", days: -d, effectiveDate: lwd,
        sourceType: "FNF", sourceId: s.id, reason: "Encashed in final settlement", dedupeKey: `FNF:${s.id}:${l.leaveTypeId}`, createdById: ctx.user.id,
      });
      await tx.leaveEncashment.create({
        data: { tenantId: T, employeeId: emp.id, leaveTypeId: l.leaveTypeId, leaveYear: year, days: d, dailyRatePaise: toPaise(perDay), amountPaise: toPaise(r2(perDay * d)), reason: "EXIT", status: "PAID", fnfSettlementId: s.id, createdById: ctx.user.id },
      });
      await rebuildBalance(tx, T, emp.id, l.leaveTypeId, year);
    }
    // Held payroll results are now paid, outside the bank file.
    if (inputs.releaseHeld && g.held.length) {
      await tx.payrollResult.updateMany({ where: { id: { in: g.held.map((h) => h.id) } }, data: { payAction: "PAID_OUTSIDE", note: "Paid in the final settlement" } });
    }
    await tx.payrollSettlement.update({
      where: { id: s.id },
      data: { status: "PAID", paidById: ctx.user.id, paidAt: new Date(), paidOn: new Date(`${p.data.paidOn}T00:00:00Z`), paymentRef: p.data.paymentRef },
    });
  });
  await writeAudit(ctx, "payroll.settlement.paid", "PayrollSettlement", s.id, { after: { employeeId: s.employeeId, net: toRupees(s.netPaise), paidOn: p.data.paidOn, paymentRef: p.data.paymentRef } });
  const late = stored.statement && p.data.paidOn > stored.statement.dueDates.wages ? ` It was due by ${stored.statement.dueDates.wages}.` : "";
  return ok(undefined, `Recorded as paid. Loans, leave and held salary are settled.${late}`);
}

export async function cancelSettlement(ctx: AppContext, input: { settlementId: string; reason?: string | null }): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const s = await prisma.payrollSettlement.findFirst({ where: { id: input.settlementId, tenantId: ctx.tenant.id } });
  if (!s) return fail(404, "That settlement isn't there any more.");
  if (s.status === "PAID") return fail(409, "A paid settlement can't be cancelled.");
  if (s.status === "CANCELLED") return ok(undefined, "Already cancelled.");
  await prisma.payrollSettlement.update({ where: { id: s.id }, data: { status: "CANCELLED", cancelledById: ctx.user.id, cancelledAt: new Date() } });
  await writeAudit(ctx, "payroll.settlement.cancel", "PayrollSettlement", s.id, { before: { status: s.status }, after: { status: "CANCELLED" }, reason: input.reason ?? undefined });
  return ok(undefined, "Settlement cancelled. You can prepare a new one.");
}

/** Data for the printable statement. */
export async function settlementForPdf(ctx: AppContext, employeeId: string) {
  const v = await getSettlement(ctx, employeeId);
  if (!v.ok) return v;
  if (!v.data.statement) return fail(409, v.data.blocked ?? "There's no statement to print yet.");
  const t = await prisma.tenant.findUnique({ where: { id: ctx.tenant.id }, select: { name: true } });
  return ok({ ...v.data, company: t?.name ?? "", reasonLabel: FNF_REASON_LABEL[v.data.inputs.reason] });
}

