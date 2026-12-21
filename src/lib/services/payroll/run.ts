// Payroll: the monthly run (spec §9.7): attendance, inputs, compute, review, MD approval,
// publish, paid, lock. Parallel runs (go-live) stop at approval and never reach employees.
import "server-only";
import { z } from "zod";
import type { PayrollPayAction, PayrollRun, PayrollRunStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AppContext } from "@/lib/auth/session";
import { fail, ok, parse, writeAudit, type Result } from "@/lib/services/org-common";
import {
  buildPayrollSummary,
  buildVarianceReport,
  computeArrears,
  computeMonthlyPayWith,
  buildCatalog,
  resolveSettings,
  type ComponentRates,
  type MonthlyPayInput,
  type MonthlyPayResult,
  type OtherDeduction,
  type ReportEmployee,
  type TaxInputs,
  type DeclarationItem,
  applyDeclarations,
} from "@/lib/payroll/engine";
import {
  addMonths,
  canSeeCompanyPay,
  currentMonth,
  engineContext,
  fiscalMonths,
  fiscalYear,
  isoDate,
  jsonSafe,
  mdApproverIds,
  monthEnd,
  monthLabel,
  monthOf,
  monthStart,
  MONTH_RE,
  noCompanyAccess,
  payrollAccess,
  payrollEmployees,
  profileOf,
  r2,
  ratesOf,
  salariesForMonth,
  salaryInputFor,
  toPaise,
  toRupees,
  type PayrollEmployee,
  salaryPaymentMode,
} from "./common";
import { automaticAttendance } from "./attendance-source";
import { componentOverrides } from "./structures";
import { minimumWageBelowCount } from "./minimum-wage";
import { settleExpensesForRun } from "@/lib/services/expenses/payroll-link";

// ─── Views ─────────────────────────────────────────────────────────────────

export const RUN_STEPS: { key: string; label: string; statuses: PayrollRunStatus[] }[] = [
  { key: "attendance", label: "Lock attendance", statuses: ["DRAFT"] },
  { key: "inputs", label: "Inputs", statuses: ["ATTENDANCE_LOCKED"] },
  { key: "review", label: "Compute and review", statuses: ["COMPUTED"] },
  { key: "approval", label: "MD approval", statuses: ["IN_APPROVAL"] },
  { key: "publish", label: "Publish", statuses: ["APPROVED"] },
  { key: "pay", label: "Pay", statuses: ["PUBLISHED"] },
  { key: "lock", label: "Lock", statuses: ["PAID", "LOCKED"] },
];
const ORDER: PayrollRunStatus[] = ["DRAFT", "ATTENDANCE_LOCKED", "COMPUTED", "IN_APPROVAL", "APPROVED", "PUBLISHED", "PAID", "LOCKED"];
export const statusIndex = (s: PayrollRunStatus) => ORDER.indexOf(s);

export const RUN_STATUS_LABEL: Record<PayrollRunStatus, string> = {
  DRAFT: "Collecting attendance",
  ATTENDANCE_LOCKED: "Adding inputs",
  COMPUTED: "Ready for review",
  IN_APPROVAL: "With the MD",
  APPROVED: "Approved",
  PUBLISHED: "Payslips published",
  PAID: "Paid",
  LOCKED: "Locked",
};

/** Flags that stop a run going to the MD while the person is set to be paid. */
const BLOCKING = new Set(["NET_PAY_ZERO_OR_NEGATIVE", "BANK_MISSING"]);

export const FLAG_TEXT: Record<string, string> = {
  PAN_MISSING: "No PAN on file, so TDS is at the higher rate",
  UAN_MISSING: "No UAN yet; the PF return needs one",
  ESIC_IP_MISSING: "No ESIC IP number yet",
  DEDUCTION_CAP_APPLIED: "Deductions were held to half of wages; the rest moves to next month",
  NET_PAY_ZERO_OR_NEGATIVE: "Net pay is zero or less",
  BANK_MISSING: "No bank account on file",
  NEW_JOINER: "Joined this month",
  EXIT_THIS_MONTH: "Leaves this month",
  SALARY_CHANGED: "Salary changed this month",
  ARREARS_INCLUDED: "Arrears included",
  BIG_CHANGE: "Net pay moved a lot from last month",
  ESI_COVERAGE_TESTED_ON_CURRENT_MONTH: "ESI decided on this month's wages; no April or October record yet",
  ARREARS_PF_IN_ORIGINAL_MONTHS: "PF on arrears belongs to the months they are for",
  LOP_REVERSAL_PF_IN_ORIGINAL_MONTH: "PF on LOP paid back belongs to the original month",
};

/** Flags that explain a figure but need no action from payroll. */
const INFO_FLAGS = new Set(["NEW_JOINER", "EXIT_THIS_MONTH", "SALARY_CHANGED", "ARREARS_INCLUDED", "ESI_COVERAGE_TESTED_ON_CURRENT_MONTH", "ARREARS_PF_IN_ORIGINAL_MONTHS", "LOP_REVERSAL_PF_IN_ORIGINAL_MONTH"]);
export const isInfoFlag = (f: string) => INFO_FLAGS.has(f) || f.startsWith("PF_NEWLY_COVERED_FROM_") || f.startsWith("PT_NOTE");
/** Net pay counts as "changed a lot" past this share of last month's. */
export const BIG_CHANGE_PCT = 10;
export function flagText(f: string) {
  if (FLAG_TEXT[f]) return FLAG_TEXT[f];
  if (f.startsWith("PT_RATES_UNCONFIRMED")) return `Professional tax rates for ${f.split("_").pop()} aren't confirmed yet`;
  if (f.startsWith("LWF_RATES_UNCONFIRMED")) return `LWF rates for ${f.split("_").pop()} aren't confirmed yet`;
  if (f.startsWith("PF_NEWLY_COVERED_FROM_")) return `PF starts this month (from ${f.slice(22)})`;
  if (f.startsWith("PT_NOTE")) return f.replace(/^PT_NOTE:\s*/, "Professional tax: ");
  return f.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

export type RunTotals = {
  headcount: number;
  gross: number;
  deductions: number;
  net: number;
  employerCost: number;
  pfEe: number;
  pfEr: number;
  esiEe: number;
  esiEr: number;
  pt: number;
  lwf: number;
  tds: number;
  held: number;
  flagged: number;
  missingSalary: number;
  byState: Record<string, { headcount: number; gross: number; net: number }>;
};

export type RunView = {
  id: string;
  month: string;
  monthLabel: string;
  status: PayrollRunStatus;
  statusLabel: string;
  isParallel: boolean;
  payDate: string | null;
  totals: RunTotals | null;
  previous: { month: string; net: number; gross: number; headcount: number } | null;
  stepLog: { at: string; byName: string; action: string; note?: string }[];
  approval: { id: string; status: string; approvers: string[]; decidedAt: string | null; comment: string | null } | null;
  needsRecompute: boolean;
  bankFile: { id: string; fileName: string; createdAt: string; recordCount: number; total: number; excluded: number } | null;
  paymentRef: string | null;
  note: string | null;
  can: { edit: boolean; approve: boolean; reports: boolean };
};

type StepLog = { at: string; by: string; byName: string; action: string; note?: string };

function logEntry(ctx: AppContext, action: string, note?: string): StepLog {
  return { at: new Date().toISOString(), by: ctx.user.id, byName: ctx.user.name, action, ...(note ? { note } : {}) };
}
function appendLog(run: Pick<PayrollRun, "stepLog">, entry: StepLog): Prisma.InputJsonValue {
  const list = Array.isArray(run.stepLog) ? (run.stepLog as unknown as StepLog[]) : [];
  return jsonSafe([...list, entry]);
}

async function loadRun(ctx: AppContext, runId: string) {
  return prisma.payrollRun.findFirst({ where: { id: runId, tenantId: ctx.tenant.id } });
}

const gone = () => fail(404, "That payroll run isn't there any more. Refresh and try again.");
const wrongStep = (run: PayrollRun) => fail(409, `This payroll is at "${RUN_STATUS_LABEL[run.status]}". Refresh to see where it stands.`);

// ─── List and overview ─────────────────────────────────────────────────────

export type RunListItem = { id: string; month: string; monthLabel: string; status: PayrollRunStatus; statusLabel: string; isParallel: boolean; headcount: number; net: number; employerCost: number; payDate: string | null };

export async function listRuns(ctx: AppContext): Promise<Result<RunListItem[]>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const runs = await prisma.payrollRun.findMany({ where: { tenantId: ctx.tenant.id }, orderBy: [{ month: "desc" }, { createdAt: "desc" }], take: 36 });
  return ok(
    runs.map((r) => {
      const t = (r.totals ?? {}) as Partial<RunTotals>;
      return {
        id: r.id,
        month: r.month,
        monthLabel: monthLabel(r.month, true),
        status: r.status,
        statusLabel: RUN_STATUS_LABEL[r.status],
        isParallel: r.isParallel,
        headcount: t.headcount ?? 0,
        net: t.net ?? 0,
        employerCost: t.employerCost ?? 0,
        payDate: isoDate(r.payDate) ?? null,
      };
    }),
  );
}

export type Readiness = {
  month: string;
  people: number;
  missingSalary: { id: string; code: string; name: string }[];
  missingPan: number;
  missingBank: number;
  missingUan: number;
  pendingRevisions: number;
  joiners: number;
  exits: number;
  caConfirmed: boolean;
  /** People paid below the minimum wage entered for their state and skill. */
  belowMinimumWage: number;
};

/** What stands between HR and a clean run for a month. */
export async function readiness(ctx: AppContext, month: string): Promise<Result<Readiness>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  const [emps, salaries, pending, setting, belowMinimumWage] = await Promise.all([
    payrollEmployees(T, month),
    salariesForMonth(T, month),
    prisma.payrollEmployeeSalary.count({ where: { tenantId: T, status: "PENDING_APPROVAL" } }),
    prisma.payrollSetting.findUnique({ where: { tenantId: T }, select: { confirmedByCaAt: true } }),
    minimumWageBelowCount(T, month),
  ]);
  const s = monthStart(month), e = monthEnd(month);
  return ok({
    month,
    people: emps.length,
    missingSalary: emps.filter((x) => !salaries.has(x.id)).map((x) => ({ id: x.id, code: x.code, name: x.fullName })),
    missingPan: emps.filter((x) => !x.panEnc).length,
    missingBank: emps.filter((x) => !x.bankAccounts.length && salaryPaymentMode(x) === "BANK_TRANSFER").length,
    missingUan: emps.filter((x) => x.pfApplicable && x.pfOption !== "EXCLUDED" && !x.uan).length,
    pendingRevisions: pending,
    joiners: emps.filter((x) => x.dateOfJoining && x.dateOfJoining >= s && x.dateOfJoining <= e).length,
    exits: emps.filter((x) => x.dateOfExit && x.dateOfExit >= s && x.dateOfExit <= e).length,
    caConfirmed: !!setting?.confirmedByCaAt,
    belowMinimumWage,
  });
}

// ─── Create ────────────────────────────────────────────────────────────────

const createSchema = z.object({
  month: z.string().regex(MONTH_RE, "Pick a month"),
  isParallel: z.boolean().optional(),
  payDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
});

export async function createRun(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(createSchema, input);
  if (!p.ok) return p;
  const T = ctx.tenant.id;
  const { month } = p.data;
  if (month > addMonths(currentMonth(), 1)) return fail(400, "You can start payroll up to one month ahead.");
  const existing = await prisma.payrollRun.findUnique({ where: { tenantId_month_runType: { tenantId: T, month, runType: "REGULAR" } } });
  if (existing) return fail(409, `${monthLabel(month)} payroll is already started.`);
  const open = await prisma.payrollRun.findFirst({ where: { tenantId: T, runType: "REGULAR", month: { lt: month }, status: { notIn: ["LOCKED"] } }, orderBy: { month: "asc" } });
  if (open) return fail(409, `Finish and lock ${monthLabel(open.month)} payroll first. Months go in order so YTD tax and PF stay right.`);
  let isParallel = p.data.isParallel;
  if (isParallel === undefined) {
    const setting = await prisma.payrollSetting.findUnique({ where: { tenantId: T }, select: { parallelRunMonths: true } });
    const live = await prisma.payrollRun.count({ where: { tenantId: T, isParallel: false, status: "LOCKED" } });
    const parallelDone = await prisma.payrollRun.count({ where: { tenantId: T, isParallel: true, status: "LOCKED" } });
    isParallel = live === 0 && parallelDone < (setting?.parallelRunMonths ?? 1);
  }
  const payDate = p.data.payDate ? new Date(`${p.data.payDate}T00:00:00.000Z`) : monthEnd(month);
  const run = await prisma.payrollRun.create({
    data: { tenantId: T, month, isParallel, payDate, createdById: ctx.user.id, stepLog: jsonSafe([logEntry(ctx, "Started payroll", isParallel ? "Parallel run alongside the current payroll" : undefined)]) },
  });
  await refreshAttendanceFor(T, run.id, month);
  await writeAudit(ctx, "payroll.run.create", "PayrollRun", run.id, { after: { month, isParallel } });
  return ok({ id: run.id }, `${monthLabel(month)} payroll started. Days are filled in from approved leave and, once Attendance locks the month, from attendance.`);
}

// ─── Run detail ────────────────────────────────────────────────────────────

export async function getRun(ctx: AppContext, runId: string): Promise<Result<RunView>> {
  const a = payrollAccess(ctx);
  if (!canSeeCompanyPay(a)) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  const [prev, appr, bank, stale, flagRows] = await Promise.all([
    prisma.payrollRun.findFirst({ where: { tenantId: ctx.tenant.id, runType: "REGULAR", month: { lt: run.month } }, orderBy: { month: "desc" } }),
    run.approvalRequestId ? prisma.approvalRequest.findFirst({ where: { id: run.approvalRequestId, tenantId: ctx.tenant.id }, include: { steps: true } }) : null,
    prisma.payrollBankFile.findFirst({ where: { runId: run.id, supersededAt: null }, orderBy: { createdAt: "desc" } }),
    run.status === "COMPUTED" && run.computedAt ? salaryChangedSince(ctx.tenant.id, run.month, run.computedAt) : Promise.resolve(false),
    run.computedAt ? prisma.payrollResult.findMany({ where: { runId: run.id, NOT: { flags: { isEmpty: true } } }, select: { flags: true, dismissedFlags: true } }) : Promise.resolve([]),
  ]);
  // Count people still to check live, so ticked-off flags and info notes never inflate it.
  const liveFlagged = flagRows.filter((r) => r.flags.some((f) => !isInfoFlag(f) && !r.dismissedFlags.includes(f))).length;
  let approverNames: string[] = [];
  if (appr) {
    const ids = [...new Set(appr.steps.map((s) => s.approverEmployeeId))];
    approverNames = (await prisma.employee.findMany({ where: { id: { in: ids } }, select: { fullName: true } })).map((e) => e.fullName);
  }
  const pt = (prev?.totals ?? {}) as Partial<RunTotals>;
  const decided = appr?.steps.find((s) => s.status === "APPROVED" || s.status === "REJECTED");
  return ok({
    id: run.id,
    month: run.month,
    monthLabel: monthLabel(run.month, true),
    status: run.status,
    statusLabel: RUN_STATUS_LABEL[run.status],
    isParallel: run.isParallel,
    payDate: isoDate(run.payDate) ?? null,
    totals: run.computedAt ? { ...(run.totals as unknown as RunTotals), flagged: liveFlagged } : null,
    previous: prev && prev.computedAt ? { month: prev.month, net: pt.net ?? 0, gross: pt.gross ?? 0, headcount: pt.headcount ?? 0 } : null,
    stepLog: (Array.isArray(run.stepLog) ? (run.stepLog as unknown as StepLog[]) : []).map(({ at, byName, action, note }) => ({ at, byName, action, note })),
    approval: appr
      ? { id: appr.id, status: appr.status, approvers: approverNames, decidedAt: appr.decidedAt?.toISOString() ?? null, comment: decided?.comment ?? null }
      : null,
    needsRecompute: stale,
    bankFile: bank ? { id: bank.id, fileName: bank.fileName, createdAt: bank.createdAt.toISOString(), recordCount: bank.recordCount, total: toRupees(bank.totalPaise), excluded: bank.excluded } : null,
    paymentRef: run.paymentRef,
    note: run.note,
    can: { edit: a.run, approve: a.approve, reports: a.reports || a.view },
  });
}

async function salaryChangedSince(tenantId: string, month: string, since: Date) {
  const n = await prisma.payrollEmployeeSalary.count({
    where: { tenantId, status: "ACTIVE", effectiveFrom: { lte: monthEnd(month) }, OR: [{ approvedAt: { gt: since } }, { createdAt: { gt: since }, approvedAt: null }] },
  });
  return n > 0;
}

// ─── Attendance ────────────────────────────────────────────────────────────

async function refreshAttendanceFor(tenantId: string, runId: string, month: string) {
  const emps = await payrollEmployees(tenantId, month);
  const ids = emps.map((e) => e.id);
  const auto = await automaticAttendance(tenantId, month, ids);
  const existing = await prisma.payrollAttendanceEntry.findMany({ where: { runId }, select: { employeeId: true, source: true } });
  const manual = new Set(existing.filter((x) => x.source === "MANUAL" || x.source === "IMPORT").map((x) => x.employeeId));
  const keep = new Set(ids);
  await prisma.$transaction([
    prisma.payrollAttendanceEntry.deleteMany({ where: { runId, OR: [{ employeeId: { notIn: ids } }, { source: { in: ["LEAVE", "ATTENDANCE"] } }] } }),
    prisma.payrollAttendanceEntry.createMany({
      data: ids
        .filter((id) => !manual.has(id) && keep.has(id))
        .map((id) => {
          const a = auto.get(id)!;
          return { tenantId, runId, employeeId: id, lopDays: a.lopDays, overtimeHours: a.overtimeHours ?? 0, daysWorked: a.daysWorked ?? null, source: a.source };
        }),
    }),
  ]);
}

export async function refreshAttendance(ctx: AppContext, runId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  if (run.status !== "DRAFT") return fail(409, "Days are locked for this payroll. Unlock them to pull in leave and attendance again.");
  await refreshAttendanceFor(ctx.tenant.id, run.id, run.month);
  return ok(undefined, "Days refreshed from leave and locked attendance. Your own changes were kept.");
}

export type AttendanceRow = { employeeId: string; code: string; name: string; department: string | null; lopDays: number; lopReversalDays: number; overtimeHours: number; source: string; note: string | null; joinedOrLeft: string | null };

export async function listAttendance(ctx: AppContext, runId: string): Promise<Result<AttendanceRow[]>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  const [emps, entries] = await Promise.all([payrollEmployees(ctx.tenant.id, run.month), prisma.payrollAttendanceEntry.findMany({ where: { runId } })]);
  const byEmp = new Map(entries.map((e) => [e.employeeId, e]));
  const s = monthStart(run.month), en = monthEnd(run.month);
  return ok(
    emps.map((e) => {
      const a = byEmp.get(e.id);
      const joined = e.dateOfJoining && e.dateOfJoining >= s && e.dateOfJoining <= en ? `Joined ${isoDate(e.dateOfJoining)}` : null;
      const left = e.dateOfExit && e.dateOfExit >= s && e.dateOfExit <= en ? `Last day ${isoDate(e.dateOfExit)}` : null;
      return {
        employeeId: e.id,
        code: e.code,
        name: e.fullName,
        department: e.department?.name ?? null,
        lopDays: a ? Number(a.lopDays) : 0,
        lopReversalDays: a ? Number(a.lopReversalDays) : 0,
        overtimeHours: a ? Number(a.overtimeHours) : 0,
        source: a?.source ?? "LEAVE",
        note: a?.note ?? null,
        joinedOrLeft: left ?? joined,
      };
    }),
  );
}

const attSchema = z.object({
  runId: z.string().min(1).max(40),
  employeeId: z.string().min(1).max(40),
  lopDays: z.coerce.number().min(0, "Can't be negative").max(31, "A month has at most 31 days"),
  lopReversalDays: z.coerce.number().min(0).max(31).default(0),
  overtimeHours: z.coerce.number().min(0).max(300, "That's more overtime than a month allows").default(0),
  note: z.string().trim().max(200).nullish(),
});

/** HR's own figures for one person (wins over leave and attendance). */
export async function saveAttendance(ctx: AppContext, input: unknown): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(attSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const run = await loadRun(ctx, d.runId);
  if (!run) return gone();
  if (run.status !== "DRAFT") return fail(409, "Attendance is locked. Unlock it to change days.");
  const before = await prisma.payrollAttendanceEntry.findUnique({ where: { runId_employeeId: { runId: run.id, employeeId: d.employeeId } } });
  await prisma.payrollAttendanceEntry.upsert({
    where: { runId_employeeId: { runId: run.id, employeeId: d.employeeId } },
    create: { tenantId: ctx.tenant.id, runId: run.id, employeeId: d.employeeId, lopDays: d.lopDays, lopReversalDays: d.lopReversalDays, overtimeHours: d.overtimeHours, source: "MANUAL", note: d.note ?? null, updatedById: ctx.user.id },
    update: { lopDays: d.lopDays, lopReversalDays: d.lopReversalDays, overtimeHours: d.overtimeHours, source: "MANUAL", note: d.note ?? null, updatedById: ctx.user.id },
  });
  await writeAudit(ctx, "payroll.attendance.edit", "PayrollAttendanceEntry", `${run.id}:${d.employeeId}`, { before, after: d });
  return ok(undefined, "Saved.");
}

/** CSV with columns: employee code, LOP days, OT hours[, LOP reversal days]. Header optional. */
export async function importAttendance(ctx: AppContext, input: { runId: string; csv: string }): Promise<Result<{ updated: number; skipped: string[] }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, input.runId);
  if (!run) return gone();
  if (run.status !== "DRAFT") return fail(409, "Attendance is locked. Unlock it to import days.");
  const rows = parseCsv(input.csv ?? "");
  if (!rows.length) return fail(400, "The file is empty.");
  const emps = await payrollEmployees(ctx.tenant.id, run.month);
  const byCode = new Map(emps.map((e) => [e.code.toUpperCase(), e.id]));
  const skipped: string[] = [];
  const data: { employeeId: string; lop: number; ot: number; rev: number }[] = [];
  rows.forEach((r, i) => {
    if (i === 0 && isNaN(Number(r[1]))) return;
    const id = byCode.get((r[0] ?? "").trim().toUpperCase());
    const lop = Number(r[1] ?? 0), ot = Number(r[2] ?? 0), rev = Number(r[3] ?? 0);
    if (!id) return void skipped.push(`Line ${i + 1}: no one with code ${r[0] || "(blank)"} in this payroll`);
    if (![lop, ot, rev].every((n) => Number.isFinite(n) && n >= 0) || lop > 31 || rev > 31 || ot > 300) return void skipped.push(`Line ${i + 1}: numbers don't look right`);
    data.push({ employeeId: id, lop, ot, rev });
  });
  await prisma.$transaction(
    data.map((d) =>
      prisma.payrollAttendanceEntry.upsert({
        where: { runId_employeeId: { runId: run.id, employeeId: d.employeeId } },
        create: { tenantId: ctx.tenant.id, runId: run.id, employeeId: d.employeeId, lopDays: d.lop, overtimeHours: d.ot, lopReversalDays: d.rev, source: "IMPORT", updatedById: ctx.user.id },
        update: { lopDays: d.lop, overtimeHours: d.ot, lopReversalDays: d.rev, source: "IMPORT", updatedById: ctx.user.id },
      }),
    ),
  );
  await writeAudit(ctx, "payroll.attendance.import", "PayrollRun", run.id, { after: { updated: data.length, skipped: skipped.length } });
  return ok({ updated: data.length, skipped }, `${data.length} ${data.length === 1 ? "person" : "people"} updated${skipped.length ? `, ${skipped.length} line${skipped.length === 1 ? "" : "s"} skipped` : ""}.`);
}

export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    if (!raw.trim()) continue;
    const cells: string[] = [];
    let cur = "", q = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (q) {
        if (ch === '"' && raw[i + 1] === '"') {
          cur += '"';
          i++;
        }
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") {
        cells.push(cur.trim());
        cur = "";
      }
      else cur += ch;
    }
    cells.push(cur.trim());
    out.push(cells);
  }
  return out;
}

export async function lockAttendance(ctx: AppContext, runId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  if (run.status !== "DRAFT") return wrongStep(run);
  await prisma.payrollRun.update({
    where: { id: run.id },
    data: { status: "ATTENDANCE_LOCKED", attendanceLockedAt: new Date(), attendanceLockedBy: ctx.user.id, stepLog: appendLog(run, logEntry(ctx, "Locked attendance")) },
  });
  await writeAudit(ctx, "payroll.run.lock_attendance", "PayrollRun", run.id);
  return ok(undefined, "Attendance locked. Add one-off pay or deductions, then compute.");
}

/** Back to collecting attendance (from inputs or review). */
export async function unlockAttendance(ctx: AppContext, runId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  if (run.status !== "ATTENDANCE_LOCKED" && run.status !== "COMPUTED") return wrongStep(run);
  await prisma.payrollRun.update({ where: { id: run.id }, data: { status: "DRAFT", stepLog: appendLog(run, logEntry(ctx, "Unlocked attendance")) } });
  await writeAudit(ctx, "payroll.run.unlock_attendance", "PayrollRun", run.id);
  return ok(undefined, "Attendance unlocked. Compute again after your changes.");
}

// ─── Inputs ────────────────────────────────────────────────────────────────

export type InputRow = { id: string; employeeId: string; code: string; name: string; type: string; componentCode: string; label: string | null; amount: number; note: string | null; system: boolean };

export async function listInputs(ctx: AppContext, runId: string): Promise<Result<InputRow[]>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  const rows = await prisma.payrollInput.findMany({ where: { runId: run.id }, orderBy: { createdAt: "asc" } });
  const people = new Map((await prisma.employee.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.employeeId))] } }, select: { id: true, code: true, fullName: true } })).map((e) => [e.id, e]));
  return ok(
    rows.map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      code: people.get(r.employeeId)?.code ?? "",
      name: people.get(r.employeeId)?.fullName ?? "Someone who has left",
      type: r.type,
      componentCode: r.componentCode,
      label: r.label,
      amount: toRupees(r.amountPaise),
      note: r.note,
      system: !!r.sourceRef,
    })),
  );
}

export const INPUT_CODES: Record<string, string[]> = {
  EARNING: ["INCENT", "STATBONUS", "LEAVENC", "NOTICEPAY", "GRATUITY", "OT", "LOP_REV"],
  DEDUCTION: ["ADV_REC", "NOTICE_REC", "ASSET_REC", "OTHER_DED"],
  REIMBURSEMENT: ["REIMB"],
  ARREAR: ["BASIC", "HRA", "SPECIAL", "DA", "CONV"],
};

const inputSchema = z.object({
  runId: z.string().min(1).max(40),
  employeeId: z.string().min(1, "Pick a person").max(40),
  type: z.enum(["EARNING", "DEDUCTION", "REIMBURSEMENT", "ARREAR"]),
  componentCode: z.string().regex(/^[A-Z][A-Z0-9_]{1,19}$/, "Pick what it's for"),
  label: z.string().trim().max(60).nullish(),
  amount: z.coerce.number({ error: "Enter the amount" }).positive("Enter an amount above zero").max(10_000_000, "That looks too high"),
  note: z.string().trim().max(200).nullish(),
});

function inputsEditable(run: PayrollRun) {
  return run.status === "DRAFT" || run.status === "ATTENDANCE_LOCKED" || run.status === "COMPUTED";
}

export async function addInput(ctx: AppContext, input: unknown): Promise<Result<{ id: string }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(inputSchema, input);
  if (!p.ok) return p;
  const d = p.data;
  const run = await loadRun(ctx, d.runId);
  if (!run) return gone();
  if (!inputsEditable(run)) return fail(409, "This payroll has gone for approval. Reopen it to change inputs.");
  const custom = await prisma.payrollComponent.findFirst({ where: { tenantId: ctx.tenant.id, code: d.componentCode, isCustom: true, active: true } });
  if (!INPUT_CODES[d.type].includes(d.componentCode) && !custom) return fail(400, "Pick what the amount is for.", { componentCode: ["Pick from the list"] });
  const emp = await prisma.employee.findFirst({ where: { id: d.employeeId, tenantId: ctx.tenant.id }, select: { id: true } });
  if (!emp) return fail(404, "We couldn't find that person.");
  const row = await prisma.payrollInput.create({
    data: { tenantId: ctx.tenant.id, runId: run.id, employeeId: d.employeeId, type: d.type, componentCode: d.componentCode, label: d.label ?? null, amountPaise: toPaise(d.amount), note: d.note ?? null, createdById: ctx.user.id },
  });
  await markStale(run);
  await writeAudit(ctx, "payroll.input.add", "PayrollInput", row.id, { after: d });
  return ok({ id: row.id }, run.status === "COMPUTED" ? "Added. Compute again to include it." : "Added.");
}

export async function deleteInput(ctx: AppContext, inputId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const row = await prisma.payrollInput.findFirst({ where: { id: inputId, tenantId: ctx.tenant.id }, include: { run: true } });
  if (!row) return fail(404, "That item isn't there any more.");
  if (!inputsEditable(row.run)) return fail(409, "This payroll has gone for approval. Reopen it to change inputs.");
  if (row.sourceRef) return fail(400, row.sourceRef.startsWith("exp:") ? "This line comes from Expenses. Take it out of payroll there." : "This line is added automatically (arrears). It can't be removed here.");
  await prisma.payrollInput.delete({ where: { id: row.id } });
  await markStale(row.run);
  await writeAudit(ctx, "payroll.input.delete", "PayrollInput", row.id, { before: row });
  return ok(undefined, "Removed.");
}

/** CSV: employee code, type (EARNING/DEDUCTION/REIMBURSEMENT), component code, amount[, label]. */
export async function importInputs(ctx: AppContext, input: { runId: string; csv: string }): Promise<Result<{ added: number; skipped: string[] }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, input.runId);
  if (!run) return gone();
  if (!inputsEditable(run)) return fail(409, "This payroll has gone for approval. Reopen it to change inputs.");
  const rows = parseCsv(input.csv ?? "");
  if (!rows.length) return fail(400, "The file is empty.");
  const [emps, customs] = await Promise.all([
    payrollEmployees(ctx.tenant.id, run.month),
    prisma.payrollComponent.findMany({ where: { tenantId: ctx.tenant.id, isCustom: true, active: true }, select: { code: true } }),
  ]);
  const customCodes = new Set(customs.map((c) => c.code.toUpperCase()));
  const byCode = new Map(emps.map((e) => [e.code.toUpperCase(), e.id]));
  const skipped: string[] = [];
  const data: Prisma.PayrollInputCreateManyInput[] = [];
  rows.forEach((r, i) => {
    if (i === 0 && isNaN(Number(r[3]))) return;
    const id = byCode.get((r[0] ?? "").trim().toUpperCase());
    const type = (r[1] ?? "").toUpperCase();
    const code = (r[2] ?? "").toUpperCase();
    const amt = Number(r[3]);
    if (!id) return void skipped.push(`Line ${i + 1}: no one with code ${r[0] || "(blank)"} in this payroll`);
    if (!INPUT_CODES[type]) return void skipped.push(`Line ${i + 1}: type must be EARNING, DEDUCTION, REIMBURSEMENT or ARREAR`);
    if (!INPUT_CODES[type].includes(code) && !customCodes.has(code))
      return void skipped.push(`Line ${i + 1}: ${code || "(blank)"} isn't ${type === "EARNING" || type === "ARREAR" ? "an" : "a"} ${type.toLowerCase()} code. Use one of ${[...INPUT_CODES[type], ...customCodes].join(", ")}`);
    if (!(amt > 0)) return void skipped.push(`Line ${i + 1}: amount must be above zero`);
    data.push({ tenantId: ctx.tenant.id, runId: run.id, employeeId: id, type: type as never, componentCode: code, label: r[4] || null, amountPaise: toPaise(amt), createdById: ctx.user.id });
  });
  if (data.length) await prisma.payrollInput.createMany({ data });
  await markStale(run);
  await writeAudit(ctx, "payroll.input.import", "PayrollRun", run.id, { after: { added: data.length, skipped: skipped.length } });
  return ok({ added: data.length, skipped }, `${data.length} line${data.length === 1 ? "" : "s"} added${skipped.length ? `, ${skipped.length} skipped` : ""}.`);
}

export async function markStale(run: PayrollRun) {
  if (run.status === "COMPUTED") await prisma.payrollRun.update({ where: { id: run.id }, data: { status: "ATTENDANCE_LOCKED" } });
}

// ─── Compute ───────────────────────────────────────────────────────────────

type PriorYtd = { gross: number; tds: number; pt: number; pfEe: number };

export async function priorYtd(tenantId: string, month: string, ids: string[]): Promise<Map<string, PriorYtd>> {
  const fy = fiscalYear(month);
  const months = fiscalMonths(month).filter((m) => m < month);
  const out = new Map<string, PriorYtd>();
  const add = (id: string, v: PriorYtd) => {
    const c = out.get(id) ?? { gross: 0, tds: 0, pt: 0, pfEe: 0 };
    out.set(id, { gross: c.gross + v.gross, tds: c.tds + v.tds, pt: c.pt + v.pt, pfEe: c.pfEe + v.pfEe });
  };
  const opening = await prisma.payrollOpeningYtd.findMany({ where: { tenantId, fiscalYear: fy, employeeId: { in: ids } } });
  const openingThrough = new Map<string, string>();
  for (const o of opening) {
    openingThrough.set(o.employeeId, o.throughMonth);
    add(o.employeeId, { gross: toRupees(o.taxableGrossPaise), tds: toRupees(o.tdsPaise), pt: toRupees(o.ptPaise), pfEe: toRupees(o.pfEePaise) });
  }
  if (months.length) {
    const rows = await prisma.payrollResult.findMany({
      where: { tenantId, employeeId: { in: ids }, payAction: { not: "HOLD_PROCESSING" }, run: { month: { in: months }, isParallel: false, status: { in: ["PUBLISHED", "PAID", "LOCKED"] } } },
      select: { employeeId: true, grossPaise: true, tdsPaise: true, ptPaise: true, pfEePaise: true, run: { select: { month: true } } },
    });
    for (const r of rows) {
      const through = openingThrough.get(r.employeeId);
      if (through && r.run.month <= through) continue;
      add(r.employeeId, { gross: toRupees(r.grossPaise), tds: toRupees(r.tdsPaise), pt: toRupees(r.ptPaise), pfEe: toRupees(r.pfEePaise) });
    }
  }
  return out;
}

export const LOAN_CODE = { LOAN: "LOAN_EMI", ADVANCE: "ADV_REC" } as const;

/** Arrears of back-dated revisions for months already paid; creates PENDING arrear rows. */
async function detectArrears(tenantId: string, month: string, emps: PayrollEmployee[], engine: Awaited<ReturnType<typeof engineContext>>) {
  const start = monthStart(month);
  const sal = await prisma.payrollEmployeeSalary.findMany({
    where: { tenantId, status: "ACTIVE", effectiveFrom: { lt: start }, approvedAt: { not: null }, employeeId: { in: emps.map((e) => e.id) } },
    include: { lines: true },
  });
  if (!sal.length) return;
  // A revision re-entered on the same date replaces the earlier entry: drop the replaced entry's unpaid arrears.
  const allRows = await prisma.payrollEmployeeSalary.findMany({
    where: { tenantId, status: "ACTIVE", employeeId: { in: [...new Set(sal.map((x) => x.employeeId))] } },
    select: { id: true, employeeId: true, effectiveFrom: true, createdAt: true },
  });
  const replaced = new Set(
    allRows.filter((r) => allRows.some((o) => o.employeeId === r.employeeId && o.id !== r.id && o.effectiveFrom.getTime() === r.effectiveFrom.getTime() && o.createdAt > r.createdAt)).map((r) => r.id),
  );
  if (replaced.size) await prisma.payrollArrear.updateMany({ where: { tenantId, salaryId: { in: [...replaced] }, status: "PENDING" }, data: { status: "CANCELLED", runId: null } });
  // A month counts for this revision only while no later-dated revision has taken over by the start of that month.
  const governs = (s: { id: string; employeeId: string; effectiveFrom: Date }, m: string) =>
    !allRows.some((o) => o.employeeId === s.employeeId && !replaced.has(o.id) && o.id !== s.id && o.effectiveFrom > s.effectiveFrom && o.effectiveFrom <= monthStart(m));
  const done = new Set((await prisma.payrollArrear.findMany({ where: { tenantId, salaryId: { in: sal.map((s) => s.id) } }, select: { salaryId: true } })).map((a) => a.salaryId));
  const empById = new Map(emps.map((e) => [e.id, e]));
  for (const s of sal) {
    if (done.has(s.id) || replaced.has(s.id)) continue;
    const effMonth = monthOf(s.effectiveFrom);
    const paid = await prisma.payrollResult.findMany({
      where: { tenantId, employeeId: s.employeeId, run: { month: { gte: effMonth, lt: month }, isParallel: false, status: { in: ["PAID", "LOCKED"] } } },
      select: { input: true, lopDays: true, run: { select: { month: true } } },
      orderBy: { run: { month: "asc" } },
    });
    // Only months paid before this salary existed carry arrears.
    const due = paid.filter((p) => {
      if (!governs(s, p.run.month)) return false;
      const inp = p.input as unknown as MonthlyPayInput;
      const rates = Array.isArray(inp.salary) ? inp.salary[inp.salary.length - 1].rates : inp.salary;
      const newRates = ratesOf(s);
      return Object.keys({ ...rates, ...newRates }).some((k) => (rates[k] ?? 0) !== (newRates[k] ?? 0));
    });
    if (!due.length) {
      await prisma.payrollArrear.create({ data: { tenantId, employeeId: s.employeeId, salaryId: s.id, fromMonth: effMonth, toMonth: effMonth, totalPaise: BigInt(0), detail: {}, status: "CANCELLED" } });
      continue;
    }
    const first = due[0].input as unknown as MonthlyPayInput;
    const oldRates = Array.isArray(first.salary) ? first.salary[0].rates : first.salary;
    const e = empById.get(s.employeeId)!;
    const res = computeArrears(
      {
        employee: profileOf(e, month),
        oldRates,
        newRates: ratesOf(s),
        effectiveFrom: isoDate(s.effectiveFrom),
        paidInMonth: month,
        months: due.map((p) => {
          const inp = p.input as unknown as MonthlyPayInput;
          const paidRates = Array.isArray(inp.salary) ? inp.salary[inp.salary.length - 1].rates : inp.salary;
          return { month: p.run.month, lopDays: Number(p.lopDays), oldRates: paidRates };
        }),
      },
      engine,
    );
    await prisma.payrollArrear.create({
      data: {
        tenantId,
        employeeId: s.employeeId,
        salaryId: s.id,
        fromMonth: due[0].run.month,
        toMonth: due[due.length - 1].run.month,
        totalPaise: toPaise(res.totalArrears),
        detail: jsonSafe(res),
        status: res.totalArrears > 0 ? "PENDING" : "CANCELLED",
      },
    });
  }
}

export async function computeRun(ctx: AppContext, runId: string): Promise<Result<RunTotals>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  if (run.status !== "ATTENDANCE_LOCKED" && run.status !== "COMPUTED") return run.status === "DRAFT" ? fail(409, "Lock attendance first.") : wrongStep(run);
  const totals = await computeRunCore(ctx.tenant.id, run);
  await prisma.payrollRun.update({
    where: { id: run.id },
    data: { status: "COMPUTED", computedAt: new Date(), computedBy: ctx.user.id, totals: jsonSafe(totals), version: { increment: 1 }, stepLog: appendLog(run, logEntry(ctx, "Computed pay", `${totals.headcount} people, net ₹${Math.round(totals.net).toLocaleString("en-IN")}`)) },
  });
  await writeAudit(ctx, "payroll.run.compute", "PayrollRun", run.id, { after: { headcount: totals.headcount, net: totals.net } });
  const skip = totals.missingSalary ? ` ${totals.missingSalary} ${totals.missingSalary === 1 ? "person has" : "people have"} no salary set up and ${totals.missingSalary === 1 ? "was" : "were"} left out.` : "";
  return ok(totals, `Pay worked out for ${totals.headcount} ${totals.headcount === 1 ? "person" : "people"}.${skip}`);
}

/** Works out pay for everyone in the run and stores the results. Used by the service and the seed. */
export async function computeRunCore(tenantId: string, run: PayrollRun): Promise<RunTotals> {
  const month = run.month;
  const engine = await engineContext(tenantId);
  const settings = resolveSettings(engine.settings);
  const overrides = await componentOverrides(tenantId);
  const catalog = buildCatalog(engine.rates, settings, overrides as never);
  const emps = await payrollEmployees(tenantId, month);
  const ids = emps.map((e) => e.id);
  await detectArrears(tenantId, month, emps, engine);

  const [salaries, att, inputs, loans, decls, ytd, arrears, prevRun, existing] = await Promise.all([
    salariesForMonth(tenantId, month, ids),
    prisma.payrollAttendanceEntry.findMany({ where: { runId: run.id } }),
    prisma.payrollInput.findMany({ where: { runId: run.id, OR: [{ sourceRef: null }, { sourceRef: { startsWith: "exp:" } }] } }),
    prisma.payrollLoan.findMany({ where: { tenantId, status: "ACTIVE", startMonth: { lte: month }, employeeId: { in: ids } }, orderBy: { createdAt: "asc" } }),
    prisma.payrollTaxDeclaration.findMany({ where: { tenantId, fiscalYear: fiscalYear(month), employeeId: { in: ids } } }),
    priorYtd(tenantId, month, ids),
    prisma.payrollArrear.findMany({ where: { tenantId, employeeId: { in: ids }, OR: [{ status: "PENDING" }, { status: "INCLUDED", runId: run.id }] } }),
    prisma.payrollRun.findFirst({ where: { tenantId, runType: "REGULAR", month: addMonths(month, -1), isParallel: run.isParallel } }),
    prisma.payrollResult.findMany({ where: { runId: run.id }, select: { employeeId: true, payAction: true, dismissedFlags: true, note: true, payslipVersion: true, netPaise: true } }),
  ]);
  const prevResults = prevRun
    ? await prisma.payrollResult.findMany({ where: { runId: prevRun.id }, select: { employeeId: true, carryForward: true, netPaise: true } })
    : [];
  const prevBy = new Map(prevResults.map((r) => [r.employeeId, r]));
  const attBy = new Map(att.map((a) => [a.employeeId, a]));
  const existingBy = new Map(existing.map((r) => [r.employeeId, r]));
  const declBy = new Map(decls.map((d) => [d.employeeId, d]));
  const inputsBy = groupBy(inputs, (i) => i.employeeId);
  const loansBy = groupBy(loans, (l) => l.employeeId);
  const arrearsBy = groupBy(arrears, (a) => a.employeeId);
  const s = monthStart(month), e = monthEnd(month);

  const rows: Prisma.PayrollResultCreateManyInput[] = [];
  const computed: { emp: PayrollEmployee; res: MonthlyPayResult }[] = [];
  let missingSalary = 0;
  const includedArrears: string[] = [];

  for (const emp of emps) {
    const sal = salaries.get(emp.id);
    const si = sal ? salaryInputFor(sal, month) : null;
    if (!si) {
      missingSalary++;
      continue;
    }
    const decl = declBy.get(emp.id);
    const regime = decl?.regime === "OLD" ? "old" : "new";
    const profile = profileOf(emp, month, { regime });
    const a = attBy.get(emp.id);
    const oneOff: ComponentRates = {};
    const reimb: ComponentRates = {};
    const arr: ComponentRates = {};
    const other: OtherDeduction[] = [];
    for (const i of inputsBy.get(emp.id) ?? []) {
      const amt = toRupees(i.amountPaise);
      if (i.type === "EARNING") oneOff[i.componentCode] = r2((oneOff[i.componentCode] ?? 0) + amt);
      else if (i.type === "REIMBURSEMENT") reimb[i.componentCode] = r2((reimb[i.componentCode] ?? 0) + amt);
      else if (i.type === "ARREAR") arr[i.componentCode] = r2((arr[i.componentCode] ?? 0) + amt);
      else other.push({ code: i.componentCode, amount: amt, label: i.label ?? undefined, kind: i.componentCode === "ADV_REC" ? "advance" : "recovery", carryForward: true });
    }
    for (const ar of arrearsBy.get(emp.id) ?? []) {
      const by = ((ar.detail as { totalByComponent?: Record<string, number> })?.totalByComponent ?? {}) as Record<string, number>;
      for (const [code, v] of Object.entries(by)) if (v) arr[code] = r2((arr[code] ?? 0) + v);
      includedArrears.push(ar.id);
    }
    const loanTotals: Record<string, number> = {};
    for (const l of loansBy.get(emp.id) ?? []) {
      const code = LOAN_CODE[l.kind];
      loanTotals[code] = r2((loanTotals[code] ?? 0) + Math.min(toRupees(l.emiPaise), toRupees(l.balancePaise)));
    }
    for (const [code, amount] of Object.entries(loanTotals)) other.push({ code, amount, label: code === "LOAN_EMI" ? "Loan EMI" : "Salary advance recovery", kind: code === "LOAN_EMI" ? "loan" : "advance", carryForward: true });
    const carried = (prevBy.get(emp.id)?.carryForward ?? []) as unknown as OtherDeduction[];
    const y = ytd.get(emp.id);
    const tax: TaxInputs = { ytdTaxableGross: y?.gross ?? 0, tdsDeductedToDate: y?.tds ?? 0 };
    let taxIn: TaxInputs = tax;
    if (regime === "old" && decl) {
      const items = (Array.isArray(decl.items) ? decl.items : []) as unknown as DeclarationItem[];
      const monthlyRates = Array.isArray(si.salary) ? si.salary[si.salary.length - 1].rates : si.salary;
      taxIn = applyDeclarations(
        { ...tax, metro: decl.metro, annualHra: (monthlyRates.HRA ?? 0) * 12, annualBasicDa: ((monthlyRates.BASIC ?? 0) + (monthlyRates.DA ?? 0)) * 12 },
        items,
        decl.status === "VERIFIED" ? "approved" : "declared",
      );
    }
    const input: MonthlyPayInput = {
      month,
      employee: profile,
      salary: si.salary,
      attendance: {
        lopDays: a ? Number(a.lopDays) : 0,
        lopReversalDays: a ? Number(a.lopReversalDays) : 0,
        overtimeHours: a ? Number(a.overtimeHours) : 0,
        ...(a?.daysWorked != null ? { daysWorked: Number(a.daysWorked) } : {}),
      },
      variable: { oneOffEarnings: oneOff, reimbursements: reimb, arrears: arr },
      otherDeductions: other,
      carriedForwardDeductions: carried,
      tax: taxIn,
      ptInputs: { ptDeductedYtd: y?.pt ?? 0 },
      componentOverrides: overrides as never,
    };
    const res = computeMonthlyPayWith(input, engine.rates, settings, catalog);
    res.employeeId = emp.id;
    const flags = [...res.flags];
    const bank = emp.bankAccounts[0];
    // People paid by cash or cheque don't need a bank account.
    if (salaryPaymentMode(emp) === "BANK_TRANSFER" && (!bank || !bank.ifsc)) flags.push("BANK_MISSING");
    if (emp.dateOfJoining && emp.dateOfJoining >= s && emp.dateOfJoining <= e) flags.push("NEW_JOINER");
    if (emp.dateOfExit && emp.dateOfExit >= s && emp.dateOfExit <= e) flags.push("EXIT_THIS_MONTH");
    if (Array.isArray(si.salary)) flags.push("SALARY_CHANGED");
    if (Object.keys(arr).length) flags.push("ARREARS_INCLUDED");
    const prevNet = prevBy.get(emp.id)?.netPaise;
    if (prevNet && Number(prevNet) > 0 && Math.abs(res.netPay - toRupees(prevNet)) / toRupees(prevNet) > 0.2) flags.push("BIG_CHANGE");
    res.flags = flags;
    const old = existingBy.get(emp.id);
    const ee = (code: string) => res.lines.filter((l) => l.code === code).reduce((t, l) => t + l.amount, 0);
    const safeInput = { ...input, employee: { ...profile, pan: undefined, bankAccount: undefined } };
    rows.push({
      tenantId,
      runId: run.id,
      employeeId: emp.id,
      employeeCode: emp.code,
      employeeName: emp.fullName,
      department: emp.department?.name ?? null,
      branch: emp.branch?.name ?? null,
      stateCode: profile.state,
      legalEntityId: emp.legalEntityId,
      grossPaise: toPaise(res.gross),
      deductionsPaise: toPaise(res.totalDeductions),
      netPaise: toPaise(res.netPay),
      employerCostPaise: toPaise(res.employerCost),
      pfEePaise: toPaise(res.pf.ee + res.pf.vpf),
      esiEePaise: toPaise(res.esi.ee),
      ptPaise: toPaise(res.professionalTax.amount),
      tdsPaise: toPaise(ee("TDS") || (res.tds?.monthlyTds ?? 0)),
      lwfEePaise: toPaise(res.lwf.ee),
      carryForward: jsonSafe(res.carryForward ?? []),
      paidDays: res.paidDays,
      lopDays: res.lopDays,
      payAction: old?.payAction ?? "PAY",
      flags,
      dismissedFlags: (old?.dismissedFlags ?? []).filter((f) => flags.includes(f)),
      note: old?.note ?? null,
      result: jsonSafe({ ...res, trace: res.trace }),
      input: jsonSafe(safeInput),
      payslipVersion: old ? old.payslipVersion + (old.netPaise !== toPaise(res.netPay) ? 1 : 0) : 1,
    });
    computed.push({ emp, res });
  }

  await prisma.$transaction([
    prisma.payrollResult.deleteMany({ where: { runId: run.id } }),
    prisma.payrollResult.createMany({ data: rows }),
    prisma.payrollArrear.updateMany({ where: { id: { in: includedArrears } }, data: { runId: run.id } }),
  ]);

  const lookup: Record<string, ReportEmployee> = Object.fromEntries(computed.map(({ emp, res }) => [emp.id, { ...profileOf(emp, month), branch: emp.branch?.name, state: res.professionalTax.state ?? profileOf(emp, month).state }]));
  const summary = buildPayrollSummary(computed.map((c) => c.res), lookup);
  const byState: RunTotals["byState"] = {};
  for (const { emp, res } of computed) {
    const st = profileOf(emp, month).state;
    const b = (byState[st] ??= { headcount: 0, gross: 0, net: 0 });
    b.headcount++;
    b.gross = r2(b.gross + res.gross);
    b.net = r2(b.net + res.netPay);
  }
  const sum = (f: (r: MonthlyPayResult) => number) => r2(computed.reduce((t, c) => t + f(c.res), 0));
  const heldIds = new Set(rows.filter((r) => r.payAction !== "PAY").map((r) => r.employeeId));
  return {
    headcount: computed.length,
    gross: summary.gross ?? sum((r) => r.gross),
    deductions: sum((r) => r.totalDeductions),
    net: sum((r) => r.netPay),
    employerCost: sum((r) => r.employerCost),
    pfEe: sum((r) => r.pf.ee + r.pf.vpf),
    pfEr: sum((r) => r.pf.erEps + r.pf.erEpf),
    esiEe: sum((r) => r.esi.ee),
    esiEr: sum((r) => r.esi.er),
    pt: sum((r) => r.professionalTax.amount),
    lwf: sum((r) => r.lwf.ee + r.lwf.er),
    tds: sum((r) => r.tds?.monthlyTds ?? 0),
    held: heldIds.size,
    flagged: rows.filter((r) => (r.flags as string[]).some((f) => !isInfoFlag(f))).length,
    missingSalary,
    byState,
  };
}

function groupBy<T>(list: T[], key: (t: T) => string) {
  const m = new Map<string, T[]>();
  for (const x of list) {
    const k = key(x);
    const l = m.get(k);
    if (l) l.push(x);
    else m.set(k, [x]);
  }
  return m;
}

// ─── Review ────────────────────────────────────────────────────────────────

export type ResultRow = {
  id: string;
  employeeId: string;
  code: string;
  name: string;
  department: string | null;
  branch: string | null;
  state: string | null;
  paidDays: number;
  lopDays: number;
  gross: number;
  deductions: number;
  net: number;
  employerCost: number;
  previousNet: number | null;
  payAction: PayrollPayAction;
  flags: { code: string; text: string; dismissed: boolean; blocking: boolean; info: boolean }[];
  note: string | null;
};

const resultsSchema = z.object({
  runId: z.string().min(1).max(40),
  q: z.string().max(80).optional().default(""),
  filter: z.enum(["all", "flagged", "held", "changed"]).optional().default("all"),
});

export async function listResults(ctx: AppContext, input: unknown): Promise<Result<{ rows: ResultRow[]; counts: Record<"all" | "flagged" | "held" | "changed", number> }>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const p = parse(resultsSchema, input);
  if (!p.ok) return p;
  const run = await loadRun(ctx, p.data.runId);
  if (!run) return gone();
  const [rows, prevRun] = await Promise.all([
    prisma.payrollResult.findMany({
      where: { runId: run.id },
      orderBy: { employeeCode: "asc" },
      select: { id: true, employeeId: true, employeeCode: true, employeeName: true, department: true, branch: true, stateCode: true, paidDays: true, lopDays: true, grossPaise: true, deductionsPaise: true, netPaise: true, employerCostPaise: true, payAction: true, flags: true, dismissedFlags: true, note: true },
    }),
    prisma.payrollRun.findFirst({ where: { tenantId: ctx.tenant.id, runType: "REGULAR", month: { lt: run.month } }, orderBy: { month: "desc" } }),
  ]);
  const prev = prevRun ? new Map((await prisma.payrollResult.findMany({ where: { runId: prevRun.id }, select: { employeeId: true, netPaise: true } })).map((r) => [r.employeeId, toRupees(r.netPaise)])) : new Map<string, number>();
  const all: ResultRow[] = rows.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    code: r.employeeCode,
    name: r.employeeName,
    department: r.department,
    branch: r.branch,
    state: r.stateCode,
    paidDays: Number(r.paidDays),
    lopDays: Number(r.lopDays),
    gross: toRupees(r.grossPaise),
    deductions: toRupees(r.deductionsPaise),
    net: toRupees(r.netPaise),
    employerCost: toRupees(r.employerCostPaise),
    previousNet: prev.get(r.employeeId) ?? null,
    payAction: r.payAction,
    flags: r.flags.map((f) => ({ code: f, text: flagText(f), dismissed: r.dismissedFlags.includes(f), blocking: BLOCKING.has(f), info: isInfoFlag(f) })),
    note: r.note,
  }));
  const isFlagged = (r: ResultRow) => r.flags.some((f) => !f.dismissed && !f.info);
  const isChanged = (r: ResultRow) => r.previousNet == null || Math.abs(r.net - r.previousNet) > (Math.abs(r.previousNet) * BIG_CHANGE_PCT) / 100;
  const q = p.data.q.trim().toLowerCase();
  const filtered = all.filter(
    (r) =>
      (!q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q)) &&
      (p.data.filter === "all" ||
        (p.data.filter === "flagged" ? isFlagged(r) : p.data.filter === "held" ? r.payAction !== "PAY" : isChanged(r))),
  );
  return ok({
    rows: filtered,
    counts: { all: all.length, flagged: all.filter(isFlagged).length, held: all.filter((r) => r.payAction !== "PAY").length, changed: all.filter(isChanged).length },
  });
}

const actionSchema = z.object({
  resultId: z.string().min(1).max(40),
  payAction: z.enum(["PAY", "HOLD_PROCESSING", "HOLD_PAYOUT", "PAID_OUTSIDE"]),
  note: z.string().trim().max(200).nullish(),
});

export async function setPayAction(ctx: AppContext, input: unknown): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const p = parse(actionSchema, input);
  if (!p.ok) return p;
  const r = await prisma.payrollResult.findFirst({ where: { id: p.data.resultId, tenantId: ctx.tenant.id }, include: { run: true } });
  if (!r) return fail(404, "That person isn't in this payroll any more. Refresh and try again.");
  if (r.run.status !== "COMPUTED" && r.run.status !== "ATTENDANCE_LOCKED") return fail(409, "This payroll has gone for approval. Reopen it to change who is paid.");
  if (p.data.payAction !== "PAY" && !p.data.note) return fail(400, "Add a short reason so the MD can see why.", { note: ["Add a reason"] });
  await prisma.payrollResult.update({ where: { id: r.id }, data: { payAction: p.data.payAction, note: p.data.note ?? null } });
  const totals = (r.run.totals ?? {}) as RunTotals;
  const held = await prisma.payrollResult.count({ where: { runId: r.runId, payAction: { not: "PAY" } } });
  await prisma.payrollRun.update({ where: { id: r.runId }, data: { totals: jsonSafe({ ...totals, held }) } });
  await writeAudit(ctx, "payroll.result.pay_action", "PayrollResult", r.id, { before: { payAction: r.payAction }, after: p.data });
  const msg: Record<PayrollPayAction, string> = {
    PAY: `${r.employeeName} will be paid with everyone else.`,
    HOLD_PROCESSING: `${r.employeeName} is held. No payslip or payment this month.`,
    HOLD_PAYOUT: `${r.employeeName} gets a payslip, but the payment is held.`,
    PAID_OUTSIDE: `${r.employeeName} is marked as paid outside the bank file.`,
  };
  return ok(undefined, msg[p.data.payAction]);
}

export async function dismissFlag(ctx: AppContext, input: { resultId: string; flag: string; dismiss: boolean }): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const r = await prisma.payrollResult.findFirst({ where: { id: input.resultId, tenantId: ctx.tenant.id } });
  if (!r || !r.flags.includes(input.flag)) return fail(404, "That check isn't there any more. Refresh and try again.");
  const set = new Set(r.dismissedFlags);
  if (input.dismiss) set.add(input.flag);
  else set.delete(input.flag);
  await prisma.payrollResult.update({ where: { id: r.id }, data: { dismissedFlags: [...set] } });
  await writeAudit(ctx, input.dismiss ? "payroll.result.dismiss_flag" : "payroll.result.restore_flag", "PayrollResult", r.id, { after: { flag: input.flag } });
  return ok(undefined, input.dismiss ? "Marked as checked." : "Check restored.");
}

export async function varianceReport(ctx: AppContext, runId: string) {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  const prevRun = await prisma.payrollRun.findFirst({ where: { tenantId: ctx.tenant.id, runType: "REGULAR", month: { lt: run.month } }, orderBy: { month: "desc" } });
  const load = async (id: string) =>
    (await prisma.payrollResult.findMany({ where: { runId: id }, select: { result: true } })).map((r) => r.result as unknown as MonthlyPayResult);
  const cur = await load(run.id);
  const prev = prevRun ? await load(prevRun.id) : [];
  return ok(buildVarianceReport(cur, prev, 10));
}

// ─── Approval and after ────────────────────────────────────────────────────

export async function submitRun(ctx: AppContext, runId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const T = ctx.tenant.id;
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  if (run.status !== "COMPUTED") return run.status === "ATTENDANCE_LOCKED" ? fail(409, "Something changed since the last compute. Compute again, then send it to the MD.") : wrongStep(run);
  if (run.computedAt && (await salaryChangedSince(T, run.month, run.computedAt))) return fail(409, "A salary changed after the last compute. Compute again, then send it to the MD.");
  const results = await prisma.payrollResult.findMany({ where: { runId: run.id }, select: { employeeName: true, flags: true, dismissedFlags: true, payAction: true } });
  if (!results.length) return fail(400, "No one has pay worked out yet. Set up salaries, then compute.");
  const blocked = results.filter((r) => r.payAction === "PAY" && r.flags.some((f) => BLOCKING.has(f) && !r.dismissedFlags.includes(f)));
  if (blocked.length)
    return fail(409, `${blocked.length} ${blocked.length === 1 ? "person needs" : "people need"} a look first (${blocked.slice(0, 3).map((b) => b.employeeName).join(", ")}${blocked.length > 3 ? "…" : ""}): no bank account or net pay of zero. Hold them, or mark the check as done.`);
  const approvers = (await mdApproverIds(T)).filter((x) => x !== ctx.user.employeeId);
  if (!approvers.length) return fail(400, "No one holds the MD role to approve payroll. Set up the MD role first.");
  if (!ctx.user.employeeId) return fail(400, "Your login isn't linked to an employee record, so the run can't be sent for approval.");
  const t = run.totals as unknown as RunTotals;
  const prev = await prisma.payrollRun.findFirst({ where: { tenantId: T, runType: "REGULAR", month: { lt: run.month }, computedAt: { not: null } }, orderBy: { month: "desc" } });
  const pt = (prev?.totals ?? null) as RunTotals | null;
  const diff = pt?.net ? r2(((t.net - pt.net) / pt.net) * 100) : null;
  await prisma.$transaction(async (tx) => {
    const appr = await tx.approvalRequest.create({
      data: {
        tenantId: T,
        module: "payroll",
        requestType: "PAYROLL_RUN",
        entityType: "PayrollRun",
        entityId: run.id,
        requesterEmployeeId: ctx.user.employeeId!,
        chainSnapshot: { mode: "ANY_ONE", approvers } as Prisma.InputJsonValue,
        summary: {
          title: `${run.isParallel ? "Parallel payroll" : "Payroll"} for ${monthLabel(run.month, true)}`,
          when: run.payDate ? `Pay date ${run.payDate.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : null,
          where: `${t.headcount} people · Net ₹${Math.round(t.net).toLocaleString("en-IN")} · Cost ₹${Math.round(t.employerCost).toLocaleString("en-IN")}`,
          reason: diff == null ? (run.isParallel ? "Parallel run alongside the current payroll" : "First payroll") : `Net pay ${diff >= 0 ? "up" : "down"} ${Math.abs(diff).toFixed(1)}% from ${monthLabel(prev!.month)}${t.held ? ` · ${t.held} held` : ""}`,
          runId: run.id,
          month: run.month,
        },
      },
    });
    await tx.approvalStep.createMany({ data: approvers.map((id) => ({ tenantId: T, requestId: appr.id, order: 1, approverEmployeeId: id, source: "RULE" as const })) });
    await tx.payrollRun.update({
      where: { id: run.id },
      data: { status: "IN_APPROVAL", submittedAt: new Date(), submittedBy: ctx.user.id, approvalRequestId: appr.id, stepLog: appendLog(run, logEntry(ctx, "Sent to the MD for approval")) },
    });
  });
  await writeAudit(ctx, "payroll.run.submit", "PayrollRun", run.id);
  return ok(undefined, "Sent to the MD. You'll see it here once it's approved.");
}

export async function withdrawRun(ctx: AppContext, runId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  if (run.status !== "IN_APPROVAL") return wrongStep(run);
  await prisma.$transaction([
    ...(run.approvalRequestId ? [prisma.approvalRequest.updateMany({ where: { id: run.approvalRequestId, status: "PENDING" }, data: { status: "WITHDRAWN", decidedAt: new Date() } })] : []),
    prisma.payrollRun.update({ where: { id: run.id }, data: { status: "COMPUTED", stepLog: appendLog(run, logEntry(ctx, "Took back from the MD")) } }),
  ]);
  await writeAudit(ctx, "payroll.run.withdraw", "PayrollRun", run.id);
  return ok(undefined, "Taken back. Change what you need and send it again.");
}

/** Called by the approvals hook when the MD decides (same transaction as the decision). */
export async function onRunDecided(tx: Prisma.TransactionClient, req: { tenantId: string; entityId: string; status: string; decidedByUserId: string; comment?: string }) {
  const run = await tx.payrollRun.findFirst({ where: { id: req.entityId, tenantId: req.tenantId } });
  if (!run || run.status !== "IN_APPROVAL") return;
  const user = await tx.user.findUnique({ where: { id: req.decidedByUserId }, select: { name: true } });
  const entry: StepLog = { at: new Date().toISOString(), by: req.decidedByUserId, byName: user?.name ?? "MD", action: req.status === "APPROVED" ? "Approved" : "Sent back", ...(req.comment ? { note: req.comment } : {}) };
  if (req.status === "APPROVED") {
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: "APPROVED", approvedAt: new Date(), approvedBy: req.decidedByUserId, stepLog: appendLog(run, entry) } });
  } else {
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: "COMPUTED", note: req.comment ?? null, stepLog: appendLog(run, entry) } });
  }
}

export async function publishRun(ctx: AppContext, runId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  if (run.status !== "APPROVED") return wrongStep(run);
  if (run.isParallel) return fail(400, "This is a parallel run, so payslips stay hidden from employees. Compare it with your current payroll, then lock it.");
  await prisma.payrollRun.update({ where: { id: run.id }, data: { status: "PUBLISHED", publishedAt: new Date(), publishedBy: ctx.user.id, stepLog: appendLog(run, logEntry(ctx, "Published payslips")) } });
  await writeAudit(ctx, "payroll.run.publish", "PayrollRun", run.id);
  const n = await prisma.payrollResult.count({ where: { runId: run.id, payAction: { not: "HOLD_PROCESSING" } } });
  return ok(undefined, `Payslips published. ${n} ${n === 1 ? "person" : "people"} can see theirs now.`);
}

export async function markPaid(ctx: AppContext, input: { runId: string; paymentRef?: string | null }): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, input.runId);
  if (!run) return gone();
  if (run.status !== "PUBLISHED") return wrongStep(run);
  const ref = (input.paymentRef ?? "").trim().slice(0, 80);
  if (!ref) return fail(400, "Add the bank's batch or UTR reference so the payment can be traced.", { paymentRef: ["Add the reference"] });
  await prisma.payrollRun.update({ where: { id: run.id }, data: { status: "PAID", paidAt: new Date(), paidBy: ctx.user.id, paymentRef: ref, stepLog: appendLog(run, logEntry(ctx, "Marked as paid", ref)) } });
  await writeAudit(ctx, "payroll.run.paid", "PayrollRun", run.id, { after: { paymentRef: ref } });
  return ok(undefined, "Marked as paid. Lock the month once statutory files are out.");
}

export async function lockRun(ctx: AppContext, runId: string): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  const allowed = run.isParallel ? run.status === "APPROVED" : run.status === "PAID";
  if (!allowed) return run.isParallel ? fail(409, "The MD approves a parallel run before it's locked.") : fail(409, "Mark the payroll as paid before locking it.");
  await prisma.$transaction(async (tx) => {
    if (!run.isParallel) {
      const results = await tx.payrollResult.findMany({ where: { runId: run.id, payAction: { not: "HOLD_PROCESSING" } }, select: { employeeId: true, result: true } });
      const loans = await tx.payrollLoan.findMany({ where: { tenantId: run.tenantId, status: "ACTIVE", startMonth: { lte: run.month } }, orderBy: { createdAt: "asc" } });
      for (const r of results) {
        const res = r.result as unknown as MonthlyPayResult;
        for (const kind of ["LOAN", "ADVANCE"] as const) {
          let left = res.otherDeductions.filter((d) => d.code === LOAN_CODE[kind]).reduce((t, d) => t + d.deducted, 0);
          for (const l of loans.filter((x) => x.employeeId === r.employeeId && x.kind === kind)) {
            if (left <= 0) break;
            const take = Math.min(left, toRupees(l.balancePaise));
            left = r2(left - take);
            const bal = l.balancePaise - toPaise(take);
            await tx.payrollLoan.update({ where: { id: l.id }, data: { balancePaise: bal < BigInt(0) ? BigInt(0) : bal, status: bal <= BigInt(0) ? "CLOSED" : "ACTIVE" } });
          }
        }
      }
      await tx.payrollArrear.updateMany({ where: { runId: run.id, status: "PENDING" }, data: { status: "INCLUDED" } });
      await settleExpensesForRun(tx, run.id, new Set(results.map((r) => r.employeeId)));
    }
    await tx.payrollRun.update({ where: { id: run.id }, data: { status: "LOCKED", lockedAt: new Date(), lockedBy: ctx.user.id, stepLog: appendLog(run, logEntry(ctx, "Locked the month")) } });
  });
  await writeAudit(ctx, "payroll.run.lock", "PayrollRun", run.id);
  return ok(undefined, `${monthLabel(run.month)} is locked. Corrections now go into next month's payroll.`);
}

/** Reopen an approved or published run that hasn't been paid (MD's approval is needed again). */
export async function reopenRun(ctx: AppContext, input: { runId: string; reason?: string | null }): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, input.runId);
  if (!run) return gone();
  if (run.status !== "APPROVED" && run.status !== "PUBLISHED") return run.status === "PAID" || run.status === "LOCKED" ? fail(409, "This payroll is already paid. Put corrections into next month's run.") : wrongStep(run);
  const reason = (input.reason ?? "").trim();
  if (!reason) return fail(400, "Say why you're reopening it. The MD will see this.", { reason: ["Add a reason"] });
  await prisma.$transaction([
    prisma.payrollBankFile.updateMany({ where: { runId: run.id, supersededAt: null }, data: { supersededAt: new Date() } }),
    prisma.payrollRun.update({ where: { id: run.id }, data: { status: "COMPUTED", approvedAt: null, approvedBy: null, publishedAt: null, publishedBy: null, stepLog: appendLog(run, logEntry(ctx, "Reopened", reason)) } }),
  ]);
  await writeAudit(ctx, "payroll.run.reopen", "PayrollRun", run.id, { reason });
  return ok(undefined, "Reopened. Payslips are hidden again until the MD approves the new figures.");
}

export async function setPayDate(ctx: AppContext, input: { runId: string; payDate: string }): Promise<Result<undefined>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, input.runId);
  if (!run) return gone();
  if (statusIndex(run.status) >= statusIndex("PAID")) return wrongStep(run);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.payDate)) return fail(400, "Pick a pay date.");
  await prisma.payrollRun.update({ where: { id: run.id }, data: { payDate: new Date(`${input.payDate}T00:00:00.000Z`) } });
  return ok(undefined, "Pay date saved.");
}

// ─── Parallel run comparison ───────────────────────────────────────────────

export type ParallelRow = { employeeId: string; code: string; name: string; ours: { gross: number; net: number; pf: number; esi: number; pt: number; tds: number }; theirs: { gross: number; net: number; pf: number; esi: number; pt: number; tds: number } | null; netDiff: number | null; matches: boolean };

/** CSV: employee code, gross, net[, employee PF, employee ESI, PT, TDS]. */
export async function importParallel(ctx: AppContext, input: { runId: string; csv: string }): Promise<Result<{ imported: number; skipped: string[] }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, input.runId);
  if (!run) return gone();
  const rows = parseCsv(input.csv ?? "");
  const emps = await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, code: true } });
  const byCode = new Map(emps.map((e) => [e.code.toUpperCase(), e.id]));
  const skipped: string[] = [];
  const data: Prisma.PayrollParallelEntryCreateManyInput[] = [];
  rows.forEach((r, i) => {
    if (i === 0 && isNaN(Number(r[1]))) return;
    const id = byCode.get((r[0] ?? "").toUpperCase());
    const n = r.slice(1, 7).map((x) => Number(x || 0));
    if (!id) return void skipped.push(`Line ${i + 1}: no one with code ${r[0] || "(blank)"}`);
    if (n.some((x) => !Number.isFinite(x) || x < 0)) return void skipped.push(`Line ${i + 1}: amounts don't look right`);
    data.push({ tenantId: ctx.tenant.id, runId: run.id, employeeId: id, grossPaise: toPaise(n[0]), netPaise: toPaise(n[1]), pfEePaise: toPaise(n[2] ?? 0), esiEePaise: toPaise(n[3] ?? 0), ptPaise: toPaise(n[4] ?? 0), tdsPaise: toPaise(n[5] ?? 0), importedById: ctx.user.id });
  });
  await prisma.$transaction([prisma.payrollParallelEntry.deleteMany({ where: { runId: run.id, employeeId: { in: data.map((d) => d.employeeId) } } }), prisma.payrollParallelEntry.createMany({ data })]);
  await writeAudit(ctx, "payroll.parallel.import", "PayrollRun", run.id, { after: { imported: data.length } });
  return ok({ imported: data.length, skipped }, `${data.length} ${data.length === 1 ? "person's" : "people's"} figures from your current payroll loaded.`);
}

export async function parallelComparison(ctx: AppContext, runId: string): Promise<Result<{ rows: ParallelRow[]; matched: number; differ: number; missing: number; totalNetDiff: number }>> {
  if (!canSeeCompanyPay(payrollAccess(ctx))) return noCompanyAccess(ctx);
  const run = await loadRun(ctx, runId);
  if (!run) return gone();
  const [results, legacy] = await Promise.all([
    prisma.payrollResult.findMany({ where: { runId: run.id }, orderBy: { employeeCode: "asc" } }),
    prisma.payrollParallelEntry.findMany({ where: { runId: run.id } }),
  ]);
  const leg = new Map(legacy.map((l) => [l.employeeId, l]));
  const rows: ParallelRow[] = results.map((r) => {
    const l = leg.get(r.employeeId);
    const ours = { gross: toRupees(r.grossPaise), net: toRupees(r.netPaise), pf: toRupees(r.pfEePaise), esi: toRupees(r.esiEePaise), pt: toRupees(r.ptPaise), tds: toRupees(r.tdsPaise) };
    const theirs = l ? { gross: toRupees(l.grossPaise), net: toRupees(l.netPaise), pf: toRupees(l.pfEePaise), esi: toRupees(l.esiEePaise), pt: toRupees(l.ptPaise), tds: toRupees(l.tdsPaise) } : null;
    const netDiff = theirs ? r2(ours.net - theirs.net) : null;
    return { employeeId: r.employeeId, code: r.employeeCode, name: r.employeeName, ours, theirs, netDiff, matches: netDiff != null && Math.abs(netDiff) < 1 };
  });
  return ok({
    rows,
    matched: rows.filter((r) => r.matches).length,
    differ: rows.filter((r) => r.theirs && !r.matches).length,
    missing: rows.filter((r) => !r.theirs).length,
    totalNetDiff: r2(rows.reduce((t, r) => t + (r.netDiff ?? 0), 0)),
  });
}

/** Opening YTD (mid-year go-live). CSV: employee code, taxable gross, TDS, PT, employee PF, through month (YYYY-MM). */
export async function importOpeningYtd(ctx: AppContext, input: { fiscalYear: string; csv: string }): Promise<Result<{ imported: number; skipped: string[] }>> {
  if (!payrollAccess(ctx).run) return noCompanyAccess(ctx);
  if (!/^\d{4}-\d{2}$/.test(input.fiscalYear)) return fail(400, "Pick the financial year.");
  const rows = parseCsv(input.csv ?? "");
  const emps = await prisma.employee.findMany({ where: { tenantId: ctx.tenant.id }, select: { id: true, code: true } });
  const byCode = new Map(emps.map((e) => [e.code.toUpperCase(), e.id]));
  const skipped: string[] = [];
  let imported = 0;
  for (const [i, r] of rows.entries()) {
    if (i === 0 && isNaN(Number(r[1]))) continue;
    const id = byCode.get((r[0] ?? "").toUpperCase());
    const n = r.slice(1, 5).map((x) => Number(x || 0));
    const through = (r[5] ?? "").trim();
    if (!id) { skipped.push(`Line ${i + 1}: no one with code ${r[0] || "(blank)"}`); continue; }
    if (n.some((x) => !Number.isFinite(x) || x < 0) || !MONTH_RE.test(through) || fiscalYear(through) !== input.fiscalYear) { skipped.push(`Line ${i + 1}: amounts or month don't look right`); continue; }
    const data = { taxableGrossPaise: toPaise(n[0]), tdsPaise: toPaise(n[1]), ptPaise: toPaise(n[2]), pfEePaise: toPaise(n[3]), throughMonth: through, updatedById: ctx.user.id };
    await prisma.payrollOpeningYtd.upsert({
      where: { tenantId_employeeId_fiscalYear: { tenantId: ctx.tenant.id, employeeId: id, fiscalYear: input.fiscalYear } },
      create: { tenantId: ctx.tenant.id, employeeId: id, fiscalYear: input.fiscalYear, ...data },
      update: data,
    });
    imported++;
  }
  await writeAudit(ctx, "payroll.opening_ytd.import", "PayrollOpeningYtd", null, { after: { fiscalYear: input.fiscalYear, imported } });
  return ok({ imported, skipped }, `Opening figures loaded for ${imported} ${imported === 1 ? "person" : "people"}. TDS for the rest of the year now counts what the earlier payroll deducted.`);
}

export async function openingYtdCount(ctx: AppContext, fy: string) {
  return prisma.payrollOpeningYtd.count({ where: { tenantId: ctx.tenant.id, fiscalYear: fy } });
}
